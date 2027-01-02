import assert from 'node:assert/strict'
import type { GrainWorkspace, PositionScope } from './grain'
import type { BudgetCostLine, CropBudget } from './profitability'
import { calculateCurrentMarketingPosition, profitAtBid } from './currentMarketingPosition'
import { proposedSale } from './proposedSale'

const scope: PositionScope = { farm_id: 'farm', crop_year: 2027, commodity_id: 'corn_yellow', operating_entity_id: null, enterprise_label: null }
const budget = {
  ...scope, id: 'budget', name: '2027 corn', expected_yield_per_acre: 200, expected_price_per_bushel: 4.6,
  rp_coverage_pct: null, rp_aph_yield: null, rp_projected_price: null, rp_premium_per_acre: null, copied_from_budget_id: null,
  notes: null, marketing_active: true, profit_goal_per_acre: 50, delivery_cost_per_bushel: 0.15,
  created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z',
} as CropBudget
const line = { id: 'cost', budget_id: budget.id, category: 'custom', name: 'All crop costs', amount_per_acre: 900,
  created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z' } as BudgetCostLine
function workspace(bushels: number, acres = 1_000, contracts: unknown[] = [], overrides: Record<string, unknown> = {}) {
  return {
    fields: { farm: { id: scope.farm_id, time_zone: 'America/Chicago' } },
    production_estimates: [{ ...scope, id: 'estimate', planted_acres: acres, expected_bushels: bushels, actual_bushels: null, drives_math: 'projected' }],
    grain_contracts: contracts, grain_contract_deliveries: [], grain_settlements: [], grain_settlement_payments: [], grain_loads: [], firm_offers: [],
    ...overrides,
  } as unknown as GrainWorkspace
}
function cashContract(bushels: number, cash_price: number, patch: Record<string, unknown> = {}) {
  return { ...scope, id: 'contract', contract_type: 'forward_cash', bushels, cash_price, futures_price: null, basis: null,
    premium_cents_per_bu: 0, fee_cents: 0, landlord_share_pct: 0, delivery_end: null, deferred_payment_date: null, pricing_deadline: null, ...patch }
}

const original = calculateCurrentMarketingPosition({ workspace: workspace(200_000), scope, budget, costLines: [line] })!
assert.equal(original.breakevenBid, 4.65)
assert.equal(original.goalBid, 4.9)
assert.equal(original.projectedProfitPerAcre, 20)
assert.equal(original.projectedProfitTotal, 20_000)

const lowerYield = calculateCurrentMarketingPosition({ workspace: workspace(180_000), scope, budget, costLines: [line] })!
assert.equal(lowerYield.budgetYieldPerAcre, 200)
assert.equal(lowerYield.estimatedYieldPerAcre, 180)
assert.equal(lowerYield.budgetGoalBid, 4.9)
assert.equal(lowerYield.breakevenBid, 5.15)
assert.equal(lowerYield.goalBid, 5.43)
assert.equal(lowerYield.projectedProfitPerAcre, -72)
assert.equal(lowerYield.projectedProfitTotal, -72_000)

const sold = calculateCurrentMarketingPosition({ workspace: workspace(200_000, 1_000, [cashContract(40_000, 4.2)]), scope, budget, costLines: [line] })!
assert.equal(sold.pricedBushels, 40_000)
assert.equal(sold.committedBushels, 40_000)
assert.equal(sold.unpricedBushels, 160_000)
assert.equal(sold.breakevenBid, 4.77)
assert.equal(sold.goalBid, 5.08)
assert.deepEqual(profitAtBid(sold, 4.75), { perAcre: -2, total: -2000 })
assert.deepEqual(profitAtBid(sold, 5.08), { perAcre: 50.8, total: 50800 })
assert.equal(profitAtBid(sold, -4), null)
assert.equal(sold.projectedProfitPerAcre, -2)
assert.equal(sold.projectedProfitTotal, -2_000)
assert.equal(sold.deliveryCostAdjustmentCents, 0, 'Legacy contracts without a saved cost continue using budget hauling.')

const elevatorSale = calculateCurrentMarketingPosition({ workspace: workspace(200_000, 1_000, [
  cashContract(40_000, 4.2), cashContract(20_000, 5.35, { delivery_cost_per_bushel: 0.34 }),
]), scope, budget, costLines: [line] })!
assert.equal(elevatorSale.deliveryCostAdjustmentCents, -380_000)
assert.equal(elevatorSale.pricedRevenue, 275_000, 'Gross grain revenue stays separate from the delivery cost adjustment.')
assert.deepEqual(profitAtBid(elevatorSale, 4.75), { perAcre: 6.2, total: 6_200 })
assert.equal(proposedSale(sold, 20_000, 5.35, 4.75, 0, 0.34)?.profitTotal, 6_200)
assert.equal(proposedSale(sold, 20_000, 5.36, 4.75, 0, 0.34)?.profitTotal, 6_400,
  'A one-cent bid change increases a 20,000-bushel sale projection by $200 while retaining the elevator cost.')
assert.equal(profitAtBid(calculateCurrentMarketingPosition({ workspace: workspace(200_000, 1_000, [
  cashContract(40_000, 4.2), cashContract(20_000, 5.35, { delivery_cost_per_bushel: 0 }),
]), scope, budget, costLines: [line] })!, 4.75)?.total, 13_000,
  'A below-budget elevator cost remains a credit and is not lost in deductions.')

const fees = calculateCurrentMarketingPosition({ workspace: workspace(15_200, 80, [cashContract(5_320, 4.2, { fee_cents: 300 })], {
  grain_loads: [{ id: 'direct-sale', farm_id: scope.farm_id, commodity_id: scope.commodity_id, crop_year: scope.crop_year, voided_at: null,
    destination_kind: 'buyer', sale_kind: 'sale', load_date: '2027-11-01', net_bushels: 100 }],
  grain_settlements: [{ id: 'direct-settlement', farm_id: scope.farm_id, grain_load_id: 'direct-sale', grain_contract_delivery_id: null, wet_bushels: 100,
    gross_cents: 42_000, paid_bushels: 100, net_cents: 41_300, checkoff_cents: 200, discounts_cents: 500, payment_due_on: null }],
}), scope, budget, costLines: [line] })!
assert.equal(fees.feesCents, 300)
assert.equal(fees.deductionsCents, 1_000)
assert.equal(fees.breakevenBid, 5.27)
assert.equal(fees.goalBid, 5.68)

const actualWorkspace = workspace(180_000)
const actualEstimate = actualWorkspace.production_estimates[0]!
actualEstimate.drives_math = 'actual'
actualEstimate.actual_bushels = 160_000
const actual = calculateCurrentMarketingPosition({ workspace: actualWorkspace, scope, budget, costLines: [line] })!
assert.equal(actual.actual, true)
assert.equal(actual.productionBushels, 160_000)
assert.equal(actual.breakevenBid, 5.78)
assert.equal(actual.goalBid, 6.09)

const landlord = calculateCurrentMarketingPosition({ workspace: workspace(200_000, 1_000, [cashContract(40_000, 4.2, { landlord_share_pct: 50 })]),
  scope, budget, costLines: [line] })
assert.equal(landlord, null)
assert.equal(calculateCurrentMarketingPosition({ workspace: workspace(200_000), scope, budget: { ...budget, notes: 'farmrx:setup:U of I 2027' }, costLines: [line] }), null)

const basis = calculateCurrentMarketingPosition({ workspace: workspace(200_000, 1_000, [cashContract(40_000, 0, { contract_type: 'basis', cash_price: null, futures_price: 4.8 })]),
  scope, budget, costLines: [line], currentBasis: -0.2 })!
assert.equal(basis.committedBushels, 40_000)
assert.equal(basis.unpricedBushels, 200_000)
assert.equal(basis.goalBid, 4.9)
assert.equal(basis.shortfallBushels, 0)

const hta = calculateCurrentMarketingPosition({ workspace: workspace(100_000, 500, [
  cashContract(20_000, 0, { contract_type: 'hta', cash_price: null, futures_price: 4.8, basis: null }),
]), scope, budget, costLines: [line] })!
assert.equal(hta.committedBushels, 20_000)
assert.equal(hta.pricedBushels, 0)
assert.equal(hta.unpricedBushels, 100_000)
assert.equal(hta.breakevenBid, 4.65)
assert.equal(hta.goalBid, 4.90)
assert.deepEqual(profitAtBid(hta, 4.90), { perAcre: 50, total: 25000 })
assert.deepEqual(profitAtBid(hta, 4.75), { perAcre: 20, total: 10000 })

const oversold = calculateCurrentMarketingPosition({ workspace: workspace(200_000, 1_000, [cashContract(220_000, 4.2)]), scope, budget, costLines: [line] })!
assert.equal(oversold.shortfallBushels, 20_000)
assert.equal(oversold.goalBid, null)
assert.equal(oversold.projectedProfitTotal, null)

assert.equal(calculateCurrentMarketingPosition({ workspace: workspace(200_000, 1_000), scope: { ...scope, farm_id: 'other' }, budget, costLines: [line] }), null)
assert.equal(calculateCurrentMarketingPosition({ workspace: workspace(200_000, 0), scope, budget, costLines: [line] }), null)
console.log('Current marketing position regressions passed: same yield, short crop, prior sales, fees and deductions, basis, oversold and invalid scope.')
