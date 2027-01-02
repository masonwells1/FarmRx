import { roundDecimalHalfUp } from './decimal'
import type { BudgetCostLine } from './profitability'

// Six places cover matrix steps, budget rates and yields. Round only the displayed outcome.
const unit = 1_000_000n
const scaled = (value: number) => BigInt(Math.round(roundDecimalHalfUp(value, 6) * Number(unit)))
function dollars(numerator: bigint, denominator: bigint, roundUp = false) {
  const magnitude = numerator < 0n ? -numerator : numerator
  const cents = (magnitude * 100n + (roundUp ? denominator - 1n : denominator / 2n)) / denominator
  return Number(numerator < 0n ? -cents : cents) / 100
}

export function elevatorPrice(net: number, delivery: number) {
  return Number(scaled(net) + scaled(delivery)) / Number(unit)
}

// Bushels carry two decimal places. Round a signed per-bushel amount only on the total.
export function grainValueCents(bushels: number, rate: number) {
  const value = BigInt(Math.round(bushels * 100)) * scaled(rate)
  return Number((value + (value < 0n ? -unit : unit) / 2n) / unit)
}

/** Size one sale against the gap before this sale. Round up to whole bushels when they fit. */
export function cashGoalSale(gapCents: number | null, netPerBushel: number, available: number, feeCents = 0) {
  if (gapCents === null || gapCents <= 0 || !Number.isSafeInteger(gapCents) ||
    feeCents < 0 || !Number.isSafeInteger(feeCents) || !Number.isFinite(netPerBushel) || netPerBushel <= 0 ||
    !Number.isFinite(available) || available <= 0) return null
  const rate = scaled(netPerBushel)
  if (rate <= 0n) return null
  // Invert grainValueCents: half a cent below the target rounds to the target.
  const threshold = (BigInt(gapCents) + BigInt(feeCents)) * unit - unit / 2n
  const hundredths = (threshold + rate - 1n) / rate
  const whole = Number((hundredths + 99n) / 100n)
  const minimum = whole <= available ? whole : Number(hundredths) / 100
  if (minimum <= available) return { bushels: minimum, shortCents: 0 }
  const proceeds = grainValueCents(available, netPerBushel) - feeCents
  return { bushels: available, shortCents: gapCents - Math.max(0, proceeds) }
}

export function targetBid(costPerAcre: number, yieldPerAcre: number, profitGoalPerAcre: number, deliveryCostPerBushel: number) {
  if (![costPerAcre, yieldPerAcre, profitGoalPerAcre, deliveryCostPerBushel].every(n => Number.isFinite(n) && n >= 0) || yieldPerAcre < 0.000001) {
    throw new Error('Check the production cost, yield, profit goal and delivery costs.')
  }
  const quantity = scaled(yieldPerAcre)
  return dollars((scaled(costPerAcre) + scaled(profitGoalPerAcre)) * unit + quantity * scaled(deliveryCostPerBushel), quantity * unit, true)
}

export type ProfitUnit = 'ac' | 'bu' | 'total'
export type PricedCrop = { acres: number; priced: number; committed: number; revenue: number; deductionsCents: number; deliveryCostAdjustmentCents?: number }

// A price scenario changes only grain without a final price. A short crop has no assumed buyout cost.
export function cropResult(cost: number, production: number | { bushels: number }, price: number, delivery: number,
  goal: number, acres: number, display: ProfitUnit, sales?: PricedCrop) {
  const area = scaled(sales?.acres ?? (acres || 1))
  // A harvest has a measured total. Dividing by acres first can move an exact target up a cent.
  const bushels = typeof production === 'number' ? scaled(production) * area : scaled(production.bushels) * unit
  if (area <= 0n || bushels <= 0n || bushels < scaled(sales?.committed ?? 0) * unit || (display === 'total' && !sales && !acres)) return null
  const open = bushels - scaled(sales?.priced ?? 0) * unit
  // Bushels = yield × acres (unit²). Match priced revenue, open revenue, delivery and cost at unit³.
  const pricedRevenue = (scaled(sales?.revenue ?? 0) + BigInt(sales?.deliveryCostAdjustmentCents ?? 0) * (unit / 100n) - BigInt(sales?.deductionsCents ?? 0) * (unit / 100n)) * unit ** 2n
  const receipts = pricedRevenue + open * scaled(price) - bushels * scaled(delivery)
  const margin = receipts - scaled(cost) * area * unit
  const perAcre = area * unit * unit
  const goalCost = scaled(goal) * area * unit
  const available = receipts - goalCost
  return {
    value: dollars(margin, display === 'ac' ? perAcre : display === 'bu' ? bushels * unit : unit ** 3n),
    maxCost: available < 0n ? null : Number(available * 100n / perAcre) / 100,
    status: margin < 0n ? 'Loss' : margin < goalCost ? 'Below goal' : 'Goal met',
    goalBid: open > 0n ? Math.max(0, dollars(open * scaled(price) - margin + goalCost, open * unit, true)) : null,
  }
}

export function productionCost(lines: BudgetCostLine[]) {
  return Number(lines.reduce((total, line) => total + scaled(line.amount_per_acre), 0n)) / Number(unit)
}

// Calculate against the same total bushels used in the monthly rows. Shares are
// percentages of the crop, so allocate that same share of the fixed dollar costs.
export function planShare(
  bushels: number, acres: number, cost: number, delivery: number,
  months: ReadonlyArray<{ percent: number; price: number | null }>,
) {
  if (![bushels, acres, cost, delivery].every(n => Number.isFinite(n) && n >= 0) || !bushels || !acres) return null
  const production = scaled(bushels)
  const area = scaled(acres)
  let proceeds = 0n
  let share = 0n
  for (const month of months) {
    if (month.price === null || !Number.isFinite(month.price) || month.price < 0 || !Number.isFinite(month.percent) || month.percent < 0) return null
    const pct = scaled(month.percent)
    share += pct
    proceeds += production * pct * (scaled(month.price) - scaled(delivery))
  }
  if (share > 100n * unit || !area) return null
  // Both dollar amounts have three scaled factors: bushels × price × percent, acres × cost × percent.
  const allocatedCost = area * scaled(cost) * share
  return {
    netProceeds: dollars(proceeds, 100n * unit ** 3n),
    contributionPerAcre: dollars(proceeds - allocatedCost, 100n * area * unit ** 2n),
  }
}
