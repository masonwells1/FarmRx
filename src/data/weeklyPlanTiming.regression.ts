import assert from 'node:assert/strict'
import type { CurrentMarketingPosition } from './currentMarketingPosition'
import type { GrainWorkspace, PositionScope } from './grain'
import { marketingCashForecast } from './planTiming'
import { weeklyPlanTiming } from './weeklyPlanTiming'

const scope: PositionScope = { farm_id: 'farm', crop_year: 2027, commodity_id: 'corn_yellow', operating_entity_id: null, enterprise_label: null }
const settings = { ...scope, id: 'settings', harvest_month: 10, pre_harvest_limit_pct: 40, storage_capacity_bushels: 100_000,
  cash_needed_by: '2027-06-30', cash_need_amount: 25_000, timing_by_month: { '2027-03-01': { delivery_month: '2027-10-01', payment_date: '2027-11-01' } }, created_at: '', updated_at: '' }
const position = { productionBushels: 200_000, deliveryCostPerBushel: 0.15 } as CurrentMarketingPosition
const workspace = (patch: Record<string, unknown> = {}) => ({
  fields: { farm: { id: scope.farm_id, time_zone: 'America/Chicago' } },
  marketing_plan_settings: [settings], marketing_plan_targets: [{ ...scope, id: 'target', target_month: '2027-03-01', target_pct_of_production: 10, target_price: 4.9, breakeven_relative_pct: null, deadline: null, notes: null, created_at: '', updated_at: '' }],
  grain_contracts: [], grain_contract_deliveries: [], grain_loads: [], firm_offers: [], grain_settlements: [], grain_settlement_payments: [], capabilities: { bin_movements: true, contract_price_finalization: true, contract_deliveries: true, grain_settlements: true }, ...patch,
} as unknown as GrainWorkspace)

assert.deepEqual(weeklyPlanTiming(workspace(), scope, position, '2027-06-24').map(row => row.kind), ['cash'], 'A deadline within seven calendar days appears.')
assert.equal(weeklyPlanTiming(workspace(), scope, position, '2027-06-23').length, 0, 'A deadline eight days away stays off this week list.')
assert.equal(weeklyPlanTiming(workspace(), scope, position, '2027-07-01').length, 1, 'An unpaid past deadline remains visible.')
const paid = workspace({ grain_contracts: [{ ...scope, id: 'contract', contract_type: 'forward_cash', buyer: 'Elevator', bushels: 100, cash_price: 4, futures_price: null, basis: null, premium_cents_per_bu: 0, marketing_type: null, marketing_history: [] }], grain_settlements: [{ id: 'settlement', farm_id: scope.farm_id, grain_load_id: null, grain_contract_delivery_id: 'delivery', settled_on: '2027-06-20', wet_bushels: 100, dry_bushels: 100, paid_bushels: 100, shrink_bushels: 0, price_dollars_per_bu: 250, gross_cents: 2_500_000, checkoff_cents: 0, discounts_cents: 0, net_cents: 2_500_000, payment_due_on: '2027-06-30', note: null, created_at: '' }], grain_contract_deliveries: [{ id: 'delivery', farm_id: scope.farm_id, grain_contract_id: 'contract', bushels: 100, delivered_on: '2027-06-20', note: null }], grain_settlement_payments: [{ id: 'payment', farm_id: scope.farm_id, grain_settlement_id: 'settlement', paid_on: '2027-06-22', amount_cents: 2_500_000, payment_kind: 'payment', note: null, created_at: '' }] })
assert.equal(weeklyPlanTiming(paid, scope, position, '2027-06-24').length, 0, 'A cash need already met by recorded payments is cleared.')
const late = { ...paid, grain_settlement_payments: paid.grain_settlement_payments!.map(row => ({ ...row, paid_on: '2027-07-02' })) }
assert.match(weeklyPlanTiming(late, scope, position, '2027-07-01')[0]!.detail, /still needed/, 'Future receipts do not cover the cash need.')
assert.match(weeklyPlanTiming(late, scope, position, '2027-07-02')[0]!.detail, /still needed/, 'A payment after a past deadline does not rewrite cash received by that deadline.')
const partial = { ...paid, grain_settlement_payments: paid.grain_settlement_payments!.map(row => ({ ...row, amount_cents: 1_000_000 })) }
assert.deepEqual(marketingCashForecast(partial, scope, 2_500_000, '2027-06-30', '2027-06-24'),
  { receivedCents: 1_000_000, confirmedDueCents: 1_500_000, overdueCents: 0, uncoveredCents: 0 }, 'Partial payment and remaining dated settlement cover the goal without double counting.')
