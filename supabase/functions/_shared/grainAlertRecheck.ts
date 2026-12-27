const DAY_MS = 86_400_000
const PLAN_BID_MAX_AGE_MS = 36 * 60 * 60 * 1000

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function addDays(value: string, count: number): string {
  return new Date(Date.parse(`${value}T00:00:00.000Z`) + count * DAY_MS).toISOString().slice(0, 10)
}

/** Mirrors the plan-target client alert window: a reminder appears only on its date or seven days before. */
export function isGrainReminderCurrent(reminderDate: string | null | undefined, today: string): boolean {
  return !!reminderDate && validDate(today) && validDate(reminderDate)
    && (reminderDate === today || reminderDate === addDays(today, 7))
}

/** Server recheck for the plan-target alert. The browser only emits these for a fresh, weekday bid. */
export function isPlanTargetPriceAlertCurrent(input: {
  targetPrice: number | null
  targetCommodityId: string
  bidPrice: number | null
  bidCommodityId: string
  bidDate: string
  deliveryEligible: boolean
  today: string
  now: Date
}): boolean {
  const { targetPrice, targetCommodityId, bidPrice, bidCommodityId, bidDate, deliveryEligible, today, now } = input
  if (targetPrice === null || !Number.isFinite(targetPrice) || targetPrice < 0
    || bidPrice === null || !Number.isFinite(bidPrice) || bidPrice < targetPrice
    || targetCommodityId !== bidCommodityId || !deliveryEligible
    || !validDate(today) || bidDate > today) return false
  return observationFresh(bidDate, now)
}

// Both the grower's screen and the email recheck measure from the end of the bid day in UTC.
export function observationFresh(bidDate: string, now: Date): boolean {
  if (!validDate(bidDate)) return false
  const weekday = new Date(`${bidDate}T00:00:00.000Z`).getUTCDay()
  if (weekday === 0 || weekday === 6) return false

  const bidDayEnds = Date.parse(`${bidDate}T23:59:59.000Z`)
  return now.getTime() - bidDayEnds <= PLAN_BID_MAX_AGE_MS
}
