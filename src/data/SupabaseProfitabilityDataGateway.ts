import { supabase } from '../lib/supabaseClient'
import type { BudgetCostLineWrite, CopyBudgetInput, ProfitabilityDataGateway, ProfitabilityRowBundle, ReplaceMatrixStepsInput } from './ProfitabilityDataGateway'
import type { BudgetFieldAllocation, CropBudget, EquipmentCostSnapshotRequest, InsuranceBudgetPatch } from './profitability'
import { DELETE_PERMISSION_MESSAGE, SAVE_DURABILITY_UPDATE_MESSAGE } from './saveDurability'
import { optimisticSave } from './optimisticSave'
import { bindFarmOperationRequest, type FarmOperationContext } from './farmOperationContext'
import { BADGE_PROVENANCE_NOT_KEPT, rememberLegacyDefault } from './universityDefaultProvenance'
import { supabaseConfig } from '../lib/supabaseConfig'

function rows(data: unknown, error: { message: string } | null): unknown[] { if (error) throw error; if (!Array.isArray(data)) throw new Error('Farm Rx could not load the complete profitability workspace.'); return data }
function row(data: unknown, error: { message: string } | null): unknown { if (error) throw error; if (!data || typeof data !== 'object') throw new Error('Farm Rx could not confirm the profitability save. Please try again.'); return data }
function budgetColumns(value: CropBudget & { farm_id: string }) { const { id, farm_id, crop_year, commodity_id, operating_entity_id, enterprise_label, name, expected_yield_per_acre, expected_price_per_bushel, rp_coverage_pct, rp_aph_yield, rp_projected_price, rp_premium_per_acre, copied_from_budget_id } = value; return { id, farm_id, crop_year, commodity_id, operating_entity_id, enterprise_label, name, expected_yield_per_acre, expected_price_per_bushel, rp_coverage_pct, rp_aph_yield, rp_projected_price, rp_premium_per_acre, copied_from_budget_id, notes: value.notes ?? null } }
export { BADGE_PROVENANCE_NOT_KEPT }
/** PGRST204 means the badge column is not on the live database yet (slice-3 migration pending): keep the seeded amount in this browser
 * first (`retain`, keyed by project, account, and farm, so the badge is written into the column once it exists), then save the line
 * without the column. If the browser refuses to keep it, nothing is written and the save fails closed with `BADGE_PROVENANCE_NOT_KEPT`. */
export async function saveCostLineWithBadgeFallback<T>(attempt: (columns: Record<string, unknown>) => Promise<T>, columns: Record<string, unknown>, universityDefaultAmount: number | null, retain: (lineId: string, amount: number) => boolean): Promise<T> {
  try { return await attempt({ ...columns, university_default_amount: universityDefaultAmount }) }
  catch (error) {
    if ((error as { code?: string } | null)?.code !== 'PGRST204') throw error
    if (universityDefaultAmount !== null && typeof columns.id === 'string' && !retain(columns.id, universityDefaultAmount)) throw new Error(BADGE_PROVENANCE_NOT_KEPT)
    return attempt(columns)
  }
}
function costLineColumns(value: BudgetCostLineWrite & { farm_id: string }) { const { id, farm_id, budget_id, category, name, amount_per_acre, sort_order } = value; return { id, farm_id, budget_id, category, label: name, amount_per_acre, source_kind: 'manual' as const, source_record_id: null, sort_order, notes: null } }
function allocationColumns(value: BudgetFieldAllocation & { farm_id: string }) { const { id, farm_id, budget_id, crop_assignment_id, allocated_acres, expected_yield_override, expected_price_override } = value; return { id, farm_id, budget_id, crop_assignment_id, allocated_acres, expected_yield_override, expected_price_override, notes: null } }
const insuranceKeys = ['rp_coverage_pct', 'rp_aph_yield', 'rp_projected_price', 'rp_premium_per_acre'] as const
export class InvalidInsurancePatchError extends Error { constructor() { super('Farm Rx rejected an invalid insurance-only save.'); this.name = 'InvalidInsurancePatchError' } }
export function durabilityCapabilityFromProbe(error: { code?: unknown; message?: unknown } | null): boolean {
  if (error === null) return true
  const message = typeof error.message === 'string' ? error.message.toLowerCase() : ''
  // The draft RPC deliberately rejects this unauthenticated probe before any lock/write.
  return (error.code === '42501' || error.code === 'P0001') && (message.includes('authentication is required') || message.includes('permission to edit this farm'))
}
export function insuranceColumns(patch: InsuranceBudgetPatch) {
  if (!patch || typeof patch !== 'object' || Object.keys(patch).some((key) => !insuranceKeys.includes(key as typeof insuranceKeys[number]))) throw new InvalidInsurancePatchError()
  const { rp_coverage_pct, rp_aph_yield, rp_projected_price, rp_premium_per_acre } = patch
  return { rp_coverage_pct, rp_aph_yield, rp_projected_price, rp_premium_per_acre }
}
async function confirmDelete(table: 'budget_cost_lines' | 'budget_field_allocations', farmId: string, id: string, context: FarmOperationContext) {
  const deleted = await bindFarmOperationRequest(supabase.from(table).delete().eq('id', id).eq('farm_id', farmId).select('id'), context)
  if (deleted.error) throw deleted.error
  if (Array.isArray(deleted.data) && deleted.data.some((row) => row.id === id)) return id
  throw new Error(DELETE_PERMISSION_MESSAGE)
}

