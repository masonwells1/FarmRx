import { activeProductionForScope, sameScope, type GrainWorkspace, type PositionScope } from './grain'
import { calculateGrainPosition, contractPricing, type SettledQuantities } from './grainPosition'
import { cropResult, elevatorPrice, grainValueCents, productionCost, targetBid, type PricedCrop } from './cropTargets'
import { farmCalendarDate } from './farmDates'
import { settlementSummary } from './settlementSummary'
import { isIncompleteBudget } from './budgetInputCosts'
import type { BudgetCostLine, CropBudget } from './profitability'

export interface CurrentMarketingPosition {
  productionBushels: number
  acres: number
  actual: boolean
  estimatedYieldPerAcre: number
  budgetYieldPerAcre: number
  pricedBushels: number
  committedBushels: number
  unpricedBushels: number
  directSaleBushels: number
  contractBushels: number
  pricedRevenue: number
  deliveryCostAdjustmentCents: number
  feesCents: number
  deductionsCents: number
  costPerAcre: number
  budgetBid: number
  expectedBudgetPrice: number
  deliveryCostPerBushel: number
  profitGoalPerAcre: number
  budgetGoalBid: number | null
  breakevenBid: number | null
  goalBid: number | null
  projectedProfitPerAcre: number | null
  projectedProfitTotal: number | null
  shortfallBushels: number
}

export function contractDeliveryCostAdjustmentCents(contracts: GrainWorkspace['grain_contracts'], budgetCost: number, settlements?: SettledQuantities) {
  return contracts.reduce((sum, row) => {
    if (row.delivery_cost_per_bushel == null) return sum
    return sum + grainValueCents(contractPricing(row, settlements).priced, elevatorPrice(budgetCost, -row.delivery_cost_per_bushel))
  }, 0)
}

