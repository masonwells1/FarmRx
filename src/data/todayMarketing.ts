import { cropYearBids } from './basisMath'
import { marketingBudget } from './marketingBudget'
import { scopeKey, scopeOf, sameScope, type GrainWorkspace, type PositionScope } from './grain'
import type { CashBid, ProductionEstimate } from './grain'
import type { CropBudget, ProfitabilityData } from './profitability'
import { observationFresh } from '../../supabase/functions/_shared/grainAlertRecheck'

export interface TodayMarketingChoice { scope: PositionScope; budget: CropBudget; estimate: ProductionEstimate; label: string }

export function todayMarketingChoices(grain: GrainWorkspace, data: ProfitabilityData, currentEstimateId: string): TodayMarketingChoice[] {
  const current = grain.production_estimates.find(row => row.id === currentEstimateId)
  const scopes = [...new Map(data.budgets.map(budget => [scopeKey(budget), scopeOf(budget)])).values()]
  return scopes.flatMap(scope => {
    if (scope.farm_id !== grain.fields.farm.id) return []
    const budget = marketingBudget(data, scope)
    const estimate = grain.production_estimates.find(row => sameScope(row, scope))
    if (!budget?.marketing_active || !estimate) return []
    const commodity = grain.fields.commodities.find(row => row.id === scope.commodity_id)?.name ?? scope.commodity_id
    const entity = scope.enterprise_label ?? (scope.operating_entity_id ? grain.fields.entities.find(row => row.id === scope.operating_entity_id)?.name : null)
    return [{ scope, budget, estimate, label: `${commodity} ${scope.crop_year}${entity ? ` · ${entity}` : ''}` }]
  }).sort((a, b) => {
    const aCurrentCrop = current && a.scope.commodity_id === current.commodity_id && a.scope.operating_entity_id === current.operating_entity_id && a.scope.enterprise_label === current.enterprise_label
    const bCurrentCrop = current && b.scope.commodity_id === current.commodity_id && b.scope.operating_entity_id === current.operating_entity_id && b.scope.enterprise_label === current.enterprise_label
    return Number(b.estimate.id === currentEstimateId) - Number(a.estimate.id === currentEstimateId)
      || Number(bCurrentCrop) - Number(aCurrentCrop) || b.scope.crop_year - a.scope.crop_year || a.label.localeCompare(b.label)
  })
}

export function todayCashBid(grain: GrainWorkspace, scope: PositionScope, today: string): CashBid | null {
  return cropYearBids(grain, scope).find(bid => bid.bid_date <= today && bid.cash_price !== null) ?? null
}

// A single delivery date means one day, matching cashBidEligibleForCropYear.
export function normalizeBidDelivery(bid: CashBid): CashBid {
  if (bid.delivery_start && !bid.delivery_end) return { ...bid, delivery_end: bid.delivery_start }
  if (bid.delivery_end && !bid.delivery_start) return { ...bid, delivery_start: bid.delivery_end }
  return bid
}

export function manualCashBidsForDelivery(grain: GrainWorkspace, scope: PositionScope, today: string, now: Date,
  deliveryMonth?: string): Array<{ bid: CashBid; fresh: boolean; deliveryMonth: string; matchesDelivery: boolean }> {
  return cropYearBids(grain, scope).filter(bid => bid.bid_date <= today && bid.cash_price !== null).map(quote => {
    const bid = normalizeBidDelivery(quote)
    const start = bid.delivery_start ?? bid.bid_date
    const end = bid.delivery_end ?? start
    const matchesDelivery = !deliveryMonth || start.slice(0, 7) <= deliveryMonth && deliveryMonth <= end.slice(0, 7)
    return { bid, fresh: observationFresh(bid.bid_date, now) && (bid.delivery_end ?? bid.delivery_start ?? today) >= today,
      deliveryMonth: deliveryMonth && matchesDelivery ? deliveryMonth : start.slice(0, 7), matchesDelivery }
  })
}
