import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { validateTarget, type MarketingPlanTarget } from './grain'
import { isGrainReminderCurrent, isPlanTargetPriceAlertCurrent } from '../../supabase/functions/_shared/grainAlertRecheck'
import { runWithRetainedExpectedOwnerAccess } from '../../supabase/functions/_shared/grainAlertAccessFence'

function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message) }
const today = '2026-10-12'
const now = new Date('2026-10-12T15:00:00.000Z')
const baseCheck = { targetPrice: 4.75, targetCommodityId: 'corn', bidPrice: 4.80, bidCommodityId: 'corn', bidDate: today, deliveryEligible: true, today, now }

assert(isPlanTargetPriceAlertCurrent(baseCheck), 'A fresh current-crop bid meeting a saved target must remain deliverable.')
const cutoff = { ...baseCheck, today: '2026-10-14', now: new Date('2026-10-14T11:59:59.000Z') }
assert(isPlanTargetPriceAlertCurrent(cutoff), 'A weekday bid at exactly 36 hours must still qualify.')
assert(!isPlanTargetPriceAlertCurrent({ ...cutoff, now: new Date(cutoff.now.getTime() + 1) }), 'A bid after 36 hours must be withheld.')
assert(!isPlanTargetPriceAlertCurrent({ ...baseCheck, bidDate: '2026-10-11' }), 'A Sunday bid does not qualify on Monday morning.')
assert(!isPlanTargetPriceAlertCurrent({ ...baseCheck, deliveryEligible: false }), 'A bid for a future crop-year delivery must not satisfy the current target.')
assert(!isPlanTargetPriceAlertCurrent({ ...baseCheck, targetPrice: null }), 'A target without a saved price must never pass the server recheck.')
assert(!isPlanTargetPriceAlertCurrent({ ...baseCheck, bidDate: '2026-10-09' }), 'A Friday bid must not pass Monday’s 36-hour plan-alert freshness recheck.')
assert(!isPlanTargetPriceAlertCurrent({ ...baseCheck, bidDate: '2026-10-13' }), 'A future-dated bid must not pass the server recheck.')
assert(!isPlanTargetPriceAlertCurrent({ ...baseCheck, bidPrice: Number.NaN }), 'A non-finite bid price must not pass the server recheck.')
assert(isGrainReminderCurrent(today, today) && isGrainReminderCurrent('2026-10-19', today), 'A report or plan reminder must pass on its date or seven days before.')
assert(!isGrainReminderCurrent('2026-10-11', today) && !isGrainReminderCurrent('2026-10-13', today) && !isGrainReminderCurrent('2026-10-20', today), 'A stale, out-of-window, or not-yet-due reminder must fail the server recheck.')

let providerCalls = 0
const staleSend = await runWithRetainedExpectedOwnerAccess(async () => isGrainReminderCurrent('2026-10-11', today), async () => { providerCalls += 1; return 'local fake provider' })
assert(!staleSend.allowed && providerCalls === 0, 'A stale alert must stop before the local fake email provider.')
const currentSend = await runWithRetainedExpectedOwnerAccess(async () => isGrainReminderCurrent(today, today), async () => { providerCalls += 1; return 'local fake provider' })
assert(currentSend.allowed && currentSend.value === 'local fake provider' && Number(providerCalls) === 1, 'A current alert must reach only the injected local fake provider in this regression.')

const target: MarketingPlanTarget = { id: '00000000-0000-4000-8000-000000000040', farm_id: '00000000-0000-4000-8000-000000000002', crop_year: 2026, commodity_id: 'corn', operating_entity_id: null, enterprise_label: null, target_month: '2026-10-01', target_pct_of_production: 10, target_price: 4.75, breakeven_relative_pct: null, deadline: null, notes: null, created_at: '2026-10-12T15:00:00.000Z', updated_at: '2026-10-12T15:00:00.000Z' }
validateTarget(target)
for (const invalid of [{ ...target, target_month: '2026-13-01' }, { ...target, deadline: '2026-02-30' }, { ...target, deadline: '2026-7-01' }]) {
  let refused = false
  try { validateTarget(invalid) } catch { refused = true }
  assert(refused, `An invalid plan date reached repository validation: ${invalid.target_month} / ${invalid.deadline}`)
}

const edgeSource = readFileSync(fileURLToPath(new URL('../../supabase/functions/deliver-grain-alert/index.ts', import.meta.url)), 'utf8')
const priceRecheck = edgeSource.indexOf('isPlanTargetPriceAlertCurrent(')
const deadlineRecheck = edgeSource.indexOf('isGrainReminderCurrent(target.deadline')
const reportRecheck = edgeSource.indexOf('isGrainReminderCurrent(report.report_date')
const delivery = readFileSync(fileURLToPath(new URL('../../supabase/functions/_shared/grainEmailDelivery.ts', import.meta.url)), 'utf8')
const providerRequest = edgeSource.indexOf("await deliverGrainEmail(")
const guard = delivery.indexOf("await runWithRetainedExpectedOwnerAccess(")
const claimCheck = delivery.indexOf("const currentForClaim = async () =>")
const fresh = delivery.indexOf("await currentGrainEmail(", claimCheck)
const prepared = delivery.indexOf("await currentForClaim()", fresh)
const rechecked = delivery.indexOf("await currentForClaim()", guard)
assert(claimCheck >= 0 && fresh > claimCheck && prepared > fresh && guard > prepared && rechecked > guard &&
  delivery.indexOf("fetch('https://api.resend.com/emails'") > rechecked, 'Check the farm and condition before saving the copy and again at the provider boundary.')
assert(priceRecheck >= 0 && deadlineRecheck > priceRecheck && reportRecheck > deadlineRecheck && providerRequest > reportRecheck, 'The deliver-grain-alert edge function must run the tested plan/report rechecks before its email provider request.')
console.log('Grain alert recheck regression passed with synthetic data and a local fake provider.')
