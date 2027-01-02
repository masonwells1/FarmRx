import { forecastTiming, planChecks, saleCashImpact, saleCashNeed, timingError, type SaleCashNeed } from './planTiming'
import { planShare } from './cropTargets'
import { strict as assert } from 'node:assert'

const months = [10, 10, 10, 15, 15].map(percent => ({ percent, price: 4.90 }))
assert.deepEqual(planShare(200000, 1000, 900, 0.15, months), { netProceeds: 570000, contributionPerAcre: 30 })
assert.deepEqual(planShare(180000, 1000, 900, 0.15, months), { netProceeds: 513000, contributionPerAcre: -27 })
assert.equal(planShare(200000, 1000, 900, 0.15, months.slice(0, 2))?.netProceeds, 190000)
assert.equal(planShare(200000, 1000, 900, 0.15, [])?.netProceeds, 0)
assert.equal(planShare(180000, 1000, 900, 0.15, [{ percent: 100, price: 5.43 }])?.contributionPerAcre, 50.4)
assert.equal(planShare(180000, 0, 900, 0.15, months), null)
assert.equal(planShare(0, 1000, 900, 0.15, months), null)
assert.equal(planShare(180000, 1000, 900, 0.15, [...months, ...months]), null)
assert.equal(planShare(180000, 1000, 900, 0.15, [{ percent: 50, price: null }]), null)
assert.equal(planShare(1, 1, 0, 0, [{ percent: 50, price: 1.01 }])?.netProceeds, 0.51)

const scheduled = [
  { targetMonth: '2027-03-01', percent: 10, price: 4.9 },
  { targetMonth: '2027-05-01', percent: 10, price: 4.9 },
]
const checks = planChecks()
checks.cash_needed_by = '2027-06-30'
const harvest = '2027-10-01'
const forecast = () => forecastTiming(checks, harvest, scheduled, 200000, 0.15)
assert.deepEqual(forecast(), { storage: 200000, potential: 0 })
checks.timing_by_month['2027-03-01'] = { delivery_month: harvest, payment_date: '2027-11-01' }
checks.timing_by_month['2027-05-01'] = { delivery_month: '2027-12-01', payment_date: null }
assert.equal(timingError(checks, harvest), '')
assert.deepEqual(forecast(), { storage: 180000, potential: 0 })
checks.cash_needed_by = '2027-11-01'
assert.equal(forecast().potential, 95000)
checks.timing_by_month['2027-05-01'].payment_date = '2027-12-31'
checks.cash_needed_by = '2027-12-31'
assert.equal(forecast().potential, 190000)
assert.ok(timingError(checks, '2027-11-01'))
checks.timing_by_month['2027-03-01'].payment_date = '2027-09-30'
assert.ok(timingError(checks, harvest))

const scope = { farm_id: 'farm', crop_year: 2027, commodity_id: 'corn', operating_entity_id: null, enterprise_label: null }
const cashWorkspace = {
  fields: { fields: [], crop_assignments: [] },
  capabilities: { grain_settlements: true },
  grain_loads: [
    { id: 'corn-sale', ...scope, load_date: '2027-09-01', origin_kind: 'field', origin_crop_assignment_id: null,
      destination_kind: 'buyer', sale_kind: 'sale', net_bushels: 1000, voided_at: null },
    { id: 'soy-sale', ...scope, commodity_id: 'soybeans', load_date: '2027-09-01', origin_kind: 'field', origin_crop_assignment_id: null,
      destination_kind: 'buyer', sale_kind: 'sale', net_bushels: 500, voided_at: null },
  ],
  grain_contracts: [], grain_contract_deliveries: [],
  grain_settlements: [{ id: 'corn-settlement', farm_id: 'farm', grain_load_id: 'corn-sale', grain_contract_delivery_id: null,
    settled_on: '2027-09-02', wet_bushels: 1000, dry_bushels: 1000, paid_bushels: 1000, shrink_bushels: 0,
    price_dollars_per_bu: 10, gross_cents: 1_000_000, checkoff_cents: 0, discounts_cents: 0, net_cents: 1_000_000,
    payment_due_on: '2027-10-31', note: null, created_at: '2027-09-02T12:00:00Z' }],
  grain_settlement_payments: [{ id: 'advance', farm_id: 'farm', grain_settlement_id: 'corn-settlement',
    paid_on: '2027-09-05', amount_cents: 200_000, payment_kind: 'advance', note: null, created_at: '2027-09-05T12:00:00Z' }],
  firm_offers: [], marketing_plan_settings: [{ ...scope, id: 'settings', harvest_month: 10, pre_harvest_limit_pct: 40,
    storage_capacity_bushels: null, cash_needed_by: '2027-11-01', cash_need_amount: 185_000, timing_by_month: {},
    created_at: '2027-01-01T12:00:00Z', updated_at: '2027-01-01T12:00:00Z' }],
} as unknown as import('./grain').GrainWorkspace
const need: SaleCashNeed | null = saleCashNeed(cashWorkspace, scope, '2027-09-15')
assert.deepEqual(need, { deadline: '2027-11-01', neededCents: 18_500_000, uncoveredCents: 17_500_000, today: '2027-09-15', earliest: '2027-10-01' })
assert.equal(saleCashImpact(need, 10_020_000, '2027-09-30', '2027-09-15').status, 'invalid')
assert.equal(saleCashNeed(cashWorkspace, { ...scope, commodity_id: 'soybeans' }, '2027-09-15'), null)
assert.equal(saleCashNeed({ ...cashWorkspace, capabilities: { grain_settlements: false } } as typeof cashWorkspace, scope, '2027-09-15')?.uncoveredCents, null)
assert.equal(saleCashNeed(cashWorkspace, scope, '2027-09-31'), null)
const timing = (paymentDate: string, netCents = 10_020_000, cashNeed: SaleCashNeed | null = need) => saleCashImpact(cashNeed, netCents, paymentDate, '2027-10-01')
const unavailable: SaleCashNeed = { ...need!, uncoveredCents: null }
assert.deepEqual(timing('2027-11-01'), { status: 'on-time', remainingCents: 7_480_000, appliedCents: 10_020_000 })
assert.deepEqual(timing('2027-10-01', 17_500_000), { status: 'on-time', remainingCents: 0, appliedCents: 17_500_000 })
assert.deepEqual(timing('2027-10-01', 20_000_000), { status: 'on-time', remainingCents: 0, appliedCents: 17_500_000 })
assert.deepEqual(timing('2027-11-02'), { status: 'late', remainingCents: 17_500_000, appliedCents: 0 })
assert.deepEqual(timing('2027-09-30'), { status: 'invalid', remainingCents: 17_500_000, appliedCents: 0 })
assert.equal(timing('2027-10-01', 1000, unavailable).status, 'unavailable')
assert.equal(timing('').status, 'unknown')
assert.equal(saleCashImpact({ ...need!, uncoveredCents: 0 }, 0, '', '').status, 'covered')
assert.equal(timing('2027-10-01', 0).status, 'no-proceeds')
assert.equal(timing('2027-10-01', -1).status, 'no-proceeds')
assert.equal(timing('bad').status, 'invalid')
assert.equal(timing('2027-10-01', 1000, { ...need!, deadline: '2027-09-14' }).status, 'past')
assert.deepEqual(saleCashImpact(null, 10_020_000, '2027-10-01', '2027-10-01'), { status: 'unavailable', remainingCents: null, appliedCents: 0 })

console.log('Marketing plan share and timing checks passed')
