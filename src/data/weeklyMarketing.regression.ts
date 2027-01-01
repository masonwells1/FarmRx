import assert from 'node:assert/strict'
import { calculateCurrentMarketingPosition } from './currentMarketingPosition'
import type { CashBid, GrainWorkspace } from './grain'
import type { BudgetCostLine, CropBudget } from './profitability'
import { netBidSummary, plannedSaleBids, weeklyMarketingActions } from './weeklyMarketing'

const scope = { farm_id: 'farm', crop_year: 2027, commodity_id: 'corn', operating_entity_id: null, enterprise_label: null }
const budget = { ...scope, id: 'budget', expected_yield_per_acre: 200, expected_price_per_bushel: 4.60,
  profit_goal_per_acre: 50, delivery_cost_per_bushel: 0.15 } as CropBudget
const costLines = [{ budget_id: budget.id, amount_per_acre: 900 }] as BudgetCostLine[]
const march = { ...scope, target_month: '2027-03-01', target_price: 4.9, target_pct_of_production: 10, deadline: '2027-03-03' }
const may = { ...march, target_month: '2027-05-01', target_price: 5.1, deadline: null }
const bid: CashBid = { ...scope, id: 'bid', elevator: 'Home', bid_date: '2027-02-25', cash_price: 4.9, delivery_start: '2027-10-01', delivery_end: '2027-10-31',
  basis: -0.15, notes: null, feed_source: null, feed_report_id: null, feed_geography: null, created_at: '', updated_at: '' }
const settings = { ...scope, harvest_month: 10, pre_harvest_limit_pct: 40, storage_capacity_bushels: null,
  timing_by_month: { '2027-03-01': { delivery_month: '2027-10-01', payment_date: null } } }
const contract = { ...scope, id: 'sale', buyer: 'Mill', bushels: 20000, contract_type: 'forward_cash', cash_price: 4.2,
  pricing_deadline: '2027-02-27', premium_cents_per_bu: 0 }
function fixture(patch: Record<string, unknown>) {
  const workspace = {
    fields: { farm: { id: 'farm', time_zone: 'America/Chicago' }, commodities: [{ id: 'corn', crop_family: 'corn' }] },
    production_estimates: [{ ...scope, planted_acres: 1000, expected_bushels: 200000 }],
    grain_contracts: [], grain_loads: [], grain_contract_deliveries: [], grain_sale_limits: [], firm_offers: [],
    cash_bids: [bid], marketing_plan_settings: [settings], marketing_plan_targets: [may, { ...march, enterprise_label: 'Other' }, march], ...patch,
  } as unknown as GrainWorkspace
  const position = calculateCurrentMarketingPosition({ workspace, scope, budget, costLines })!
  return { workspace, position }
}
function list(patch: Record<string, unknown> = {}, at = '2027-02-25T18:00:00Z') {
  const { workspace, position } = fixture(patch)
  return weeklyMarketingActions(workspace, scope, position, new Date(at))
}