export class SupabaseProfitabilityDataGateway implements ProfitabilityDataGateway {
  private durabilityCapability: Promise<boolean> | null = null
  getSaveDurabilityCapability() {
    if (!this.durabilityCapability) this.durabilityCapability = (async () => {
      // 0034 and 0013 both reject auth/permission before taking locks or writing.
      // A random farm and empty desired state therefore prove only RPC availability.
      const { error } = await supabase.rpc('replace_profitability_matrix_steps', { p_farm_id: crypto.randomUUID(), p_budget_id: crypto.randomUUID(), p_steps: [], p_expected_steps: [] })
      return durabilityCapabilityFromProbe(error)
    })().catch(() => { this.durabilityCapability = null; return false })
    return this.durabilityCapability
  }
  async loadWorkspace(farmId: string): Promise<ProfitabilityRowBundle> {
    const [permission, budgets, cost_lines, matrix_steps, allocations, equipment] = await Promise.all([
      supabase.rpc('can_read_private_financials', { target_farm_id: farmId }),
      supabase.from('crop_budgets').select('*').eq('farm_id', farmId).order('crop_year').order('commodity_id').order('id'),
      supabase.from('budget_cost_lines').select('*').eq('farm_id', farmId).order('budget_id').order('sort_order'),
      supabase.from('profitability_matrix_steps').select('*').eq('farm_id', farmId).order('budget_id').order('axis').order('step_order'),
      supabase.from('budget_field_allocations').select('*').eq('farm_id', farmId).order('budget_id').order('crop_assignment_id'),
      supabase.from('equipment').select('id,farm_id,name,status').eq('farm_id', farmId).order('name').order('id'),
    ])
    if (permission.error) throw permission.error
    if (permission.data !== true) throw new Error('PROFITABILITY_PRIVATE_ACCESS_DENIED')
    const lines = rows(cost_lines.data, cost_lines.error)
    const budgetRows = rows(budgets.data, budgets.error)
    const marketingSettingsCapability = budgetRows.length === 0 ? null : Object.hasOwn(budgetRows[0] as object, 'marketing_active') && Object.hasOwn(budgetRows[0] as object, 'profit_goal_per_acre') && Object.hasOwn(budgetRows[0] as object, 'delivery_cost_per_bushel')
    return { budgets: budgetRows, cost_lines: lines, matrix_steps: rows(matrix_steps.data, matrix_steps.error), allocations: rows(allocations.data, allocations.error), equipment: rows(equipment.data, equipment.error), capabilities: { university_default_amount: await this.badgeColumnPresent(farmId, lines), marketing_budget_settings: marketingSettingsCapability } }
  }
  /** Whether the badge column exists: read off a loaded line when there is one, otherwise a one-column probe (an undefined column answers 42703). */
  private async badgeColumnPresent(farmId: string, lines: unknown[]): Promise<boolean | null> {
    const sample = lines.find((row) => !!row && typeof row === 'object')
    if (sample) return Object.hasOwn(sample, 'university_default_amount')
    const probe = await supabase.from('budget_cost_lines').select('university_default_amount').eq('farm_id', farmId).limit(1)
    if (!probe.error) return true
    const code = (probe.error as { code?: string }).code
    return code === '42703' || /university_default_amount/.test(probe.error.message ?? '') ? false : null
  }
  async upsertBudget(farmId: string, value: CropBudget, context: FarmOperationContext) { return optimisticSave('crop_budgets', farmId, value.id, budgetColumns({ ...value, farm_id: farmId }), value.updated_at, context) }
  async patchBudgetInsurance(farmId: string, budgetId: string, patch: InsuranceBudgetPatch, expectedUpdatedAt: string | null | undefined, context: FarmOperationContext) { return optimisticSave('crop_budgets', farmId, budgetId, insuranceColumns(patch), expectedUpdatedAt, context) }
  async saveMarketingBudget(farmId: string, budgetId: string, profitGoalPerAcre: number, deliveryCostPerBushel: number, expectedActiveBudgetId: string | null, expectedUpdatedAt: string, context: FarmOperationContext) {
    const { data, error } = await bindFarmOperationRequest(supabase.rpc('set_active_marketing_budget', { p_farm_id: farmId, p_budget_id: budgetId, p_profit_goal_per_acre: profitGoalPerAcre, p_delivery_cost_per_bushel: deliveryCostPerBushel, p_expected_active_budget_id: expectedActiveBudgetId, p_expected_updated_at: expectedUpdatedAt }), context)
    if (error && (error.code === 'PGRST202' || error.code === '42883')) throw new Error('MARKETING_BUDGET_UPDATE_REQUIRED')
    if (error?.code === 'P0001' && /MARKETING_BUDGET_CHANGED/.test(error.message)) throw new Error('MARKETING_BUDGET_CHANGED')
    return row(data, error)
  }
  async upsertCostLine(farmId: string, value: BudgetCostLineWrite, context: FarmOperationContext) {
    const columns = costLineColumns({ ...value, farm_id: farmId })
    return saveCostLineWithBadgeFallback((attempt) => optimisticSave('budget_cost_lines', farmId, value.id, attempt, value.updated_at, context), columns, value.university_default_amount ?? null, (lineId, amount) => rememberLegacyDefault({ projectRef: supabaseConfig.projectRef, userId: context.userId, farmId }, lineId, amount))
  }
  async deleteCostLine(farmId: string, id: string, context: FarmOperationContext) { return confirmDelete('budget_cost_lines', farmId, id, context) }
  async equipmentCostSnapshot(farmId: string, request: EquipmentCostSnapshotRequest, action: 'preview' | 'insert' | 'replace', context: FarmOperationContext) {
    const { data, error } = await bindFarmOperationRequest(supabase.rpc('upsert_equipment_cost_snapshot', {
      p_farm_id: farmId,
      p_budget_id: request.budget_id,
      p_equipment_id: request.equipment_id,
      p_period_start: request.period_start,
      p_period_end: request.period_end,
      p_allocation_acres: request.allocation_acres,
      p_action: action,
      p_line_id: request.line_id,
      p_expected_total: request.expected?.total_source_amount ?? null,
      p_expected_included_count: request.expected?.included_row_count ?? null,
      p_expected_excluded_null_count: request.expected?.excluded_null_cost_count ?? null,
    }), context)
    return row(data, error)
  }
  async upsertAllocation(farmId: string, value: BudgetFieldAllocation, context: FarmOperationContext) { return optimisticSave('budget_field_allocations', farmId, value.id, allocationColumns({ ...value, farm_id: farmId }), value.updated_at, context) }
  async deleteAllocation(farmId: string, id: string, context: FarmOperationContext) { return confirmDelete('budget_field_allocations', farmId, id, context) }
  async replaceMatrixSteps(input: ReplaceMatrixStepsInput) { const encode = (steps: import('./profitability').ProfitabilityMatrixStep[]) => steps.slice().sort((a, b) => a.axis.localeCompare(b.axis) || a.sort_order - b.sort_order || a.id.localeCompare(b.id)).map(({ id, budget_id, axis, value, sort_order }) => ({ id, budget_id, axis, value, sort_order })); const { data, error } = await bindFarmOperationRequest(supabase.rpc('replace_profitability_matrix_steps', { p_farm_id: input.farmId, p_budget_id: input.budgetId, p_steps: encode(input.steps), p_expected_steps: input.expectedSteps === undefined ? null : encode(input.expectedSteps ?? []) }), input.context); if (error && (error.code === 'PGRST202' || error.code === '42883')) throw new Error(SAVE_DURABILITY_UPDATE_MESSAGE); return rows(data, error) }
  async createBudgetWithMatrix(input: { farmId: string; budget: CropBudget; matrixSteps: import('./profitability').ProfitabilityMatrixStep[]; context: FarmOperationContext }) { const { data, error } = await bindFarmOperationRequest(supabase.rpc('create_crop_budget_with_matrix', { p_farm_id: input.farmId, p_budget: budgetColumns({ ...input.budget, farm_id: input.farmId }), p_matrix_steps: input.matrixSteps.map(({ id, budget_id, axis, value, sort_order }) => ({ id, budget_id, axis, value, sort_order })) }), input.context); if (error && (error.code === 'PGRST202' || error.code === '42883')) throw new Error(SAVE_DURABILITY_UPDATE_MESSAGE); return row(data, error) }
  async copyBudget(input: CopyBudgetInput) {
    const { data, error } = await bindFarmOperationRequest(supabase.rpc('copy_crop_budget_durable', {
      p_farm_id: input.farmId,
      p_source_id: input.sourceId,
      p_budget: budgetColumns({ ...input.budget, farm_id: input.farmId }),
      p_cost_lines: input.costLines.map((line) => costLineColumns({ ...line, farm_id: input.farmId })),
      p_matrix_steps: input.matrixSteps.map(({ id, budget_id, axis, value, sort_order }) => ({ id, budget_id, axis, value, sort_order })),
    }), input.context)
    if (error && (error.code === 'PGRST202' || error.code === '42883')) throw new Error(SAVE_DURABILITY_UPDATE_MESSAGE)
    return row(data, error)
  }
}
