import { hasBundledNonLandCosts, isIncompleteBudget } from './budgetInputCosts'
import { COACH_CATEGORIES } from './planningTools'
import type { PositionScope } from './grain'
import type { BudgetCostLine, CropBudget, ProfitabilityData } from './profitability'

export function marketingSettings(budget?: CropBudget) {
  return {
    marketing_active: budget?.marketing_active ?? false,
    profit_goal_per_acre: budget?.profit_goal_per_acre ?? 0,
    delivery_cost_per_bushel: budget?.delivery_cost_per_bushel ?? 0,
  }
}

export const inactiveMarketingSettings = marketingSettings()

export function missingMarketingCosts(lines: BudgetCostLine[]) {
  const required = hasBundledNonLandCosts(lines) ? ['land'] : ['land', 'seed', 'fertilizer', 'chemical', ...COACH_CATEGORIES]
  return required.filter(category => !lines.some(line => line.category === category))
}

export function marketingBudget(data: ProfitabilityData, scope: PositionScope): CropBudget | null {
  const budgets = data.budgets.filter((budget) => budget.farm_id === scope.farm_id && budget.crop_year === scope.crop_year && budget.commodity_id === scope.commodity_id && budget.operating_entity_id === scope.operating_entity_id && budget.enterprise_label === scope.enterprise_label)
  const active = budgets.filter((budget) => budget.marketing_active === true)
  const sole = active.length === 0 && budgets.length === 1 ? budgets[0] : null
  const lines = sole ? data.cost_lines.filter(line => line.budget_id === sole.id) : []
  const allIn = lines.length === 1 && /^(?:all(?:-in)?(?: crop(?: and land)?| production)?|total(?: crop| farm| production)?) costs?$/i.test(lines[0]!.name.trim())
  const selected = active.length === 1 ? active[0] : sole && lines.length > 0 && !hasBundledNonLandCosts(lines) && (missingMarketingCosts(lines).length === 0 || allIn) ? sole : null
  return selected && !isIncompleteBudget(selected) ? selected : null
}

export function marketingBreakeven(data: ProfitabilityData, scope: PositionScope, production?: { bushels: number; acres: number | null }): number | null {
  const budget = marketingBudget(data, scope)
  if (!budget) return null
  const lines = data.cost_lines.filter((line) => line.budget_id === budget.id)
  if (lines.length === 0) return null
  const scaled = (value: number, factor: number): bigint | null => {
    if (!Number.isFinite(value) || value < 0) return null
    const result = Math.round(value * factor)
    return Number.isSafeInteger(result) ? BigInt(result) : null
  }
  let costPerAcre = 0n
  for (const line of lines) {
    const cost = scaled(line.amount_per_acre, 10_000)
    if (cost === null) return null
    costPerAcre += cost
  }
  if (costPerAcre === 0n) return null
  const delivery = scaled(budget.delivery_cost_per_bushel ?? 0, 10_000)
  if (delivery === null) return null
  const asDollars = (amount: bigint) => {
    const value = Number(amount)
    return Number.isSafeInteger(value) ? value / 10_000 : null
  }
  if (production === undefined) {
    const yieldScaled = scaled(budget.expected_yield_per_acre, 10_000)
    if (yieldScaled === null || yieldScaled === 0n) return null
    const cents = (costPerAcre * 10_000n + yieldScaled / 2n) / yieldScaled + delivery
    return asDollars(cents)
  }
  const bushels = scaled(production.bushels, 100)
  const acres = production.acres === null ? null : scaled(production.acres, 100)
  if (bushels === null || bushels === 0n || acres === null || acres === 0n) return null
  const cents = (costPerAcre * acres + bushels / 2n) / bushels + delivery
  return asDollars(cents)
}
