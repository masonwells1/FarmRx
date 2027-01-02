import { useState } from 'react'
import { isCalendarDate, type CashBid, type GrainWorkspace, type ProductionEstimate } from '../data/grain'
import { cashGoalSale, grainValueCents } from '../data/cropTargets'
import { saleCashImpact, saleCashNeed, type SaleCashNeed } from '../data/planTiming'
import type { plannedSaleBids } from '../data/weeklyMarketing'
import { formatFarmDate } from '../lib/farmDate'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const dollars = (cents: number) => money.format(cents / 100)
const bu = (amount: number) => amount.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' bu'

export type PaymentTrial = {
  need: SaleCashNeed
  available: number
  date: string
  earliest: string
  fromPlan?: boolean
  change?: (date: string) => void
}

/** Keep estimates with this bid and target, separate from saved plan dates and recorded payments. */
export function useSalePayments(workspace: GrainWorkspace | null | undefined, estimate: ProductionEstimate | undefined,
  quotes: ReturnType<typeof plannedSaleBids> | null) {
  const [dates, setDates] = useState<Record<string, string>>({})
  const need = workspace && estimate && quotes && saleCashNeed(workspace, estimate, quotes.today)
  return (bid?: CashBid | null, month?: string): PaymentTrial | null => {
    if (!need || !quotes || !estimate) return null
    const target = quotes.remaining[0]?.target
    const settings = quotes.limits.settings
    const planned = quotes.canPlanSale && target && month && month === quotes.deliveryMonth
      ? settings?.timing_by_month[target.target_month]?.payment_date : null
    const key = [estimate.farm_id, estimate.id, target?.id, settings?.updated_at, bid?.id, month].join('/')
    const earliest = [need.earliest, month ? month + '-01' : '', bid?.delivery_start ?? ''].sort().at(-1)!
    return { need, earliest, available: quotes.remainingLimit, date: dates[key] ?? planned ?? '', fromPlan: !!planned && dates[key] === undefined,
      change: date => setDates(previous => ({ ...previous, [key]: isCalendarDate(date) ? date : '' })) }
  }
}

export function SalePayment({ trial, netPerBushel, feeCents = 0, elevator, bushels, onTry }: {
  trial: PaymentTrial | null; netPerBushel: number; feeCents?: number; elevator?: string
  bushels: number | null; onTry?: (amount: number) => void
}) {
  if (!trial) return null
  const { need, date, earliest, change, available } = trial
  const netCents = bushels === null ? null : grainValueCents(bushels, netPerBushel) - feeCents
  const { status, remainingCents } = saleCashImpact(need, netCents, date, earliest)
  const goal = status === 'on-time' ? cashGoalSale(need.uncoveredCents, netPerBushel, available, feeCents) : null
  // A fractional sale can already cover the goal before rounding up to the next whole bushel.
  const showGoal = goal && (remainingCents !== 0 || (bushels !== null && bushels > goal.bushels))
  const estimate = status !== 'unavailable' && status !== 'past' && status !== 'covered' && status !== 'no-proceeds'
  const outcome = status === 'unavailable' ? 'Payment records unavailable. Check what has been paid.'
    : status === 'past' ? 'Deadline passed. A new sale cannot cover it in time.'
    : status === 'covered' ? 'Already covered by payments and confirmed settlements.'
    : status === 'no-proceeds' ? 'No positive net proceeds from this sale.'
    : earliest > need.deadline ? 'Earliest payment is after the deadline.'
    : status === 'invalid' ? 'Check the payment date. Earliest payment is ' + formatFarmDate(earliest) + '.'
    : status === 'unknown' ? 'Check the payment date with the elevator.'
    : status === 'late' ? 'After the deadline.'
    : !bushels ? '' : remainingCents === 0 ? 'Would cover the remaining cash need.' : 'If paid then,'
  return <section className="sale-payment" aria-label="Cash deadline">
    <div>Cash needed by {formatFarmDate(need.deadline)} · {dollars(need.neededCents)}</div>
    {need.uncoveredCents !== null && need.uncoveredCents > 0 && need.uncoveredCents < need.neededCents &&
      <div>{dollars(need.neededCents - need.uncoveredCents)} received or confirmed due by then.</div>}
    {estimate && <>
      {netCents !== null && <div>{elevator && bushels ? bu(bushels) + ' · ' : ''}{dollars(netCents)} net · Estimate only</div>}
      {change ? <label>Expected payment date{trial.fromPlan && ' (plan)'}
        <input type="date" aria-label={elevator ? elevator + ' expected payment date' : 'Expected payment date'}
          min={earliest} max="9999-12-31" value={date} aria-invalid={status === 'invalid'} onChange={e => change(e.target.value)} />
      </label> : date && <div>Expected payment {formatFarmDate(date)}</div>}
    </>}
    <div aria-live="polite" aria-atomic="true">{outcome}{outcome && remainingCents !== null && remainingCents > 0 && <>
      {' '}<strong>{dollars(remainingCents)} still needed</strong>
    </>}
      {showGoal && (goal.shortCents > 0
        ? <div>With all {bu(goal.bushels)} available, you’d still be <strong>{dollars(goal.shortCents)} short</strong>.</div>
        : <div><strong>{bu(goal.bushels)} total</strong> for the cash goal{bushels && bushels < goal.bushels ? ' (' + bu(goal.bushels - bushels) + ' more)' : ''}.</div>)}
    </div>
    {onTry && showGoal && goal.shortCents === 0 &&
      <button type="button" className="secondary-action" onClick={() => onTry(goal.bushels)}>Try {bu(goal.bushels)}</button>}
  </section>
}