export function calculateCurrentMarketingPosition(input: {
  workspace: GrainWorkspace
  scope: PositionScope
  budget: CropBudget | null
  costLines: BudgetCostLine[]
  currentBasis?: number
}): CurrentMarketingPosition | null {
  const { workspace, scope, budget } = input
  const estimate = workspace.production_estimates.find(row => sameScope(row, scope))
  if (!budget || isIncompleteBudget(budget) || !estimate || !estimate.planted_acres || !Number.isFinite(estimate.planted_acres) || estimate.planted_acres <= 0
    || !Number.isFinite(budget.expected_yield_per_acre) || budget.expected_yield_per_acre <= 0
    || !Number.isFinite(budget.expected_price_per_bushel) || budget.expected_price_per_bushel < 0
    || !Number.isFinite(budget.profit_goal_per_acre ?? 0) || (budget.profit_goal_per_acre ?? 0) < 0
    || !Number.isFinite(budget.delivery_cost_per_bushel ?? 0) || (budget.delivery_cost_per_bushel ?? 0) < 0
    || budget.farm_id !== scope.farm_id || !sameScope(budget, scope)) return null
  const acres = estimate.planted_acres
  const productionBushels = activeProductionForScope(workspace, scope)
  const costLines = input.costLines.filter(line => line.budget_id === budget.id)
  const cost = productionCost(costLines)
  if (!Number.isFinite(productionBushels) || productionBushels <= 0 || !Number.isFinite(cost) || cost <= 0) return null

  const contracts = workspace.grain_contracts.filter(row => sameScope(row, scope))
  if (contracts.some(row => (row.landlord_share_pct ?? 0) > 0)) return null
  const sales = settlementSummary(workspace, scope, farmCalendarDate(new Date(), workspace.fields.farm.time_zone))
  const position = calculateGrainPosition(productionBushels, contracts, input.currentBasis ?? 0, null, sales.direct, sales.settledContracts)
  const feesCents = contracts.reduce((sum, row) => sum + (row.fee_cents ?? 0), 0)
  const deductionsCents = sales.checkoffCents + sales.discountsCents + feesCents
  const deliveryCostAdjustmentCents = contractDeliveryCostAdjustmentCents(contracts, budget.delivery_cost_per_bushel ?? 0, sales.settledContracts)
  // cropResult applies the trial bid to production minus final bushels, including open contract legs.
  // Committed quantity only checks for a short crop. Treating it as priced would omit that revenue.
  const priced: PricedCrop = {
    acres,
    committed: position.finalBushels + position.partiallyPricedBushels,
    priced: position.finalBushels,
    revenue: position.finalRevenue,
    deductionsCents,
    deliveryCostAdjustmentCents,
  }
  const deliveryCostPerBushel = budget.delivery_cost_per_bushel ?? 0
  const profitGoalPerAcre = budget.profit_goal_per_acre ?? 0
  const bidAt = (goal: number) => cropResult(cost, { bushels: productionBushels }, 0, deliveryCostPerBushel, goal,
    acres, 'ac', priced)?.goalBid ?? null
  const shortfallBushels = Math.max(0, priced.committed - productionBushels)
  const targetMarketBid = elevatorPrice(budget.expected_price_per_bushel, deliveryCostPerBushel)
  const projected = profitAtBid({ costPerAcre: cost, productionBushels, deliveryCostPerBushel, profitGoalPerAcre, acres,
    pricedBushels: priced.priced, committedBushels: priced.committed, pricedRevenue: priced.revenue, deductionsCents,
    deliveryCostAdjustmentCents }, targetMarketBid)

  return {
    productionBushels,
    acres,
    actual: estimate.drives_math === 'actual' && estimate.actual_bushels !== null,
    estimatedYieldPerAcre: productionBushels / acres,
    budgetYieldPerAcre: budget.expected_yield_per_acre,
    pricedBushels: position.finalBushels,
    committedBushels: priced.committed,
    unpricedBushels: Math.max(0, productionBushels - position.finalBushels),
    directSaleBushels: position.directBushels,
    contractBushels: contracts.reduce((sum, row) => sum + row.bushels, 0),
    pricedRevenue: position.finalRevenue,
    deliveryCostAdjustmentCents,
    feesCents,
    deductionsCents,
    costPerAcre: cost,
    budgetBid: targetMarketBid,
    expectedBudgetPrice: budget.expected_price_per_bushel,
    deliveryCostPerBushel,
    profitGoalPerAcre,
    budgetGoalBid: targetBid(cost, budget.expected_yield_per_acre, profitGoalPerAcre, deliveryCostPerBushel),
    breakevenBid: bidAt(0),
    goalBid: shortfallBushels ? null : bidAt(profitGoalPerAcre),
    projectedProfitPerAcre: projected?.perAcre ?? null,
    projectedProfitTotal: projected?.total ?? null,
    shortfallBushels,
  }
}

export function profitAtBid(position: Pick<CurrentMarketingPosition, 'costPerAcre' | 'productionBushels' | 'deliveryCostPerBushel' |
  'profitGoalPerAcre' | 'acres' | 'pricedBushels' | 'committedBushels' | 'pricedRevenue' | 'deductionsCents' | 'deliveryCostAdjustmentCents'>, bid: number, deliveryCost = position.deliveryCostPerBushel) {
  if (!Number.isFinite(bid) || bid < 0 || !Number.isFinite(deliveryCost) || deliveryCost < 0) return null
  const sales = { acres: position.acres, priced: position.pricedBushels, committed: position.committedBushels,
    revenue: position.pricedRevenue, deductionsCents: position.deductionsCents,
    deliveryCostAdjustmentCents: position.deliveryCostAdjustmentCents }
  const result = (display: 'ac' | 'total') => cropResult(position.costPerAcre, { bushels: position.productionBushels },
      // Only unpriced grain goes to the proposed buyer. Preserve budget hauling on prior sales.
    bid + position.deliveryCostPerBushel - deliveryCost, position.deliveryCostPerBushel, position.profitGoalPerAcre, position.acres, display, sales)
  const perAcre = result('ac')
  const total = result('total')
  return perAcre && total ? { perAcre: perAcre.value, total: total.value } : null
}
