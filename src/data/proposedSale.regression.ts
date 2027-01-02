import assert from 'node:assert/strict'
import { calculateCurrentMarketingPosition, profitAtBid } from './currentMarketingPosition'
import type { GrainWorkspace } from './grain'
import type { BudgetCostLine, CropBudget } from './profitability'
import { proposedSale } from './proposedSale'

const scope = { farm_id: 'farm', crop_year: 2027, commodity_id: 'corn_yellow', operating_entity_id: null, enterprise_label: null }
const budget = { ...scope, id: 'budget', expected_yield_per_acre: 200, expected_price_per_bushel: 4.6,
  profit_goal_per_acre: 50, delivery_cost_per_bushel: 0.15 } as CropBudget
const costs = [{ budget_id: budget.id, amount_per_acre: 900 }] as BudgetCostLine[]
const contract = { ...scope, id: 'contract', contract_type: 'forward_cash', bushels: 40_000, cash_price: 4.2,
  futures_price: null, basis: null, premium_cents_per_bu: 0, fee_cents: 0, landlord_share_pct: 0 }
const workspace = (contracts: unknown[] = [], estimate = 200_000) => ({
  fields: { farm: { id: scope.farm_id, time_zone: 'America/Chicago' } },
  production_estimates: [{ ...scope, id: 'estimate', planted_acres: 1_000, expected_bushels: estimate, actual_bushels: null, drives_math: 'projected' }],
  grain_contracts: contracts, grain_contract_deliveries: [], grain_settlements: [], grain_settlement_payments: [], grain_loads: [], firm_offers: [],
}) as unknown as GrainWorkspace
function position(contracts: unknown[] = [], estimate = 200_000) {
  return calculateCurrentMarketingPosition({ workspace: workspace(contracts, estimate), scope, budget, costLines: costs })!
}

const sale = proposedSale(position([contract]), 20_000, 5.1, 4.6, 0)!
assert.deepEqual(sale, { gross: 102_000, netCents: 9_900_000, netProceeds: 99_000, committedBushels: 60_000, unpricedBushels: 140_000,
  goalBid: 5.08, breakevenBid: 4.72, profitTotal: -16_000, profitPerAcre: -16 })
assert.equal(profitAtBid(position([contract]), 5.25, 0.34)?.total, 47_600, 'Do not reprice hauling on earlier sales.')
assert.equal(proposedSale(position([contract]), 20_000, 5.25, 4.75, 0, 0.34)?.profitTotal, 4_200)
assert.equal(proposedSale(position([contract]), 20_000, 5.35, 4.75, 0, 0.34)?.netProceeds, 100_200)
assert.equal(proposedSale(position(), 0.5, 0.16, 4.75, 0, 0.15)?.netProceeds, 0.01)
assert.equal(proposedSale(position(), 0.5, 0.14, 4.75, 0, 0.15)?.netProceeds, -0.01)
assert.equal(proposedSale(position([contract]), 20_000, 5.25, 4.75, 0, -0.01), null)
const higherHauling = proposedSale(position([contract]), 20_000, 5.1, 4.6, 0, 0.30)!
assert.equal(higherHauling.gross, sale.gross, 'The displayed gross stays the elevator quote.')
assert.equal(higherHauling.profitTotal, sale.profitTotal - 3_000, 'Hauling above the budget rate reduces only this sale preview by the extra cost.')
assert.equal(proposedSale(position([contract]), 20_000, 5.1, 4.6, 0, 0.15)?.profitTotal, sale.profitTotal, 'The budget delivery rate preserves existing sale behavior.')
assert.equal(proposedSale(position(), 20_000, 5.1, 4.6, 0)?.profitTotal, 0)
assert.equal(proposedSale(position(), 200_000, 5.1, 4.6, 0)?.profitTotal, 90_000)
assert.equal(proposedSale(position(), 200_000, 5.1, 4.6, 0)?.goalBid, null, 'No price remains to earn a goal once the full crop is sold.')
assert.equal(proposedSale(position([contract]), 160_000, 5.1, 4.6, 0)?.unpricedBushels, 0)
assert.equal(proposedSale(position([contract]), 140_000, 5.1, 4.6, 20_000)?.committedBushels, 180_000)
const basis = { ...contract, contract_type: 'basis', cash_price: null, futures_price: 4.8, basis: null }
assert.equal(proposedSale(position([basis]), 140_000, 5.1, 4.6, 20_000)?.committedBushels, 180_000,
  'An open basis contract and pending offer both reserve bushels.')
assert.equal(proposedSale(position(), 1, 1.005, 1.005, 0)?.gross, 1.01, 'A half-cent gross rounds like Grain contract pricing.')
const direct = { ...workspace([contract]), grain_loads: [{ id: 'direct', farm_id: scope.farm_id, commodity_id: scope.commodity_id,
  crop_year: scope.crop_year, voided_at: null, destination_kind: 'buyer', sale_kind: 'sale', load_date: '2027-07-01', net_bushels: 100 }],
  grain_settlements: [{ id: 'settlement', farm_id: scope.farm_id, grain_load_id: 'direct', grain_contract_delivery_id: null,
    settled_on: '2027-07-01', wet_bushels: 100, dry_bushels: 100, paid_bushels: 100, shrink_bushels: 0,
    price_dollars_per_bu: 4.2, gross_cents: 42_000, checkoff_cents: 0, discounts_cents: 0, net_cents: 42_000,
    payment_due_on: null, note: null, created_at: '' }] } as unknown as GrainWorkspace
const withDirect = calculateCurrentMarketingPosition({ workspace: direct, scope, budget, costLines: costs })!
assert.equal(withDirect.committedBushels, 40_100)
assert.equal(proposedSale(withDirect, 159_900, 5.1, 4.6, 0)?.committedBushels, 200_000,
  'A direct sale is already counted in commitments and cannot be sold twice.')
const invalid: [number, number, number, number][] = [
  [200_000, 5.1, 4.6, 0], [1.001, 5.1, 4.6, 0], [20_000, 5.1000001, 4.6, 0],
  [20_000, 5.1, 4.6, 140_000.01], [20_000, Number.NaN, 4.6, 0],
]
for (const values of invalid) assert.equal(proposedSale(position([contract]), ...values), null)
assert.equal(proposedSale(position([contract], 50_000), 20_000, 5.1, 4.6, 0), null, 'A crop short of current commitments cannot accept a new sale.')
console.log('Proposed sale scenarios passed: projected profit, remaining goals, sold-crop edge, and available bushels.')
