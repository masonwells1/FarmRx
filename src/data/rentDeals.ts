import { roundDecimalHalfUp } from './decimal'
import type { BudgetCostLine } from './profitability'

/** Percent change in what a farmer pays for each input, such as 20 for 20% more. */
export type InputChange = { seed: number; fertilizer: number; chemical: number }
/** A fraction, so a landlord's third is exactly 1/3 and never 33.33%. */
export type CropShare = { landlord: number; of: number }
export type RentDeal = { lines: BudgetCostLine[] } & (
  | { kind: 'cash'; rentPerAcre: number }
  | { kind: 'share'; cropShare: CropShare; landlordInputPct: number }
)

export const noInputChange: InputChange = { seed: 0, fertilizer: 0, chemical: 0 }

// Exact whole-number math. Every amount is rounded to the cent once, so the lines a farmer sees always add up.
const unit = 1_000_000n
const scaled = (value: number) => BigInt(Math.round(roundDecimalHalfUp(value, 6) * Number(unit)))
const rounded = (numerator: bigint, denominator: bigint) => Number((numerator * 2n + denominator) / (denominator * 2n))
const isInput = (category: string): category is keyof InputChange => category in noInputChange

function check(valid: boolean) {
  if (!valid) throw new Error('Check the rent deal, price, yield and input changes.')
}

/** What the farmer pays per acre, in cents. The plan's land line is left out because the rent deal replaces it. */
export function planCostCents(deal: RentDeal, change: InputChange) {
  const landlordInputPct = deal.kind === 'share' ? deal.landlordInputPct : 0
  check(landlordInputPct >= 0 && landlordInputPct <= 100)
  check(Object.values(change).every((percent) => Number.isFinite(percent) && percent >= -100))
  const hundred = 100n * unit
  const total = deal.lines.filter((line) => line.category !== 'land').reduce((sum, line) => {
    check(Number.isFinite(line.amount_per_acre) && line.amount_per_acre >= 0)
    const input = isInput(line.category)
    const price = hundred + scaled(input ? change[line.category as keyof InputChange] : 0)
    const paid = hundred - scaled(input ? landlordInputPct : 0)
    return sum + scaled(line.amount_per_acre) * price * paid
  }, 0n)
  return rounded(total * 100n, unit * hundred * hundred)
}

/** Every amount is cents per acre. */
export function rentDealResult(deal: RentDeal, price: number, yieldPerAcre: number, change: InputChange) {
  check([price, yieldPerAcre].every((value) => Number.isFinite(value) && value > 0))
  const grainExact = scaled(price) * scaled(yieldPerAcre) * 100n
  const grain = rounded(grainExact, unit * unit)
  const costs = planCostCents(deal, change)
  let rent = 0
  let landlordGrain = 0
  if (deal.kind === 'cash') {
    check(Number.isFinite(deal.rentPerAcre) && deal.rentPerAcre >= 0)
    rent = rounded(scaled(deal.rentPerAcre) * 100n, unit)
  } else {
    const { landlord, of } = deal.cropShare
    check(landlord > 0 && landlord < of)
    landlordGrain = rounded(grainExact * scaled(landlord), unit * unit * scaled(of))
  }
  return { grain, landlordGrain, rent, costs, profit: grain - landlordGrain - rent - costs }
}

export function compareRentDeals(a: RentDeal, b: RentDeal, price: number, yieldPerAcre: number, change: InputChange) {
  const first = rentDealResult(a, price, yieldPerAcre, change).profit
  const second = rentDealResult(b, price, yieldPerAcre, change).profit
  const winner: 'a' | 'b' | 'tie' = first === second ? 'tie' : first > second ? 'a' : 'b'
  return { a: first, b: second, winner, by: Math.abs(first - second) }
}

/** The grain price where both deals pay the same at this yield, and which deal wins above it.
 * Null means one deal wins (or both tie) at every price. */
export function evenPrice(a: RentDeal, b: RentDeal, yieldPerAcre: number, change: InputChange): { price: number; above: 'a' | 'b' } | null {
  const kept = (deal: RentDeal) => deal.kind === 'cash' ? 1 : 1 - deal.cropShare.landlord / deal.cropShare.of
  const fixed = (deal: RentDeal) => (planCostCents(deal, change) + (deal.kind === 'cash' ? Math.round(roundDecimalHalfUp(deal.rentPerAcre, 2) * 100) : 0)) / 100
  const keptMore = kept(a) - kept(b)
  if (Math.abs(keptMore) < 1e-9) return null
  const price = roundDecimalHalfUp((fixed(a) - fixed(b)) / (keptMore * yieldPerAcre), 2)
  return price > 0 ? { price, above: keptMore > 0 ? 'a' : 'b' } : null
}
