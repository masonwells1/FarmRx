import { isCalendarDate, sameScope, type GrainWorkspace, type MarketingPlanSettings, type PositionScope } from './grain'
import { planShare } from './cropTargets'
import { settlementSummary } from './settlementSummary'

import type { MarketingPlanSettingValues as PlanChecks } from './marketingPlanSettings'

export function planChecks(row?: MarketingPlanSettings): PlanChecks {
  return {
    harvest_month: row?.harvest_month ?? null,
    pre_harvest_limit_pct: row?.pre_harvest_limit_pct ?? null,
    storage_capacity_bushels: row?.storage_capacity_bushels ?? null,
    cash_needed_by: row?.cash_needed_by ?? null,
    cash_need_amount: row?.cash_need_amount ?? null,
    timing_by_month: row?.timing_by_month ?? {},
  }
}

export function earliestDelivery(pricingMonth: string, harvest: string) {
  return harvest > pricingMonth ? harvest : pricingMonth
}

export function timingError(checks: PlanChecks, harvest: string) {
  for (const [month, timing] of Object.entries(checks.timing_by_month)) {
    if (!timing.delivery_month || timing.delivery_month < earliestDelivery(month, harvest)) {
      return 'For ' + month.slice(0, 7) + ', choose delivery in or after both pricing and harvest.'
    }
    if (timing.payment_date && timing.payment_date < timing.delivery_month) {
      return 'For ' + month.slice(0, 7) + ', choose a payment date in or after the delivery month.'
    }
  }
  return ''
}

type Scheduled = { targetMonth: string; percent: number; price: number | null }

export function forecastTiming(checks: PlanChecks, harvest: string, months: Scheduled[], bushels: number, delivery: number) {
  const by = checks.cash_needed_by
  const timing = checks.timing_by_month
  const byHarvest = months.filter(m => timing[m.targetMonth]?.delivery_month && timing[m.targetMonth].delivery_month <= harvest)
  const deliveredPercent = byHarvest.reduce((n, row) => n + row.percent, 0)
  const due = months.filter(m => {
    const date = timing[m.targetMonth]?.payment_date
    return date && by && date <= by
  })
  // A pricing target alone is neither a delivery nor a receipt. Never add these
  // scenarios to payments received, which can already relate to the same crop.
  return {
    storage: harvest && bushels > 0 ? Math.max(0, bushels * (100 - deliveredPercent) / 100) : null,
    potential: harvest && by && bushels > 0 ? planShare(bushels, 1, 0, delivery, due)?.netProceeds ?? null : null,
  }
}

export function receivedBy(workspace: GrainWorkspace, scope: PositionScope, by: string) {
  if (!by || !workspace.capabilities?.grain_settlements) return null
  const payments = workspace.grain_settlement_payments?.filter(payment => payment.paid_on <= by)
  return settlementSummary({ ...workspace, grain_settlement_payments: payments }, scope, by).paidCents
}

export interface MarketingCashForecast {
  receivedCents: number | null
  confirmedDueCents: number | null
  overdueCents: number | null
  uncoveredCents: number | null
}

export interface SaleCashNeed {
  deadline: string
  neededCents: number
  uncoveredCents: number | null
  today: string
  earliest: string
}

export interface SaleCashImpact {
  status: 'unavailable' | 'covered' | 'past' | 'unknown' | 'invalid' | 'late' | 'on-time' | 'no-proceeds'
  remainingCents: number | null
  appliedCents: number
}

/** Show how a proposed payment changes only the existing crop's confirmed cash gap. */
export function saleCashNeed(workspace: GrainWorkspace, scope: PositionScope, today: string): SaleCashNeed | null {
  const settings = workspace.marketing_plan_settings?.find(row => sameScope(row, scope))
  const deadline = settings?.cash_needed_by
  const amount = settings?.cash_need_amount
  const neededCents = amount == null ? null : Math.round(amount * 100)
  if (!deadline || !isCalendarDate(deadline) || !isCalendarDate(today) || neededCents === null || !Number.isSafeInteger(neededCents) || neededCents <= 0) return null
  const forecast = marketingCashForecast(workspace, scope, neededCents, deadline, today)
  const harvest = settings.harvest_month ? `${scope.crop_year}-${String(settings.harvest_month).padStart(2, '0')}-01` : ''
  return { deadline, neededCents, uncoveredCents: forecast.uncoveredCents, today, earliest: harvest > today ? harvest : today }
}

// A blank quantity lets the farmer check timing before choosing how many bushels to sell.
export function saleCashImpact(need: SaleCashNeed | null, netCents: number | null, paymentDate: string, earliestPayment: string): SaleCashImpact {
  if (!need) return { status: 'unavailable', remainingCents: null, appliedCents: 0 }
  if (!isCalendarDate(need.today) || !isCalendarDate(need.deadline) ||
      !Number.isSafeInteger(need.neededCents) || need.neededCents <= 0 || (netCents !== null && !Number.isSafeInteger(netCents)) ||
      (need.uncoveredCents !== null && (!Number.isSafeInteger(need.uncoveredCents) || need.uncoveredCents < 0))) {
    return { status: 'invalid', remainingCents: need.uncoveredCents, appliedCents: 0 }
  }
  if (need.uncoveredCents === 0) return { status: 'covered', remainingCents: 0, appliedCents: 0 }
  if (need.uncoveredCents === null) return { status: 'unavailable', remainingCents: null, appliedCents: 0 }
  if (need.deadline < need.today) return { status: 'past', remainingCents: need.uncoveredCents, appliedCents: 0 }
  if (netCents !== null && netCents <= 0) return { status: 'no-proceeds', remainingCents: need.uncoveredCents, appliedCents: 0 }
  if (!paymentDate) return { status: 'unknown', remainingCents: need.uncoveredCents, appliedCents: 0 }
  if (!isCalendarDate(paymentDate) || !isCalendarDate(earliestPayment) ||
      paymentDate < need.earliest || paymentDate < earliestPayment) return { status: 'invalid', remainingCents: need.uncoveredCents, appliedCents: 0 }
  if (paymentDate > need.deadline) return { status: 'late', remainingCents: need.uncoveredCents, appliedCents: 0 }
  const appliedCents = Math.min(netCents ?? 0, need.uncoveredCents)
  const remainingCents = need.uncoveredCents - appliedCents
  return { status: 'on-time', remainingCents, appliedCents }
}

/** Use the same unpaid balances, due dates and crop scope as the settlement ledger. */
export function marketingCashForecast(workspace: GrainWorkspace, scope: PositionScope, neededCents: number | null, by: string, today: string): MarketingCashForecast {
  if (!workspace.capabilities?.grain_settlements || !isCalendarDate(by) || !isCalendarDate(today)) {
    return { receivedCents: null, confirmedDueCents: null, overdueCents: null, uncoveredCents: null }
  }
  const payments = workspace.grain_settlement_payments?.filter(payment => payment.paid_on <= today)
  const { paidCents, scheduledPayments, overdueCents } = settlementSummary({ ...workspace, grain_settlement_payments: payments }, scope, today)
  const receivedCents = by < today ? receivedBy(workspace, scope, by)! : paidCents
  const confirmedDueCents = scheduledPayments.reduce((sum, row) => row.date <= by ? sum + row.cents : sum, 0)
  return { receivedCents, confirmedDueCents, overdueCents,
    uncoveredCents: neededCents === null ? null : Math.max(0, neededCents - receivedCents - confirmedDueCents) }
}
