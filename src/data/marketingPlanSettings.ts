import type { MarketingPlanSettings } from './grain'

export type MarketingPlanSettingValues = Pick<MarketingPlanSettings, 'harvest_month' | 'pre_harvest_limit_pct' | 'storage_capacity_bushels' | 'cash_needed_by' | 'cash_need_amount' | 'timing_by_month'>

function date(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function month(value: unknown) {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])-01$/.test(value)
}

function boundedMoney(value: unknown, maximum: number) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maximum && value === Number(value.toFixed(2))
}

export function validateMarketingPlanSettings(value: MarketingPlanSettingValues, cropYear: number): string[] {
  const errors: string[] = []
  if (value.harvest_month !== null && (!Number.isInteger(value.harvest_month) || value.harvest_month < 1 || value.harvest_month > 12)) errors.push('harvest month')
  if (value.pre_harvest_limit_pct !== null && (value.harvest_month === null || !boundedMoney(value.pre_harvest_limit_pct, 100))) errors.push('pre-harvest limit')
  if (value.storage_capacity_bushels !== null && !boundedMoney(value.storage_capacity_bushels, 999_999_999_999.99)) errors.push('storage capacity')
  if (value.cash_needed_by !== null && !date(value.cash_needed_by) || value.cash_need_amount !== null && (value.cash_needed_by === null || !boundedMoney(value.cash_need_amount, 999_999_999_999.99))) errors.push('cash need')
  if (!value.timing_by_month || typeof value.timing_by_month !== 'object' || Array.isArray(value.timing_by_month)) return [...errors, 'delivery and payment timing']

  for (const [pricing, timing] of Object.entries(value.timing_by_month)) {
    if (!month(pricing) || Number(pricing.slice(0, 4)) < cropYear - 1 || Number(pricing.slice(0, 4)) > cropYear + 1 || !timing || typeof timing !== 'object' || Array.isArray(timing) || Object.keys(timing).sort().join('|') !== 'delivery_month|payment_date' || !month(timing.delivery_month) || timing.payment_date !== null && !date(timing.payment_date)) {
      errors.push('delivery and payment timing')
      continue
    }
    const harvest = value.harvest_month === null ? '' : `${cropYear}-${String(value.harvest_month).padStart(2, '0')}-01`
    if (timing.delivery_month < pricing || harvest && timing.delivery_month < harvest || timing.payment_date !== null && timing.payment_date < timing.delivery_month) errors.push('delivery and payment timing')
  }
  return [...new Set(errors)]
}
