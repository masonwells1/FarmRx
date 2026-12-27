import type { GrainContract } from './grain'

export type Amendment = { id: string; reason: string } & (
  | { kind: 'price'; bushels: number; value: number }
  | { kind: 'roll'; month: string; spread: number; fee_cents: number }
  | { kind: 'correct'; crop_year: number; value: number | null; sale_date?: string | null; futures_month?: string }
)
export type HistoryEntry = {
  request: Amendment
  at: string
  by: string
  before: Pick<GrainContract, 'crop_year' | 'cash_price' | 'basis' | 'futures_price' | 'sale_date'> & { futures_month?: string | null }
  price: number | null
}

export function readHistory(value: unknown): HistoryEntry[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || !value.every((entry: HistoryEntry) => {
    const cmd = entry?.request
    if (!cmd || typeof cmd.id !== 'string' || typeof cmd.reason !== 'string' ||
      typeof entry.at !== 'string' || typeof entry.by !== 'string' || !Number.isInteger(entry.before?.crop_year)) return false
    if (cmd.kind === 'price') return Number.isFinite(cmd.bushels) && cmd.bushels > 0 && Number.isFinite(cmd.value) && Number.isFinite(entry.price)
    if (cmd.kind === 'roll') return typeof cmd.month === 'string' && Number.isFinite(cmd.spread) && Number.isSafeInteger(cmd.fee_cents)
    return cmd.kind === 'correct' && Number.isInteger(cmd.crop_year) && (cmd.value === null || Number.isFinite(cmd.value))
  })) throw new Error('Farm Rx could not verify the contract history.')
  return value
}

const units = (bu: number) => Math.round(bu * 100)
const micros = (dollars: number) => Math.round(dollars * 1_000_000)
const precise = (n: number, scale: number) => Number.isSafeInteger(Math.round(n * scale)) && Math.round(n * scale) / scale === n

export function priceLots(contract: GrainContract, settledBushels = 0) {
  let priced = 0
  let proceeds = 0n
  let unsettled = 0n
  for (const { request, price } of contract.marketing_history ?? []) {
    if (request.kind === 'price' && price !== null) {
      const quantity = units(request.bushels)
      // No ticket points at an individual price piece. Use the earliest priced bushels first.
      const covered = Math.min(quantity, Math.max(0, units(settledBushels) - priced))
      unsettled += BigInt(quantity - covered) * BigInt(micros(price))
      priced += quantity
      proceeds += BigInt(units(request.bushels)) * BigInt(micros(price))
    }
    if (request.kind === 'correct' && request.value !== null) {
      priced = 0
      proceeds = 0n
      unsettled = 0n
    }
  }
  const total = units(contract.bushels)
  if (priced > total) throw new Error('Priced bushels exceed the contract.')
  return {
    priced: priced / 100, remaining: (total - priced) / 100,
    unsettledCents: Number((unsettled + 500000n) / 1000000n),
    cents: Number((proceeds + 500000n) / 1000000n),
    average: priced ? Number((proceeds + BigInt(Math.floor(priced / 2))) / BigInt(priced)) / 1e6 : null,
  }
}

