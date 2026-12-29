import { activeProductionForScope, sameScope, type GrainWorkspace, type PositionScope } from './grain'
import { calculateGrainPosition } from './grainPosition'
import { cropResult, elevatorPrice, productionCost, targetBid, type PricedCrop } from './cropTargets'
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
  feesCents: number
  deductionsCents: number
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
  const priced: PricedCrop = {
    acres,
    committed: position.finalBushels + position.partiallyPricedBushels,
    priced: position.finalBushels,
    revenue: position.finalRevenue,
    deductionsCents,
  }
  const deliveryCostPerBushel = budget.delivery_cost_per_bushel ?? 0
  const profitGoalPerAcre = budget.profit_goal_per_acre ?? 0
  const bidAt = (goal: number) => cropResult(cost, { bushels: productionBushels }, 0, deliveryCostPerBushel, goal,
    acres, 'ac', priced)?.goalBid ?? null
  const shortfallBushels = Math.max(0, priced.committed - productionBushels)
  const targetMarketBid = elevatorPrice(budget.expected_price_per_bushel, deliveryCostPerBushel)
  const projectedProfitPerAcre = shortfallBushels ? null : cropResult(cost, { bushels: productionBushels }, targetMarketBid,
    deliveryCostPerBushel, profitGoalPerAcre, acres, 'ac', priced)?.value ?? null
  const projectedProfitTotal = shortfallBushels ? null : cropResult(cost, { bushels: productionBushels }, targetMarketBid,
    deliveryCostPerBushel, profitGoalPerAcre, acres, 'total', priced)?.value ?? null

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
    feesCents,
    deductionsCents,
    expectedBudgetPrice: budget.expected_price_per_bushel,
    deliveryCostPerBushel,
    profitGoalPerAcre,
    budgetGoalBid: targetBid(cost, budget.expected_yield_per_acre, profitGoalPerAcre, deliveryCostPerBushel),
    breakevenBid: bidAt(0),
    goalBid: shortfallBushels ? null : bidAt(profitGoalPerAcre),
    projectedProfitPerAcre,
    projectedProfitTotal,
    shortfallBushels,
  }
}
