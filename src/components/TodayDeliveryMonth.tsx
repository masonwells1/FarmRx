import { useState } from 'react'
import { scopeOf, type GrainRepository, type MarketingPlanSettings } from '../data/grain'
import { marketingCalendar, marketingTargetDate } from '../data/grainMarketingPlan'
import { earliestDelivery, planChecks } from '../data/planTiming'
import { month as monthName, type plannedSaleBids } from '../data/weeklyMarketing'
import { farmerError } from '../lib/farmerErrors'
import { useDraftLock, useFormDrafts } from './FormDrafts'

interface Props {
  repository: GrainRepository
  quotes: ReturnType<typeof plannedSaleBids>
  onSaved: (row: MarketingPlanSettings) => void
  onReload: () => void
}

export function TodayDeliveryMonth({ repository, quotes, onSaved, onReload }: Props) {
  const { settings } = quotes.limits
  const target = quotes.remaining[0]?.target
  // Reconnecting reopens Today. Restore a choice only for this session and unchanged plan.
  const drafts = useFormDrafts()
  const key = `today-delivery:${target?.id}:${target?.updated_at}:${settings?.updated_at}`
  const [delivery, setDelivery] = useState(() => drafts?.get<{ month: string }>(key)?.month ?? '')
  const [error, setError] = useState('')
  const lock = useDraftLock(key)
  const saving = lock.current.locked
  if (!target) return null
  const pricing = target.target_month
  if (quotes.deliveryMonth) {
    return delivery && quotes.deliveryMonth === delivery.slice(0, 7)
      ? <p role="status">Saved {monthName(delivery)} delivery for the {monthName(pricing)} target.</p>
      : null
  }
  if (!quotes.canPlanSale) return null
  const harvest = settings?.harvest_month ? marketingTargetDate(target.crop_year, settings.harvest_month) : ''
  const first = earliestDelivery(pricing, harvest)
  const months = marketingCalendar(target.crop_year).filter(date => date >= first && date.slice(0, 7) >= quotes.today.slice(0, 7))
  if (!months.length) return <p>Review the delivery dates in your marketing plan.</p>

  async function save() {
    if (!target || !months.includes(delivery) || !lock.current.acquire()) return
    setError('')
    try {
      const checks = planChecks(settings)
      checks.timing_by_month = {
        ...checks.timing_by_month,
        [pricing]: { delivery_month: delivery, payment_date: checks.timing_by_month[pricing]?.payment_date ?? null },
      }
      // Check both plan settings and targets for concurrent edits without adding any targets.
      const result = await repository.saveMarketingPlan(scopeOf(target), checks, settings?.updated_at ?? null, quotes.targets, [])
      drafts?.clear(key)
      onSaved(result.settings)
    } catch (reason) {
      setError(farmerError(reason, 'save this delivery month'))
    } finally {
      lock.current.release()
    }
  }

  return <>
    <div className="today-delivery">
      <label htmlFor="today-delivery-month">Delivery month for the {monthName(pricing)} target</label>
      <select id="today-delivery-month" disabled={saving} value={delivery} onChange={event => {
        drafts?.set(key, { month: event.target.value })
        setDelivery(event.target.value)
      }}>
        <option value="">Choose month</option>
        {months.map(date => <option key={date} value={date}>{monthName(date)}</option>)}
      </select>
      <button type="button" className="primary-action" disabled={saving || !months.includes(delivery)} onClick={save}>
        {saving ? 'Saving…' : 'Save month'}
      </button>
    </div>
    {error && <>
      <p role="alert" className="form-error">{error}</p>
      <button type="button" className="secondary-action" onClick={() => { drafts?.clear(key); onReload() }}>Reload plan</button>
    </>}
  </>
}
