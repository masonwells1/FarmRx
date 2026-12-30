import { grainBidFormat, sameScope, type GrainWorkspace, type PositionScope } from './grain'
import type { CurrentMarketingPosition } from './currentMarketingPosition'
import { forecastTiming, planChecks, receivedBy } from './planTiming'

export interface WeeklyTimingItem { kind: 'cash' | 'storage'; title: string; detail: string }

export function weeklyPlanTiming(workspace: GrainWorkspace, scope: PositionScope, position: CurrentMarketingPosition, today: string): WeeklyTimingItem[] {
  const settings = workspace.marketing_plan_settings?.find(row => sameScope(row, scope))
  if (!settings) return []
  const items: WeeklyTimingItem[] = []
  const weekEnd = new Date(Date.parse(today + 'T00:00:00Z') + 6 * 86_400_000).toISOString().slice(0, 10)

  if (settings.cash_needed_by && settings.cash_needed_by <= weekEnd && settings.cash_need_amount !== null) {
    const paid = receivedBy(workspace, scope, settings.cash_needed_by)
    const neededCents = Math.round(settings.cash_need_amount * 100)
    const remainingCents = paid === null ? null : Math.max(0, neededCents - paid)
    if (remainingCents === null || remainingCents > 0) {
      const date = new Date(settings.cash_needed_by + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
      const due = settings.cash_needed_by < today ? `was due ${date}` : `is due ${date}`
      items.push({ kind: 'cash', title: 'Check the cash target', detail: remainingCents === null
        ? `Your ${grainBidFormat.format(settings.cash_need_amount)} target ${due}. Payment records are unavailable, so confirm what has been paid.`
        : `${grainBidFormat.format(remainingCents / 100)} remains on your ${grainBidFormat.format(settings.cash_need_amount)} target, which ${due}.` })
    }
  }

  if (settings.harvest_month !== null && settings.storage_capacity_bushels !== null && position.productionBushels > 0) {
    const harvest = `${scope.crop_year}-${String(settings.harvest_month).padStart(2, '0')}-01`
    const start = new Date(Date.parse(harvest + 'T00:00:00Z') - 7 * 86_400_000).toISOString().slice(0, 10)
    const end = new Date(Date.UTC(scope.crop_year, settings.harvest_month, 0)).toISOString().slice(0, 10)
    if (today >= start && today <= end) {
      const targets = workspace.marketing_plan_targets.filter(row => sameScope(row, scope)).map(row => ({
        targetMonth: row.target_month, percent: row.target_pct_of_production, price: row.target_price,
      }))
      const projected = forecastTiming(planChecks(settings), harvest, targets, position.productionBushels, position.deliveryCostPerBushel).storage
      if (projected !== null && projected > settings.storage_capacity_bushels) {
        items.push({ kind: 'storage', title: 'Review harvest storage', detail: `Your plan projects about ${(projected - settings.storage_capacity_bushels).toLocaleString('en-US')} bushels above the ${settings.storage_capacity_bushels.toLocaleString('en-US')}-bushel capacity around harvest. Review planned deliveries.` })
      }
    }
  }
  return items
}