assert.match(list()[0]!.detail, /Net \$4\.75\/bu after budget hauling/, 'The $4.90 elevator target and bid each include $0.15 hauling.')
assert.match(list()[0]!.detail, /20,000 bu.*Mar 3, 2027.*meets/)
assert.doesNotMatch(list({}, '2027-02-25T04:00:00Z')[0]!.detail, /Due Mar/, 'Still Wednesday on the farm')
assert.match(list({ cash_bids: [{ ...bid, cash_price: 4.899999 }] })[0]!.detail, /4.899999.*below/)
const cost = { farm_id: 'farm', elevator_key: 'home', cost_per_bushel: 0.34, updated_at: bid.updated_at }
assert.match(list({ grain_elevator_costs: [cost] })[0]!.detail, /Net \$4\.56\/bu.*is below your \$4\.75\/bu net target/, 'Do not call an unprofitable net a hit just because the gross bid met the target.')
assert.match(list({ grain_elevator_costs: [{ ...cost, cost_per_bushel: 0 }] })[0]!.detail, /Net \$4\.90\/bu.*meets/)
for (const other of [{ ...cost, farm_id: 'other' }, { ...cost, elevator_key: 'other' }, { ...cost, cost_per_bushel: null }]) {
  assert.deepEqual(list({ grain_elevator_costs: [other] }), list(), 'A reset, another location or another farm cannot replace budget hauling.')
}
const novemberBid = { ...bid, id: 'november-bid', elevator: 'West elevator', cash_price: 5.25, delivery_start: '2027-11-01', delivery_end: '2027-11-30' }
const novemberEndOnly = { ...novemberBid, delivery_start: null }
assert.equal(list({ cash_bids: [novemberEndOnly] })[0]!.kind, 'bid', 'A November end alone cannot cover the October target.')
assert.match(list({ cash_bids: [novemberEndOnly], marketing_plan_settings: [] })[0]!.detail, /November 2027 delivery/)
const octoberAction = list({ cash_bids: [novemberBid, bid] })[0]!
assert.match(octoberAction.detail, /Home at \$4\.90.*October 2027 delivery/, 'The fresh October bid remains the actionable quote even when a newer quote is for November.')
for (const patch of [{ bid_date: '2027-02-22' }, { feed_source: 'usda_mars' }, { farm_id: 'other' },
  { delivery_start: '2027-11-01', delivery_end: '2027-11-30' }, { delivery_start: null, delivery_end: null }]) {
  assert.equal(list({ cash_bids: [{ ...bid, ...patch }] })[0]!.kind, 'bid')
}
// ($950,000 goal + $30,000 haul - $42,000 signed) / 190,000 rounds up to $4.94.
assert.match(list({ grain_contracts: [{ ...contract, bushels: 10000 }] })[0]!.detail, /10,000 bu.*meets.*\$0.04\/bu below/)
assert.match(list({ grain_contracts: [contract] })[0]!.title, /May/, 'Signed bushels cover March')
const basis = { ...contract, contract_type: 'basis', cash_price: null, futures_price: null, basis: -0.25 }
assert.deepEqual(list({ grain_contracts: [basis] }).map(item => item.title), ['Price 20,000 bu with Mill', 'Review the May target'])
assert.match(list({ grain_contracts: [{ ...contract, bushels: 200000 }] })[0]!.title, /preharvest limit/)
assert.deepEqual(list({ grain_contracts: [{ ...contract, bushels: 200000 }], marketing_plan_settings: [] }), [])
assert.match(list({ grain_contracts: [{ ...contract, bushels: 220000 }] })[0]!.detail, /exceed.*20,000 bu/)
assert.match(list({ grain_sale_limits: [{ ...scope, sale_limit_bushels: 0 }] })[0]!.title, /sale limit/)
const offer = { ...scope, status: 'open', bushels: 80000, expires_on: '2027-03-03', buyer: 'Mill' }
assert.deepEqual(list({ firm_offers: [offer] }).map(item => item.kind), ['offers', 'offers', 'plan'], 'Offers use the limit without clearing the plan deadline')
assert.match(list({ firm_offers: [{ ...offer, expires_on: '2027-02-24' }] })[0]!.title, /March/)
assert.match(list({}, '2027-03-04T17:00:00Z')[0]!.detail, /Passed/)
assert.match(list({ marketing_plan_targets: [{ ...march, deadline: null }] }, '2027-11-01T17:00:00Z')[0]!.detail, /delivery.*passed/)
const october = [
  { ...bid, id: 'town', cash_price: 5.1 },
  { ...bid, id: 'river', elevator: 'River', cash_price: 5.25, created_at: '2027-02-25T17:00:00Z' },
]
const quotes = { cash_bids: october, grain_elevator_costs: [{ ...cost, elevator_key: 'river' }] }
function compare(patch: Record<string, unknown> = {}, at = '2027-02-25T18:00:00Z') {
  const { workspace, position } = fixture({ ...quotes, ...patch })
  return plannedSaleBids(workspace, scope, position, new Date(at)).comparison
}
assert.match(list(quotes)[0]!.detail, /Home at \$5\.10.*Net \$4\.95/, 'Weekly action must follow the highest net, even when the higher gross is newer.')
assert.equal(netBidSummary(compare()!), 'Home pays $800 more than River on 20,000 bu.')
assert.equal(netBidSummary(compare({ grain_contracts: [{ ...contract, bushels: 12000 }] })!), 'Home pays $320 more than River on 8,000 bu.')
assert.equal(compare({ grain_contracts: [{ ...basis, bushels: 7500 }] })?.bushels, 12500)
assert.equal(compare({ grain_sale_limits: [{ ...scope, sale_limit_bushels: 5000 }] })?.advantageTotal, 200)
assert.equal(compare({ firm_offers: [{ ...offer, bushels: 72500 }] })?.bushels, 7500, 'An open offer reserves part of the preharvest limit.')
assert.equal(compare({ firm_offers: [offer] }), null)
assert.equal(compare({ firm_offers: [{ ...offer, expires_on: '2027-02-24' }] })?.bushels, 20000)
assert.equal(compare({ marketing_plan_settings: [] }), null)
assert.equal(compare({ marketing_plan_settings: [{ ...settings, timing_by_month: { [march.target_month]: { delivery_month: null } } }] }), null)
assert.equal(compare({ cash_bids: [
  { ...october[0], delivery_end: null }, { ...october[1], delivery_start: null, delivery_end: '2027-10-01' },
] })?.advantageTotal, 800, 'A start-only and an end-only quote for the same day can both serve that delivery.')
assert.equal(compare({ marketing_plan_targets: [] }), null)
assert.equal(compare({ grain_contracts: [contract], marketing_plan_targets: [march] }), null)
assert.equal(compare({ marketing_plan_targets: [{ ...march, deadline: '2027-02-24' }] }), null)
assert.equal(compare({ marketing_plan_settings: [{ ...settings, pre_harvest_limit_pct: 5 }] })?.bushels, 10000)
assert.match(netBidSummary(compare({ grain_elevator_costs: [{ ...cost, elevator_key: 'river', cost_per_bushel: 0.30 }] })!), /tie on 20,000 bu/)
console.log('Weekly marketing plan, contract, limit, date and bid checks passed.')
