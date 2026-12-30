import assert from 'node:assert/strict'
import type { CurrentMarketingPosition } from './currentMarketingPosition'
import type { GrainWorkspace, PositionScope } from './grain'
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
assert.match(weeklyPlanTiming(late, scope, position, '2027-07-01')[0]!.detail, /short/, 'Future receipts do not cover the cash need.')
assert.equal(weeklyPlanTiming(late, scope, position, '2027-07-02').length, 0, 'A late payment clears the current reminder.')
assert.match(weeklyPlanTiming(workspace({ capabilities: { bin_movements: true, contract_price_finalization: true, contract_deliveries: true, grain_settlements: false } }), scope, position, '2027-06-24')[0]!.detail, /unavailable/, 'Unavailable settlement records are not mistaken for zero payments.')
assert.equal(weeklyPlanTiming(workspace(), scope, position, '2027-09-24').some(row => row.kind === 'storage'), false)
assert.equal(weeklyPlanTiming(workspace(), scope, position, '2027-09-25').some(row => row.kind === 'storage'), true)
assert.equal(weeklyPlanTiming(workspace(), scope, position, '2027-10-01').some(row => row.kind === 'storage'), true, 'Harvest week warns when saved delivery timing leaves projected grain over capacity.')
assert.equal(weeklyPlanTiming(workspace(), scope, position, '2027-11-01').some(row => row.kind === 'storage'), false, 'Storage planning warnings stop after the saved harvest month.')
assert.equal(weeklyPlanTiming(workspace(), scope, position, '2027-09-01').some(row => row.kind === 'storage'), false, 'A harvest month several weeks away does not create a storage alarm.')
assert.equal(weeklyPlanTiming(workspace({ marketing_plan_targets: [] }), scope, position, '2027-10-01').at(-1)?.detail.includes('100,000 bushels'), true, 'With no scheduled deliveries, the full projected crop remains above capacity.')
assert.equal(weeklyPlanTiming(workspace(), { ...scope, commodity_id: 'soybeans' }, position, '2027-06-24').length, 0, 'A plan from another crop is never used.')
console.log('Weekly marketing timing regressions passed.')
