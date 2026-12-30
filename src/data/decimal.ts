export function inputAmount(text: string, places: number, max: number) {
  const value = Number(text)
  return /^(\d+\.?\d*|\.\d+)$/.test(text) && (text.split('.')[1]?.length ?? 0) <= places && value <= max ? value : null
}

/** Audit P2-04: the shared finite/scale contract for every number headed to a
 * `numeric(precision, scale)` column. Rounds deterministically (half away from zero,
 * matching PostgreSQL) so the database echo equals what was sent, and fails closed
 * with a plain-English message on non-finite or too-large input instead of letting
 * the database round or reject it later. */
export function boundedDecimal(value: number, contract: { precision: number; scale: number; label: string }): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Enter a real number for ${contract.label}.`)
  const rounded = roundDecimalHalfUp(value, contract.scale)
  if (Math.abs(rounded) >= 10 ** (contract.precision - contract.scale)) throw new Error(`${contract.label} is too large to save. Check the number and try again.`)
  return rounded
}
export function nullableBoundedDecimal(value: number | null, contract: { precision: number; scale: number; label: string }): number | null {
  return value === null ? null : boundedDecimal(value, contract)
}

/** PostgreSQL numeric-style decimal rounding: ties round away from zero. */
function plainDecimal(value: number) {
  const [coefficient, exponentPart] = Math.abs(value).toString().toLowerCase().split('e')
  const exponent = Number(exponentPart ?? '0')
  const [whole, fraction = ''] = coefficient.split('.')
  const digits = `${whole}${fraction}`
  const point = whole.length + exponent
  if (point <= 0) return `0.${'0'.repeat(-point)}${digits}`
  if (point >= digits.length) return `${digits}${'0'.repeat(point - digits.length)}`
  return `${digits.slice(0, point)}.${digits.slice(point)}`
}

export function roundDecimalHalfUp(value: number, places: number): number
export function roundDecimalHalfUp(value: null, places: number): null
export function roundDecimalHalfUp(value: number | null, places: number): number | null
export function roundDecimalHalfUp(value: number | null, places: number): number | null {
  if (value === null || !Number.isFinite(value)) return value
  const [whole, fraction = ''] = plainDecimal(value).split('.')
  const keptFraction = `${fraction}${'0'.repeat(places)}`.slice(0, places)
  let digits = `${whole}${keptFraction}`.replace(/^0+(?=\d)/, '') || '0'
  if ((fraction[places] ?? '0') >= '5') {
    const next = [...digits]
    for (let index = next.length - 1; index >= 0; index -= 1) {
      if (next[index] === '9') next[index] = '0'
      else { next[index] = String(Number(next[index]) + 1); break }
      if (index === 0) next.unshift('1')
    }
    digits = next.join('')
  }
  const padded = digits.padStart(places + 1, '0')
  const decimal = places ? `${padded.slice(0, -places)}.${padded.slice(-places)}` : padded
  return Number(`${value < 0 ? '-' : ''}${decimal}`)
}

/** The application_cost_lines view rounds each product to cents before totaling.
 * Quantity has eight decimal places and the inventory unit price has six. */
export function applicationCostCents(lines: readonly {
  quantity_in_inventory_unit: number
  unit_cost_per_inventory_unit_snapshot: number | null
}[]): number | null {
  if (!lines.length) return null
  const scaled = (value: number, places: number) => {
    const [whole, part = ''] = plainDecimal(value).split('.')
    return part.length > places ? null : BigInt(whole + part.padEnd(places, '0'))
  }
  let cents = 0n
  for (const line of lines) {
    const amount = line.quantity_in_inventory_unit
    const cost = line.unit_cost_per_inventory_unit_snapshot
    if (cost == null || !Number.isFinite(cost) || cost < 0 || !Number.isFinite(amount) || amount <= 0) return null
    const quantity = scaled(amount, 8)
    const price = scaled(cost, 6)
    if (quantity == null || price == null) return null
    cents += (quantity * price + 500000000000n) / 1000000000000n
  }
  return Number.isSafeInteger(Number(cents)) ? Number(cents) : null
}