const netSettlement = { ...paid, grain_settlement_payments: [], grain_settlements: paid.grain_settlements!.map(row => ({ ...row, checkoff_cents: 30_000, discounts_cents: 20_000, net_cents: 2_450_000 })) }
assert.equal(marketingCashForecast(netSettlement, scope, 2_500_000, '2027-06-30', '2027-06-24').confirmedDueCents, 2_450_000,
  'Confirmed receipts use settlement net after checkoff and discounts, not the gross line.')
assert.equal(marketingCashForecast(partial, scope, null, '2027-06-30', '2027-06-24').uncoveredCents, null,
  'A saved deadline without a cash amount still reports receipts but does not invent a gap.')
const dateOnly = { ...paid, marketing_plan_settings: [{ ...settings, cash_need_amount: null }] }
assert.match(weeklyPlanTiming(dateOnly, scope, position, '2027-06-24')[0]!.detail, /received so far/,
  'The weekly view keeps received-to-cutoff visible when only a cash deadline is saved.')
assert.equal(marketingCashForecast(paid, scope, 2_500_000, '2027-06-30', '2027-06-24').confirmedDueCents, 0,
  'A settlement already paid is not counted as future confirmed cash.')
const overpaid = { ...paid, grain_settlement_payments: paid.grain_settlement_payments!.map(row => ({ ...row, amount_cents: 2_600_000 })) }
assert.equal(marketingCashForecast(overpaid, scope, 2_500_000, '2027-06-30', '2027-06-24').confirmedDueCents, 0,
  'An overpaid settlement never creates a negative balance or a duplicate forecast receipt.')
const deferred = { ...paid, grain_contracts: paid.grain_contracts.map(row => ({ ...row, marketing_type: 'deferred_payment' as const, deferred_payment_date: '2027-06-30' })),
  grain_settlement_payments: [], grain_settlements: paid.grain_settlements!.map(row => ({ ...row, payment_due_on: null })) }
assert.equal(marketingCashForecast(deferred, scope, 2_500_000, '2027-06-30', '2027-06-24').confirmedDueCents, 2_500_000,
  'A delivered contract settlement may use its explicitly saved deferred payment date.')
const directLoad = { id: 'load', farm_id: scope.farm_id, load_date: '2027-06-20', truck_equipment_id: null, truck_name: null, origin_kind: 'field', origin_grain_bin_id: null, origin_crop_assignment_id: null,
  destination_kind: 'buyer', destination_buyer: 'Elevator', destination_grain_contract_id: null, destination_grain_bin_id: null, sale_kind: 'sale', commodity_id: scope.commodity_id, crop_year: scope.crop_year,
  gross_lbs: null, tare_lbs: null, net_bushels: 100, moisture_pct: null, ticket_number: null, photo_path: null, notes: null, effect_bin_out: false, effect_bin_in: false, effect_contract_delivery: false,
  effect_harvest: false, voided_at: null, void_reason: null, created_at: '', updated_at: '' } as const
const directSale = { ...paid, grain_contracts: [], grain_contract_deliveries: [], grain_loads: [directLoad], grain_settlement_payments: [],
  grain_settlements: paid.grain_settlements!.map(row => ({ ...row, grain_load_id: 'load', grain_contract_delivery_id: null })) }
assert.equal(marketingCashForecast(directSale, scope, 2_500_000, '2027-06-30', '2027-06-24').confirmedDueCents, 2_500_000,
  'Dated settlement for a direct buyer load is included once in that crop.')
