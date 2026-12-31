import { formatFarmDate } from '../lib/farmDate'
import { grainBidFormat, sameScope, type GrainWorkspace, type PositionScope } from './grain'
import type { CurrentMarketingPosition } from './currentMarketingPosition'
import { forecastTiming, marketingCashForecast, planChecks } from './planTiming'

export interface WeeklyTimingItem { kind: 'cash' | 'storage'; title: string; detail: string }

export function weeklyPlanTiming(workspace: GrainWorkspace, scope: PositionScope, position: CurrentMarketingPosition, today: string): WeeklyTimingItem[] {
  const settings = workspace.marketing_plan_settings?.find(row => sameScope(row, scope))
  if (!settings) return []
  const items: WeeklyTimingItem[] = []
  const weekEnd = new Date(Date.parse(today + 'T00:00:00Z') + 6 * 86_400_000).toISOString().slice(0, 10)

  if (settings.cash_needed_by && settings.cash_needed_by <= weekEnd) {
    const neededCents = settings.cash_need_amount === null ? null : Math.round(settings.cash_need_amount * 100)
    const cash = marketingCashForecast(workspace, scope, neededCents, settings.cash_needed_by, today)
    const remainingCents = cash.uncoveredCents
    if (neededCents === null || remainingCents === null || remainingCents > 0) {
      const date = formatFarmDate(settings.cash_needed_by)
      const due = settings.cash_needed_by < today ? `was due ${date}` : `is due ${date}`
      items.push({ kind: 'cash', title: 'Check the cash target', detail: neededCents === null
        ? cash.receivedCents === null ? `Your cash deadline ${due}. Payment records are unavailable.` : `${grainBidFormat.format(cash.receivedCents / 100)} received so far. Your cash deadline ${due}; add a goal amount to see what's left.`
        : remainingCents === null
        ? `Your ${grainBidFormat.format(neededCents / 100)} target ${due}. Payment records are unavailable, so confirm what has been paid.`
        : `${grainBidFormat.format(remainingCents / 100)} still needed for your ${grainBidFormat.format(neededCents / 100)} target, due ${date}. Recorded cash and confirmed settlement balances due by then are counted; planned target sales are estimates.` })
    }
  }

  if (settings.harvest_month !== null && settings.storage_capacity_bushels !== null && position.productionBushels > 0) {
    const harvest = `${scope.crop_year}-${String(settings.harvest_month).padStart(2, '0')}-01`
    if (weekEnd >= harvest && today.slice(0, 7) <= harvest.slice(0, 7)) {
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