// The practice farm and the live form use the same preview. The database repeats these checks under a row lock.
export function amendPreview(contract: GrainContract, request: Amendment, by: string, at: string): GrainContract {
  const history = contract.marketing_history ?? []
  const existing = history.find(h => h.request.id === request.id)
  if (existing) {
    if (JSON.stringify(existing.request) !== JSON.stringify(request)) throw new Error('A different change already used this receipt.')
    return contract
  }
  if (!request.reason.trim() || request.reason.length > 400) throw new Error('Enter a reason or ticket reference up to 400 characters.')
  const { crop_year, futures_price, basis, cash_price, futures_month } = contract
  const before = { crop_year, futures_price, basis, cash_price, futures_month, sale_date: contract.sale_date }
  const next = { ...contract, updated_at: at }
  const lots = priceLots(contract)
  const hta = contract.contract_type === 'hta'
  const basisContract = contract.contract_type === 'basis'
  const premium = Math.round(contract.premium_cents_per_bu * 10000)
  const open = hta ? basis === null : basisContract ? futures_price === null : cash_price === null
  if (contract.minimum_price != null && request.kind !== 'roll' && request.value !== null &&
      micros(request.value) + premium < micros(contract.minimum_price)) {
    throw new Error('The cash price including premium must meet the contract minimum.')
  }
  let price = null
  if (request.kind === 'price') {
    if (!open || !precise(request.bushels, 100) || request.bushels <= 0 || request.bushels > lots.remaining)
      throw new Error('Price only the remaining bushels, to two decimal places.')
    if (!precise(request.value, 1e6) || (!hta && request.value <= 0)) throw new Error('Enter a valid price with up to six decimals.')
    const base = hta ? futures_price : basisContract ? basis : 0
    price = (micros(base ?? 0) + micros(request.value) + premium) / 1e6
    if (price < 0) throw new Error('The final price cannot be negative.')
  } else if (request.kind === 'roll') {
    if (!hta || !open || futures_price === null || !futures_month || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(request.month) || request.month === futures_month)
      throw new Error('Choose a different futures month for an open HTA with a reference month.')
    if (!precise(request.spread, 1e6) || !Number.isSafeInteger(request.fee_cents) || request.fee_cents < 0)
      throw new Error('Check the spread and roll fee.')
    next.futures_price = (micros(futures_price) + micros(request.spread)) / 1e6
    if (next.futures_price <= 0) throw new Error('Rolled futures must be positive.')
    next.futures_month = request.month
    next.fee_cents = (contract.fee_cents ?? 0) + request.fee_cents
  } else {
    if (!Number.isInteger(request.crop_year) || request.crop_year < 1900 || request.crop_year > 2200)
      throw new Error('Enter a valid harvest year.')
    next.crop_year = request.crop_year
    if (request.sale_date === null) next.sale_date = null
    else if (request.sale_date !== undefined) {
      if (!/^\d{4}-\d\d-\d\d$/.test(request.sale_date) || !Number.isFinite(Date.parse(request.sale_date)) || new Date(request.sale_date).toISOString().slice(0,10) !== request.sale_date) throw new Error('Enter a valid sale date.')
      next.sale_date = request.sale_date
    }
    if (request.futures_month !== undefined) {
      if (futures_month || !hta || !open || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(request.futures_month)) throw new Error('Check the original futures month.')
      next.futures_month = request.futures_month
    }
    if (request.value !== null) {
      if (!precise(request.value, 1e6) || request.value <= 0) throw new Error('Enter a positive corrected price.')
      if (open) throw new Error('Price all remaining bushels before correcting the whole price.')
      const net = micros(request.value)
      if (hta) next.basis = (net - micros(futures_price!)) / 1e6
      if (basisContract) next.futures_price = (net - micros(basis!)) / 1e6
      if (!hta && !basisContract && futures_price !== null && basis !== null) next.basis = (net - micros(futures_price)) / 1e6
      if (next.futures_price !== null && next.futures_price < 0) throw new Error('Check the corrected futures price.')
      next.cash_price = (net + (hta || basisContract ? premium : 0)) / 1e6
    } else if (request.crop_year === crop_year && (next.sale_date ?? null) === (contract.sale_date ?? null) && next.futures_month === futures_month) throw new Error('Make a change before saving.')
  }
  next.marketing_history = [...history, { by, at, request, before, price }]
  if (request.kind === 'price' && units(request.bushels) === units(lots.remaining)) {
    const average = micros(priceLots(next).average!)
    if (hta) next.basis = (average - premium - micros(futures_price!)) / 1e6
    if (basisContract) next.futures_price = (average - premium - micros(basis!)) / 1e6
    next.cash_price = (average - (hta || basisContract ? 0 : premium)) / 1e6
  }
  return next
}
