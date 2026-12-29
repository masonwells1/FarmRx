import { forecastTiming, planChecks, timingError } from './planTiming'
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

console.log('Marketing plan share and timing checks passed')
