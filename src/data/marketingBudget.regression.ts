import { marketingBreakeven, marketingBudget } from './marketingBudget'
import type { CropBudget, ProfitabilityData } from './profitability'
import type { PositionScope } from './grain'

function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message) }
const scope: PositionScope = { farm_id: '00000000-0000-4000-8000-000000000001', crop_year: 2027, commodity_id: 'corn', operating_entity_id: null, enterprise_label: null }
function budget(id: string, active = false, goal = 0, delivery = 0): CropBudget {
  return { ...scope, id, name: id, expected_yield_per_acre: 200, expected_price_per_bushel: 4.5, rp_coverage_pct: null, rp_aph_yield: null, rp_projected_price: null, rp_premium_per_acre: null, copied_from_budget_id: null, marketing_active: active, profit_goal_per_acre: goal, delivery_cost_per_bushel: delivery, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }
}
const lines = [{ id: 'cost', budget_id: 'base', category: 'land' as const, name: 'All costs', amount_per_acre: 900, created_at: '', updated_at: '' }]
const data: ProfitabilityData = { budgets: [budget('base')], cost_lines: lines, matrix_steps: [], allocations: [] }
assert(marketingBudget(data, scope)?.id === 'base', 'A single unmarked legacy budget remains usable.')
assert(marketingBreakeven(data, scope) === 4.5, 'Default breakeven must use the selected budget full cost.')
assert(marketingBudget({ ...data, cost_lines: [{ ...lines[0]!, name: 'All crop costs' }] }, scope)?.id === 'base', 'A legacy single all-crop-costs line remains usable.')
const partial: ProfitabilityData = { ...data, cost_lines: [{ ...lines[0]!, name: 'Seed', category: 'seed', amount_per_acre: 150 }] }
assert(marketingBudget(partial, scope) === null, 'A seed-only budget must not be selected automatically for Grain planning before the farmer reviews it.')
assert(marketingBreakeven(partial, scope) === null, 'Grain must not display a seed-only breakeven before an explicit selection.')
assert(marketingBudget({ ...data, cost_lines: [{ ...lines[0]!, name: 'Published non-land costs — replace before itemizing', category: 'custom' }] }, scope) === null, 'A bundled university estimate must not be promoted automatically as a reviewed budget.')
assert(marketingBreakeven(data, scope, { bushels: 180_000, acres: 1_000 }) === 5, 'An actual 10% crop shortfall must keep the same total crop costs and divide by actual production.')
assert(marketingBudget({ ...data, budgets: [{ ...budget('base'), name: 'SETUP INCOMPLETE — Corn' }] }, scope)?.id === 'base', 'A farmer-entered name cannot block a budget.')
assert(marketingBudget({ ...data, budgets: [{ ...budget('base'), notes: 'farmrx:setup:U of I 2027' }] }, scope) === null, 'An interrupted university setup is never a usable marketing budget.')
assert(marketingBreakeven({ ...data, budgets: [budget('base', true, 50, .15)] }, scope) === 4.65, 'The selected marketing breakeven must include extra delivery cost.')
assert(marketingBreakeven(data, scope, { bushels: 0, acres: 1_000 }) === null && marketingBreakeven(data, scope, { bushels: 180_000, acres: null }) === null, 'Missing actual production or acres must not create a misleading breakeven.')
const twoBudgets: ProfitabilityData = { ...data, budgets: [budget('first'), budget('second')] }
assert(marketingBudget(twoBudgets, scope) === null && marketingBreakeven(twoBudgets, scope) === null, 'Two unmarked budgets require an explicit active selection.')
const active: ProfitabilityData = { ...twoBudgets, budgets: [budget('first', true), budget('second')], cost_lines: [{ ...lines[0]!, budget_id: 'first' }] }
assert(marketingBudget(active, scope)?.id === 'first' && marketingBreakeven(active, scope) === 4.5, 'The explicitly selected budget overrides a duplicate scope.')
assert(marketingBudget({ ...active, budgets: [budget('first', true), budget('second', true)] }, scope) === null, 'Malformed duplicate active selections fail closed.')
assert(marketingBreakeven({ ...data, cost_lines: [] }, scope) === null, 'A budget with no cost lines cannot claim a zero-dollar breakeven.')
console.log('Marketing budget regressions passed.')
