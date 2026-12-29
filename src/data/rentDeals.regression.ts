import { strict as assert } from 'node:assert'
import type { BudgetCostLine, CostCategory } from './profitability'
import { compareRentDeals, evenPrice, noInputChange, planCostCents, rentDealResult, type RentDeal } from './rentDeals'

const line = (category: CostCategory, amount_per_acre: number) => ({ category, amount_per_acre }) as BudgetCostLine
const third = { landlord: 1, of: 3 }
// The land line must never count: the rent deal replaces it.
const full = [line('seed', 100), line('fertilizer', 200), line('chemical', 60), line('custom', 240), line('land', 999)]
const cheap = [line('seed', 80), line('fertilizer', 150), line('chemical', 50), line('custom', 220)]
const cash: RentDeal = { kind: 'cash', rentPerAcre: 250, lines: full }
const share: RentDeal = { kind: 'share', cropShare: third, landlordInputPct: 0, lines: cheap }

// Whole deals by hand at 200 bu and $4.50: $900 of grain.
assert.deepEqual(rentDealResult(cash, 4.5, 200, noInputChange), { grain: 90000, landlordGrain: 0, rent: 25000, costs: 60000, profit: 5000 })
assert.deepEqual(rentDealResult(share, 4.5, 200, noInputChange), { grain: 90000, landlordGrain: 30000, rent: 0, costs: 50000, profit: 10000 })
assert.deepEqual(compareRentDeals(cash, share, 4.5, 200, noInputChange), { a: 5000, b: 10000, winner: 'b', by: 5000 })
assert.equal(compareRentDeals(cash, share, 6, 200, noInputChange).winner, 'a')
assert.deepEqual(compareRentDeals(cash, cash, 6, 200, noInputChange), { a: 35000, b: 35000, winner: 'tie', by: 0 })

// Input price changes move only their own category, in both directions.
assert.equal(planCostCents(cash, { ...noInputChange, fertilizer: 20 }), 64000)
assert.equal(planCostCents(cash, { seed: -10, fertilizer: 0, chemical: 50 }), 62000)
// The landlord's input percentage covers seed, fertilizer and chemicals only: half of $280, all of $220.
assert.equal(planCostCents({ ...share, landlordInputPct: 50 }, noInputChange), 36000)
assert.equal(planCostCents({ ...share, landlordInputPct: 50 }, { ...noInputChange, fertilizer: 20 }), 37500)

// 60/40 and 50/50, and a third that does not divide into whole cents.
assert.equal(rentDealResult({ ...share, cropShare: { landlord: 40, of: 100 } }, 4.5, 200, noInputChange).profit, 4000)
assert.equal(rentDealResult({ ...share, cropShare: { landlord: 1, of: 2 } }, 4.5, 200, noInputChange).profit, -5000)
assert.deepEqual(rentDealResult({ ...share, lines: [line('seed', 0.01)] }, 1, 1, noInputChange), { grain: 100, landlordGrain: 33, rent: 0, costs: 1, profit: 66 })
// 1.005 dollars is a half cent that floating point alone rounds the wrong way.
assert.equal(planCostCents({ ...cash, lines: [line('seed', 1.005)] }, noInputChange), 101)

// Cash rent costs $850, share costs $500 plus a third of the grain. They meet where the third is worth $350.
assert.deepEqual(evenPrice(cash, share, 200, noInputChange), { price: 5.25, above: 'a' })
assert.deepEqual(evenPrice(share, cash, 200, noInputChange), { price: 5.25, above: 'b' })
assert.equal(compareRentDeals(cash, share, 5.25, 200, noInputChange).winner, 'tie')
// Two cash deals differ by the same amount at every price, and a deal that is cheaper on both counts always wins.
assert.equal(evenPrice(cash, { ...cash, rentPerAcre: 200 }, 200, noInputChange), null)
assert.equal(evenPrice({ ...cash, rentPerAcre: 0, lines: cheap }, { ...share, lines: full }, 200, noInputChange), null)

for (const bad of [0, -1, NaN, Infinity]) {
  assert.throws(() => rentDealResult(cash, bad, 200, noInputChange))
  assert.throws(() => rentDealResult(cash, 4.5, bad, noInputChange))
}
assert.throws(() => rentDealResult({ ...cash, rentPerAcre: -1 }, 4.5, 200, noInputChange))
assert.throws(() => rentDealResult({ ...share, landlordInputPct: 101 }, 4.5, 200, noInputChange))
assert.throws(() => rentDealResult({ ...share, cropShare: { landlord: 3, of: 3 } }, 4.5, 200, noInputChange))
assert.throws(() => planCostCents(cash, { ...noInputChange, seed: -101 }))
console.log('Rent deal profits, input price changes and break-even price passed.')