const futureDue = { ...paid, grain_settlement_payments: [], grain_settlements: paid.grain_settlements!.map(row => ({ ...row, payment_due_on: '2027-11-01' })) }
assert.equal(marketingCashForecast(futureDue, scope, 2_500_000, '2027-06-30', '2027-06-24').confirmedDueCents, 0,
  'A payment date after the cutoff never covers the earlier cash goal.')
const december = { ...futureDue, grain_contracts: futureDue.grain_contracts.map(row => ({ ...row, deferred_payment_date: '2027-12-15' })),
  grain_settlements: futureDue.grain_settlements.map(row => ({ ...row, payment_due_on: null })) }
assert.equal(marketingCashForecast(december, scope, 2_500_000, '2027-11-01', '2027-06-24').uncoveredCents, 2_500_000)
assert.equal(marketingCashForecast(december, scope, 2_500_000, '2027-12-15', '2027-06-24').confirmedDueCents, 2_500_000)
assert.equal(marketingCashForecast(december, scope, 2_500_000, '2027-12-15', '2027-06-19').confirmedDueCents, 0, 'A future settlement is not a confirmed receipt.')
const undated = { ...paid, grain_settlement_payments: [], grain_settlements: paid.grain_settlements!.map(row => ({ ...row, payment_due_on: null })) }
assert.equal(marketingCashForecast(undated, scope, 2_500_000, '2027-06-30', '2027-06-24').confirmedDueCents, 0,
  'A settlement without an explicit due date is not presented as scheduled cash.')
assert.equal(marketingCashForecast(late, scope, 2_500_000, '2027-06-30', '2027-07-02').receivedCents, 0,
  'For a past deadline, actual cash is capped at the deadline even when paid later.')
const overdue = { ...paid, grain_settlement_payments: [] }
assert.equal(marketingCashForecast(overdue, scope, 2_500_000, '2027-07-31', '2027-07-02').overdueCents, 2_500_000,
  'Overdue settlement balances stay visible separately from upcoming confirmed receipts.')
assert.equal(marketingCashForecast(workspace({ capabilities: { bin_movements: true, contract_price_finalization: true, contract_deliveries: true, grain_settlements: false } }), scope, 2_500_000, '2027-06-30', '2027-06-24').uncoveredCents, null,
  'Unavailable settlement capability stays unknown rather than being treated as zero.')
assert.match(weeklyPlanTiming(workspace({ capabilities: { bin_movements: true, contract_price_finalization: true, contract_deliveries: true, grain_settlements: false } }), scope, position, '2027-06-24')[0]!.detail, /unavailable/, 'Unavailable settlement records are not mistaken for zero payments.')
assert.equal(weeklyPlanTiming(workspace(), scope, position, '2027-09-24').some(row => row.kind === 'storage'), false)
assert.equal(weeklyPlanTiming(workspace(), scope, position, '2027-09-25').some(row => row.kind === 'storage'), true)
assert.equal(weeklyPlanTiming(workspace(), scope, position, '2027-10-01').some(row => row.kind === 'storage'), true, 'Harvest week warns when saved delivery timing leaves projected grain over capacity.')
assert.equal(weeklyPlanTiming(workspace(), scope, position, '2027-11-01').some(row => row.kind === 'storage'), false, 'Storage planning warnings stop after the saved harvest month.')
assert.equal(weeklyPlanTiming(workspace(), scope, position, '2027-09-01').some(row => row.kind === 'storage'), false, 'A harvest month several weeks away does not create a storage alarm.')
assert.equal(weeklyPlanTiming(workspace({ marketing_plan_targets: [] }), scope, position, '2027-10-01').at(-1)?.detail.includes('100,000 bushels'), true, 'With no scheduled deliveries, the full projected crop remains above capacity.')
assert.equal(weeklyPlanTiming(workspace(), { ...scope, commodity_id: 'soybeans' }, position, '2027-06-24').length, 0, 'A plan from another crop is never used.')
console.log('Weekly marketing timing regressions passed.')
