import { compatibleWithBundle, hasBundledNonLandCosts, isNonLandBundle, isIncompleteBudget, missingPresetCostLines, pendingPresetLines } from './budgetInputCosts'
import { farmdocCropKind } from './farmdocDefaults'
import { boundedDecimal, nullableBoundedDecimal } from './decimal'
import type { FieldsData, FieldsRepository, ReadOnlySnapshot } from './fields'
import type { PositionScope } from './grain'
import type { BudgetCostLineWrite, ProfitabilityDataGateway, ProfitabilityRowBundle } from './ProfitabilityDataGateway'
import { defaultMatrixValues } from './profitabilityCalculations'
import { validateRevenueProtectionInputs } from './insuranceMath'
import { insuranceColumns } from './SupabaseProfitabilityDataGateway'
import { inactiveMarketingSettings, marketingBreakeven } from './marketingBudget'
import { SOURCED_COST_LINE_EDIT_MESSAGE } from './profitability'
import type { BudgetCostLine, BudgetFieldAllocation, CostLineSourceKind, CropBudget, EquipmentCostSnapshotCandidate, EquipmentCostSnapshotPreview, EquipmentCostSnapshotProvenance, EquipmentCostSnapshotRequest, InsuranceBudgetPatch, MatrixAxis, ProfitabilityEquipment, ProfitabilityMatrixStep, ProfitabilityRepository, ProfitabilityWorkspace } from './profitability'
import type { FarmOperationContext } from './farmOperationContext'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const categories = new Set(['seed', 'chemical', 'fertilizer', 'fuel', 'repairs', 'labor', 'land', 'crop_insurance', 'equipment_depreciation', 'interest', 'custom'])
const PRIVACY_DENIED = 'Profitability records are private on this farm. Ask the farm owner or manager if you need access.'
const fail = (message = 'Farm Rx found invalid profitability data. Please contact support.'): never => { throw new Error(message) }
const object = (value: unknown): Record<string, unknown> => { if (!value || typeof value !== 'object' || Array.isArray(value)) fail(); return value as Record<string, unknown> }
const required = (row: Record<string, unknown>, key: string) => { if (!Object.hasOwn(row, key)) fail(); return row[key] }
const id = (value: unknown): string => { if (typeof value !== 'string' || !uuid.test(value)) fail(); return value as string }
const text = (value: unknown, max = 10_000): string => { if (typeof value !== 'string' || value.length > max) fail(); return value as string }
const nullableText = (value: unknown, max = 10_000): string | null => value === null ? null : text(value, max)
const number = (value: unknown): number => { const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN; if (!Number.isFinite(parsed)) fail(); return parsed }
const integer = (value: unknown, min = 1900, max = 2200): number => { const parsed = number(value); if (!Number.isInteger(parsed) || parsed < min || parsed > max) fail(); return parsed }
/** Accepts PostgREST's microsecond-plus-offset shape, e.g. 2026-07-11T23:35:28.807722+00:00 */
const stamp = (value: unknown): string => { const result = text(value, 64); if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(result) || Number.isNaN(Date.parse(result))) fail(); return result }
const date = (value: unknown): string => { const result = text(value, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number.isNaN(Date.parse(`${result}T00:00:00Z`))) fail(); return result }

function scope(row: Record<string, unknown>) { const operating_entity_id = required(row, 'operating_entity_id'); return { farm_id: id(required(row, 'farm_id')), crop_year: integer(required(row, 'crop_year')), commodity_id: text(required(row, 'commodity_id'), 160), operating_entity_id: operating_entity_id === null ? null : id(operating_entity_id), enterprise_label: nullableText(required(row, 'enterprise_label'), 160) } }
function mapBudget(value: unknown): CropBudget {
  const row = object(value)
  const copied_from_budget_id = required(row, 'copied_from_budget_id')
  const coverage = required(row, 'rp_coverage_pct'); const aph = required(row, 'rp_aph_yield'); const projectedPrice = required(row, 'rp_projected_price'); const premium = required(row, 'rp_premium_per_acre')
  const result: CropBudget = { id: id(required(row, 'id')), ...scope(row), name: text(required(row, 'name'), 160), expected_yield_per_acre: number(required(row, 'expected_yield_per_acre')), expected_price_per_bushel: number(required(row, 'expected_price_per_bushel')), rp_coverage_pct: coverage === null ? null : number(coverage), rp_aph_yield: aph === null ? null : number(aph), rp_projected_price: projectedPrice === null ? null : number(projectedPrice), rp_premium_per_acre: premium === null ? null : number(premium), copied_from_budget_id: copied_from_budget_id === null ? null : id(copied_from_budget_id), notes: typeof row.notes === 'string' ? row.notes : null, marketing_active: row.marketing_active === true, profit_goal_per_acre: row.profit_goal_per_acre == null ? 0 : number(row.profit_goal_per_acre), delivery_cost_per_bushel: row.delivery_cost_per_bushel == null ? 0 : number(row.delivery_cost_per_bushel), created_at: stamp(required(row, 'created_at')), updated_at: stamp(required(row, 'updated_at')) }
  if (!result.name.trim() || result.expected_yield_per_acre <= 0 || result.expected_price_per_bushel <= 0 || validateRevenueProtectionInputs(result).length) fail('Farm Rx found an invalid budget.')
  return result
}
const costLineSourceKinds = new Set<CostLineSourceKind>(['manual', 'inventory', 'equipment'])
function mapCostLine(value: unknown): BudgetCostLineWrite {
  const row = object(value)
  const category = text(required(row, 'category'))
  if (!categories.has(category)) fail('Farm Rx found an unknown cost category.')
  // Audit P2-14: inventory/equipment source rows are DB-valid and must load; the same
  // consistency the database enforces (manual ⇔ no source record) is checked here.
  const source_kind = text(required(row, 'source_kind')) as CostLineSourceKind
  const source_record_id = required(row, 'source_record_id')
  if (!costLineSourceKinds.has(source_kind) || (source_kind === 'manual') !== (source_record_id === null)) fail('Farm Rx found a cost line with an unknown source.')
  const equipmentFields = ['equipment_period_start', 'equipment_period_end', 'equipment_total_source_amount', 'equipment_allocation_acres', 'equipment_included_row_count', 'equipment_excluded_null_cost_count', 'equipment_captured_at'] as const
  const equipmentValues = equipmentFields.map((key) => required(row, key))
  let equipment_snapshot: EquipmentCostSnapshotProvenance | null = null
  if (source_kind === 'equipment') {
    if (equipmentValues.some((item) => item === null)) fail('Farm Rx found an incomplete equipment cost snapshot.')
    equipment_snapshot = {
      period_start: date(equipmentValues[0]),
      period_end: date(equipmentValues[1]),
      total_source_amount: number(equipmentValues[2]),
      allocation_acres: number(equipmentValues[3]),
      included_row_count: integer(equipmentValues[4], 1, 2_147_483_647),
      excluded_null_cost_count: integer(equipmentValues[5], 0, 2_147_483_647),
      captured_at: stamp(equipmentValues[6]),
    }
  } else if (equipmentValues.some((item) => item !== null)) fail('Farm Rx found equipment snapshot details on a different cost source.')
  const result: BudgetCostLineWrite = { id: id(required(row, 'id')), budget_id: id(required(row, 'budget_id')), category: category as BudgetCostLine['category'], name: text(required(row, 'label'), 160), amount_per_acre: number(required(row, 'amount_per_acre')), source_kind, source_record_id: source_record_id === null ? null : id(source_record_id), equipment_snapshot, sort_order: integer(required(row, 'sort_order'), 0, 32_767), created_at: stamp(required(row, 'created_at')), updated_at: stamp(required(row, 'updated_at')) }
  // Additive column from the slice-3 migration; rows read before it is applied simply have no badge.
  result.university_default_amount = Object.hasOwn(row, 'university_default_amount') && row.university_default_amount !== null ? number(row.university_default_amount) : null
  if (!result.name.trim() || result.amount_per_acre < 0 || (result.university_default_amount !== null && result.university_default_amount < 0)) fail('Farm Rx found an invalid cost line.')
  return result
}
function mapEquipment(value: unknown): ProfitabilityEquipment {
  const row = object(value); const status = text(required(row, 'status'))
  if (status !== 'active' && status !== 'sold' && status !== 'retired') fail('Farm Rx found equipment with an unknown status.')
  const result: ProfitabilityEquipment = { id: id(required(row, 'id')), farm_id: id(required(row, 'farm_id')), name: text(required(row, 'name'), 160), status: status as ProfitabilityEquipment['status'] }
  if (!result.name.trim()) fail('Farm Rx found equipment without a name.')
  return result
}
function mapSnapshotCandidate(value: unknown): EquipmentCostSnapshotCandidate {
  const row = object(value); const category = text(required(row, 'category'))
  if (category !== 'repairs') fail('Farm Rx found an equipment snapshot with an invalid category.')
  const amount_per_acre = text(required(row, 'amount_per_acre'), 200); const total_source_amount = text(required(row, 'total_source_amount'), 200); const allocation_acres = text(required(row, 'allocation_acres'), 200)
  if (![amount_per_acre, total_source_amount, allocation_acres].every((item) => item.trim() !== '' && Number.isFinite(Number(item))) || Number(total_source_amount) <= 0 || Number(allocation_acres) <= 0) fail('Farm Rx found invalid equipment snapshot amounts.')
  return { line_id: id(required(row, 'line_id')), budget_id: id(required(row, 'budget_id')), equipment_id: id(required(row, 'equipment_id')), equipment_name: text(required(row, 'equipment_name'), 160), category: category as 'repairs', label: text(required(row, 'label'), 160), amount_per_acre, period_start: date(required(row, 'period_start')), period_end: date(required(row, 'period_end')), total_source_amount, allocation_acres, included_row_count: integer(required(row, 'included_row_count'), 1, 2_147_483_647), excluded_null_cost_count: integer(required(row, 'excluded_null_cost_count'), 0, 2_147_483_647), captured_at: stamp(required(row, 'captured_at')) }
}
function mapSnapshotPreview(value: unknown): EquipmentCostSnapshotPreview {
  const row = object(value); const action = text(required(row, 'action')); const existing = required(row, 'existing')
  if (action !== 'preview') fail('Farm Rx could not confirm the equipment cost preview.')
  const mappedExisting = existing === null ? null : mapCostLine(existing)
  if (mappedExisting && mappedExisting.source_kind !== 'equipment') fail('Farm Rx found a conflicting cost line source.')
  const { sort_order: _sortOrder, ...publicExisting } = mappedExisting ?? ({ sort_order: 0 } as BudgetCostLineWrite)
  return { candidate: mapSnapshotCandidate(required(row, 'candidate')), existing: mappedExisting ? publicExisting : null }
}
function mapMatrixStep(value: unknown): ProfitabilityMatrixStep {
  const row = object(value)
  const axis = text(required(row, 'axis'))
  if (axis !== 'price' && axis !== 'yield') fail('Farm Rx found an unknown matrix axis.')
  const result: ProfitabilityMatrixStep = { id: id(required(row, 'id')), budget_id: id(required(row, 'budget_id')), axis: axis as MatrixAxis, value: number(required(row, 'value')), sort_order: integer(required(row, 'step_order'), 0, 32_767) }
  if (result.value <= 0) fail('Farm Rx found an invalid matrix step.')
  return result
}
function mapAllocation(value: unknown): BudgetFieldAllocation {
  const row = object(value)
  const yieldOverride = required(row, 'expected_yield_override'); const priceOverride = required(row, 'expected_price_override')
  const result: BudgetFieldAllocation = { id: id(required(row, 'id')), budget_id: id(required(row, 'budget_id')), crop_assignment_id: id(required(row, 'crop_assignment_id')), allocated_acres: number(required(row, 'allocated_acres')), expected_yield_override: yieldOverride === null ? null : number(yieldOverride), expected_price_override: priceOverride === null ? null : number(priceOverride), created_at: stamp(required(row, 'created_at')), updated_at: stamp(required(row, 'updated_at')) }
  if (result.allocated_acres <= 0 || (result.expected_yield_override !== null && result.expected_yield_override <= 0) || (result.expected_price_override !== null && result.expected_price_override <= 0)) fail('Farm Rx found an invalid field allocation.')
  return result
}
export function mintCostLine(value: BudgetCostLine, siblings: BudgetCostLineWrite[]): BudgetCostLineWrite {
  const existing = siblings.find((line) => line.id === value.id)
  if (existing) return { ...value, sort_order: existing.sort_order }
  const budgetSiblings = siblings.filter((line) => line.budget_id === value.budget_id)
  return { ...value, sort_order: budgetSiblings.length ? Math.max(...budgetSiblings.map((line) => line.sort_order)) + 1 : 0 }
}

/** Write shape for the offline queue and gateway: exactly the manual-entry columns (audit P2-14). */
export function manualCostLineWrite(line: BudgetCostLineWrite): BudgetCostLineWrite {
  const { id, budget_id, category, name, amount_per_acre, sort_order, created_at, updated_at } = line
  return { id, budget_id, category, name, amount_per_acre, sort_order, created_at, updated_at, university_default_amount: line.university_default_amount ?? null }
}

/** numeric(precision, scale) column contracts from migrations 0006 and 0030 (audit P2-04).
 * Every profitability number is rounded deterministically to the database scale BEFORE it
 * is sent or queued, so the saved echo always equals what was sent, and non-finite or
 * oversized input fails with a plain-English message instead of a database error. */
export function normalizeBudgetDecimals(value: CropBudget): CropBudget {
  return {
    ...value,
    expected_yield_per_acre: boundedDecimal(value.expected_yield_per_acre, { precision: 12, scale: 4, label: 'the expected yield' }),
    expected_price_per_bushel: boundedDecimal(value.expected_price_per_bushel, { precision: 12, scale: 6, label: 'the expected price' }),
    rp_coverage_pct: nullableBoundedDecimal(value.rp_coverage_pct, { precision: 5, scale: 2, label: 'the coverage percent' }),
    rp_aph_yield: nullableBoundedDecimal(value.rp_aph_yield, { precision: 12, scale: 4, label: 'the APH yield' }),
    rp_projected_price: nullableBoundedDecimal(value.rp_projected_price, { precision: 12, scale: 6, label: 'the projected price' }),
    rp_premium_per_acre: nullableBoundedDecimal(value.rp_premium_per_acre, { precision: 14, scale: 4, label: 'the premium per acre' }),
  }
}
export function normalizeInsurancePatchDecimals(patch: InsuranceBudgetPatch): InsuranceBudgetPatch {
  return {
    rp_coverage_pct: nullableBoundedDecimal(patch.rp_coverage_pct, { precision: 5, scale: 2, label: 'the coverage percent' }),
    rp_aph_yield: nullableBoundedDecimal(patch.rp_aph_yield, { precision: 12, scale: 4, label: 'the APH yield' }),
    rp_projected_price: nullableBoundedDecimal(patch.rp_projected_price, { precision: 12, scale: 6, label: 'the projected price' }),
    rp_premium_per_acre: nullableBoundedDecimal(patch.rp_premium_per_acre, { precision: 14, scale: 4, label: 'the premium per acre' }),
  }
}
export function normalizeMatrixStepDecimals(step: ProfitabilityMatrixStep): ProfitabilityMatrixStep {
  return { ...step, value: boundedDecimal(step.value, { precision: 14, scale: 6, label: 'a matrix step' }) }
}
export function normalizeCostLineDecimals(line: BudgetCostLineWrite): BudgetCostLineWrite {
  return { ...line, amount_per_acre: boundedDecimal(line.amount_per_acre, { precision: 14, scale: 4, label: 'the cost per acre' }), ...(line.university_default_amount == null ? {} : { university_default_amount: boundedDecimal(line.university_default_amount, { precision: 14, scale: 4, label: 'the university default' }) }) }
}
export function normalizeAllocationDecimals(value: BudgetFieldAllocation): BudgetFieldAllocation {
  return {
    ...value,
    allocated_acres: boundedDecimal(value.allocated_acres, { precision: 12, scale: 2, label: 'the allocated acres' }),
    expected_yield_override: nullableBoundedDecimal(value.expected_yield_override, { precision: 12, scale: 4, label: 'the yield override' }),
    expected_price_override: nullableBoundedDecimal(value.expected_price_override, { precision: 12, scale: 6, label: 'the price override' }),
  }
}

/** Trusted, pre-resolved write operations used directly by the live repository and replayed by the offline queue. */
export interface ProfitabilityOperationWriter {
  createBudgetOperation(value: CropBudget, priceSteps: ProfitabilityMatrixStep[], yieldSteps: ProfitabilityMatrixStep[], context: FarmOperationContext): Promise<{ budget: CropBudget; steps: ProfitabilityMatrixStep[] }>
  saveBudgetOperation(value: CropBudget, context: FarmOperationContext): Promise<CropBudget>
  saveMarketingBudgetOperation(budget: CropBudget, profitGoalPerAcre: number, deliveryCostPerBushel: number, expectedActiveBudgetId: string | null, expectedUpdatedAt: string, context: FarmOperationContext): Promise<CropBudget>
  saveBudgetInsuranceOperation(budgetId: string, patch: InsuranceBudgetPatch, expectedUpdatedAt: string | null | undefined, context: FarmOperationContext): Promise<CropBudget>
  saveCostLineOperation(value: BudgetCostLineWrite, context: FarmOperationContext): Promise<BudgetCostLine>
  deleteCostLineOperation(id: string, context: FarmOperationContext): Promise<string>
  previewEquipmentCostSnapshotOperation(request: EquipmentCostSnapshotRequest, context: FarmOperationContext): Promise<EquipmentCostSnapshotPreview>
  saveEquipmentCostSnapshotOperation(request: EquipmentCostSnapshotRequest, action: 'insert' | 'replace', context: FarmOperationContext): Promise<BudgetCostLine>
  replaceMatrixStepsOperation(budgetId: string, steps: ProfitabilityMatrixStep[], expectedSteps: ProfitabilityMatrixStep[] | null | undefined, context: FarmOperationContext): Promise<ProfitabilityMatrixStep[]>
  saveAllocationOperation(value: BudgetFieldAllocation, context: FarmOperationContext): Promise<BudgetFieldAllocation>
  deleteAllocationOperation(id: string, context: FarmOperationContext): Promise<string>
  copyBudgetOperation(sourceBudgetId: string, budget: CropBudget, costLines: BudgetCostLineWrite[], matrixSteps: ProfitabilityMatrixStep[], context: FarmOperationContext): Promise<CropBudget>
  /** Raw cost lines (with sort_order) for the offline queue's client-side sort_order minting. */
  rawCostLines(): Promise<BudgetCostLineWrite[]>
}

export class SupabaseProfitabilityRepository implements ProfitabilityRepository, ProfitabilityOperationWriter {
  constructor(private readonly dependencies: { gateway: ProfitabilityDataGateway; fieldsRepository: FieldsRepository; getFarmId: () => Promise<string>; getOperationContext: () => Promise<FarmOperationContext>; verifyOperationContext: (expected: FarmOperationContext) => Promise<void>; createId: () => string; clock: () => string }) {}
  private async operationFarmId(expected: FarmOperationContext) { await this.dependencies.verifyOperationContext(expected); return expected.farmId }
  private async fields() { return this.dependencies.fieldsRepository.getData() }
  private async operationFields(context: FarmOperationContext) {
    await this.dependencies.verifyOperationContext(context)
    const snapshot = this.dependencies.fieldsRepository.getSnapshot
    if (!snapshot) fail('Profitability requires a side-effect-free Fields snapshot before saving.')
    const result = await snapshot!.call(this.dependencies.fieldsRepository, context)
    await this.dependencies.verifyOperationContext(context)
    if (result.source !== 'live' || result.data.farm.id !== context.farmId) fail('Profitability could not load a current Fields snapshot before saving.')
    return result.data
  }
  async getSaveDurabilityCapability() { return this.dependencies.gateway.getSaveDurabilityCapability ? this.dependencies.gateway.getSaveDurabilityCapability() : false }
  async getSnapshot(context: FarmOperationContext): Promise<ReadOnlySnapshot<ProfitabilityWorkspace>> {
    await this.dependencies.verifyOperationContext(context)
    const fieldsRead = this.dependencies.fieldsRepository.getSnapshot
    if (!fieldsRead) fail('Profitability requires a side-effect-free Fields snapshot.')
    const [raw, snapshot] = await Promise.all([this.loadRaw(context.farmId, 'marketing'), fieldsRead!.call(this.dependencies.fieldsRepository, context)])
    await this.dependencies.verifyOperationContext(context)
    if (snapshot.source !== 'live' || snapshot.data.farm.id !== context.farmId) fail('Profitability could not load a current, farm-matched snapshot.')
    const ids = new Set<string>()
    for (const item of raw.budgets) { if (ids.has(item.id)) fail('Farm Rx found a duplicated budget.'); ids.add(item.id); this.validateBudget(item, context.farmId, snapshot.data) }
    const lineIds = new Set<string>()
    for (const line of raw.cost_lines) { if (lineIds.has(line.id) || !ids.has(line.budget_id)) fail('Farm Rx found an invalid budget cost line.'); lineIds.add(line.id) }
    const cost_lines = raw.cost_lines.map(({ sort_order: _sortOrder, ...line }) => line)
    await this.dependencies.verifyOperationContext(context)
    return { data: { ...raw, cost_lines, fields: snapshot.data }, source: 'live', capturedAt: this.dependencies.clock() }
  }
  private async loadRaw(farmId: string, view?: 'marketing') {
    let bundle: ProfitabilityRowBundle
    try { bundle = await this.dependencies.gateway.loadWorkspace(farmId, view) }
    catch (error) { if (error instanceof Error && error.message === 'PROFITABILITY_PRIVATE_ACCESS_DENIED') fail(PRIVACY_DENIED); throw error }
    return { budgets: bundle.budgets.map(mapBudget), cost_lines: bundle.cost_lines.map(mapCostLine), matrix_steps: bundle.matrix_steps.map(mapMatrixStep), allocations: bundle.allocations.map(mapAllocation), equipment: bundle.equipment.map(mapEquipment), capabilities: bundle.capabilities ?? { university_default_amount: null, marketing_budget_settings: null } }
  }
  private validateBudget(value: CropBudget, farmId: string, fields: FieldsData) {
    if (value.farm_id !== farmId) fail('Farm Rx could not verify the farm for this budget.')
    if (!value.name.trim() || value.expected_yield_per_acre <= 0 || value.expected_price_per_bushel <= 0) fail('Farm Rx found an invalid budget.')
    const rpErrors = validateRevenueProtectionInputs(value); if (rpErrors.length) fail(rpErrors[0])
    if (!fields.commodities.some((item) => item.id === value.commodity_id)) fail('Farm Rx could not verify this budget’s commodity.')
    if (value.operating_entity_id !== null && !fields.entities.some((item) => item.id === value.operating_entity_id && item.farm_id === farmId)) fail('Farm Rx could not verify this budget’s entity.')
  }
  private validateMatrix(steps: ProfitabilityMatrixStep[]) {
    for (const axis of ['price', 'yield'] as const) {
      const axisSteps = steps.filter((step) => step.axis === axis)
      if (axisSteps.length < 2) fail('Enter at least two price steps and two yield steps.')
      const values = new Set<number>(); const orders = new Set<number>()
      for (const step of axisSteps) {
        if (!uuid.test(step.id) || !Number.isFinite(step.value) || step.value <= 0 || !Number.isInteger(step.sort_order) || step.sort_order < 0) fail('Farm Rx found an invalid matrix step.')
        if (values.has(step.value)) fail('Matrix values must be distinct.')
        values.add(step.value)
        if (orders.has(step.sort_order)) fail('Matrix step order must be distinct.')
        orders.add(step.sort_order)
      }
    }
  }

  async getWorkspace(): Promise<ProfitabilityWorkspace> {
    const farmId = await this.dependencies.getFarmId()
    const [raw, fields] = await Promise.all([this.loadRaw(farmId), this.fields()])
    if (fields.farm.id !== farmId) fail('Farm Rx could not verify the selected farm.')
    const budgetIds = new Set<string>()
    for (const item of raw.budgets) { if (budgetIds.has(item.id)) fail('Farm Rx found a duplicated budget.'); budgetIds.add(item.id); this.validateBudget(item, farmId, fields) }
    const lineIds = new Set<string>()
    for (const item of raw.cost_lines) { if (lineIds.has(item.id)) fail('Farm Rx found a duplicated cost line.'); lineIds.add(item.id); if (!budgetIds.has(item.budget_id)) fail('Farm Rx found a cost line for an unknown budget.') }
    const stepIds = new Set<string>(); const stepOrders = new Set<string>(); const stepValues = new Set<string>()
    for (const item of raw.matrix_steps) {
      if (stepIds.has(item.id)) fail('Farm Rx found a duplicated matrix step.')
      stepIds.add(item.id)
      if (!budgetIds.has(item.budget_id)) fail('Farm Rx found a matrix step for an unknown budget.')
      const orderKey = `${item.budget_id}|${item.axis}|${item.sort_order}`; const valueKey = `${item.budget_id}|${item.axis}|${item.value}`
      if (stepOrders.has(orderKey)) fail('Farm Rx found a duplicated matrix step order.')
      stepOrders.add(orderKey)
      if (stepValues.has(valueKey)) fail('Farm Rx found a duplicated matrix value.')
      stepValues.add(valueKey)
    }
    const allocationIds = new Set<string>(); const allocationKeys = new Set<string>()
    for (const item of raw.allocations) {
      if (allocationIds.has(item.id)) fail('Farm Rx found a duplicated field allocation.')
      allocationIds.add(item.id)
      if (!budgetIds.has(item.budget_id)) fail('Farm Rx found a field allocation for an unknown budget.')
      if (!fields.crop_assignments.some((item2) => item2.id === item.crop_assignment_id && item2.farm_id === farmId)) fail('Farm Rx found a field allocation for an unknown field.')
      const key = `${item.budget_id}|${item.crop_assignment_id}`
      if (allocationKeys.has(key)) fail('Farm Rx found a duplicated field allocation.')
      allocationKeys.add(key)
    }
    const equipmentIds = new Set<string>()
    for (const item of raw.equipment) { if (equipmentIds.has(item.id)) fail('Farm Rx found duplicated equipment.'); equipmentIds.add(item.id); if (item.farm_id !== farmId) fail('Farm Rx found equipment for another farm.') }
    const budgets = [...raw.budgets].sort((left, right) => left.crop_year - right.crop_year || left.commodity_id.localeCompare(right.commodity_id) || (left.operating_entity_id ?? '').localeCompare(right.operating_entity_id ?? '') || (left.enterprise_label ?? '').localeCompare(right.enterprise_label ?? '') || left.name.localeCompare(right.name) || left.id.localeCompare(right.id))
    const cost_lines = [...raw.cost_lines].sort((left, right) => left.budget_id.localeCompare(right.budget_id) || left.sort_order - right.sort_order || left.id.localeCompare(right.id)).map(({ sort_order: _sortOrder, ...rest }) => rest)
    const matrix_steps = [...raw.matrix_steps].sort((left, right) => left.budget_id.localeCompare(right.budget_id) || left.axis.localeCompare(right.axis) || left.sort_order - right.sort_order)
    const allocations = [...raw.allocations].sort((left, right) => left.budget_id.localeCompare(right.budget_id) || left.crop_assignment_id.localeCompare(right.crop_assignment_id))
    const equipment = [...raw.equipment].sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id))
    return { budgets, cost_lines, matrix_steps, allocations, fields, equipment, capabilities: raw.capabilities }
  }

  async createBudget(value: CropBudget) {
    const context = await this.dependencies.getOperationContext(); const farmId = await this.operationFarmId(context); const fields = await this.fields()
    const normalized: CropBudget = { ...value, farm_id: farmId, copied_from_budget_id: null }
    this.validateBudget(normalized, farmId, fields)
    const { priceValues, yieldValues } = defaultMatrixValues(normalized)
    const priceSteps: ProfitabilityMatrixStep[] = priceValues.map((amount, index) => ({ id: this.dependencies.createId(), budget_id: normalized.id, axis: 'price', value: amount, sort_order: index }))
    const yieldSteps: ProfitabilityMatrixStep[] = yieldValues.map((amount, index) => ({ id: this.dependencies.createId(), budget_id: normalized.id, axis: 'yield', value: amount, sort_order: index }))
    await this.createBudgetOperation(normalized, priceSteps, yieldSteps, context)
  }
  async createBudgetOperation(value: CropBudget, priceSteps: ProfitabilityMatrixStep[], yieldSteps: ProfitabilityMatrixStep[], context: FarmOperationContext) {
    const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context)
    const normalized: CropBudget = normalizeBudgetDecimals({ ...value, ...inactiveMarketingSettings, farm_id: farmId, copied_from_budget_id: null })
    this.validateBudget(normalized, farmId, fields)
    const steps = [...priceSteps, ...yieldSteps].map((step) => normalizeMatrixStepDecimals({ ...step, budget_id: normalized.id }))
    this.validateMatrix(steps)
    const savedBudget = mapBudget(await this.dependencies.gateway.createBudgetWithMatrix({ farmId, budget: normalized, matrixSteps: steps, context }))
    const savedSteps = steps
    if (savedBudget.id !== normalized.id || savedBudget.farm_id !== farmId) fail('Farm Rx could not confirm this budget saved.')
    return { budget: savedBudget, steps: savedSteps }
  }

  async saveBudget(value: CropBudget) { await this.saveBudgetOperation(value, await this.dependencies.getOperationContext()) }
  async saveBudgetInsurance(budgetId: string, patch: InsuranceBudgetPatch, expectedUpdatedAt?: string | null) { await this.saveBudgetInsuranceOperation(budgetId, patch, expectedUpdatedAt, await this.dependencies.getOperationContext()) }
  async saveBudgetInsuranceOperation(budgetId: string, patch: InsuranceBudgetPatch, expectedUpdatedAt: string | null | undefined, context: FarmOperationContext): Promise<CropBudget> {
    insuranceColumns(patch)
    const normalizedPatch = normalizeInsurancePatchDecimals(patch)
    const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context)
    if (!uuid.test(budgetId)) fail('Farm Rx could not save this insurance detail.')
    const current = (await this.loadRaw(farmId)).budgets.find((item) => item.id === budgetId)
    await this.dependencies.verifyOperationContext(context)
    if (!current) fail('That budget changed before its insurance details could be saved.')
    const next = { ...(current as CropBudget), ...normalizedPatch }; this.validateBudget(next, farmId, fields)
    const raw = await this.dependencies.gateway.patchBudgetInsurance(farmId, budgetId, normalizedPatch, expectedUpdatedAt ?? current!.updated_at, context)
    await this.dependencies.verifyOperationContext(context)
    const saved = mapBudget(raw)
    if (saved.id !== budgetId || saved.farm_id !== farmId || Object.keys(normalizedPatch).some((key) => saved[key as keyof CropBudget] !== normalizedPatch[key as keyof InsuranceBudgetPatch])) fail('Farm Rx could not confirm the insurance save.')
    return saved
  }
  async saveBudgetOperation(value: CropBudget, context: FarmOperationContext): Promise<CropBudget> {
    const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context)
    const normalized: CropBudget = normalizeBudgetDecimals({ ...value, farm_id: farmId })
    this.validateBudget(normalized, farmId, fields)
    const raw = await this.loadRaw(farmId)
    const existing = raw.budgets.find((item) => item.id === normalized.id)
    if (existing && isIncompleteBudget(existing) && !isIncompleteBudget(normalized)) {
      const commodity = fields.commodities.find(item => item.id === existing.commodity_id)
      const kind = farmdocCropKind(commodity?.crop_family ?? commodity?.name ?? '')
      const costs = raw.cost_lines.filter(line => line.budget_id === existing.id)
      if (!kind || missingPresetCostLines(pendingPresetLines(existing, kind), costs).length) fail('Finish saving the missing costs before using this budget.')
    }
    if (existing?.marketing_active && (existing.crop_year !== normalized.crop_year || existing.commodity_id !== normalized.commodity_id || existing.operating_entity_id !== normalized.operating_entity_id || existing.enterprise_label !== normalized.enterprise_label)) fail('Copy this marketing budget before changing its crop, year, business or enterprise.')
    if (existing && (existing.crop_year !== normalized.crop_year || existing.commodity_id !== normalized.commodity_id || existing.operating_entity_id !== normalized.operating_entity_id) && raw.allocations.some((item) => item.budget_id === normalized.id)) fail('Remove field allocations before changing this budget’s crop, year, or entity.')
    const saved = mapBudget(await this.dependencies.gateway.upsertBudget(farmId, normalized, context))
    this.validateBudget(saved, farmId, fields)
    if (saved.id !== normalized.id || saved.farm_id !== farmId || saved.crop_year !== normalized.crop_year || saved.commodity_id !== normalized.commodity_id || saved.operating_entity_id !== normalized.operating_entity_id || saved.enterprise_label !== normalized.enterprise_label) fail('Farm Rx could not confirm this budget saved.')
    return saved
  }

  async saveMarketingBudget(value: CropBudget, profitGoalPerAcre: number, deliveryCostPerBushel: number, expectedActiveBudgetId: string | null, expectedUpdatedAt: string) {
    await this.saveMarketingBudgetOperation(value, profitGoalPerAcre, deliveryCostPerBushel, expectedActiveBudgetId, expectedUpdatedAt, await this.dependencies.getOperationContext())
    return 'saved' as const
  }

  async saveMarketingBudgetOperation(value: CropBudget, profitGoalPerAcre: number, deliveryCostPerBushel: number, expectedActiveBudgetId: string | null, expectedUpdatedAt: string, context: FarmOperationContext): Promise<CropBudget> {
    const farmId = await this.operationFarmId(context)
    const workspace = await this.loadRaw(farmId); await this.dependencies.verifyOperationContext(context)
    const budget = workspace.budgets.find((item) => item.id === value.id) ?? fail('That budget changed before the marketing plan could be saved. Refresh and try again.')
    if (budget.crop_year !== value.crop_year || budget.commodity_id !== value.commodity_id || budget.operating_entity_id !== value.operating_entity_id || budget.enterprise_label !== value.enterprise_label) fail('That budget changed before the marketing plan could be saved. Refresh and try again.')
    const budgetCosts = workspace.cost_lines.filter((line) => line.budget_id === budget.id)
    if (isIncompleteBudget(budget) || budgetCosts.length === 0 || !budgetCosts.some((line) => line.amount_per_acre > 0) || budget.expected_yield_per_acre <= 0) fail('Add a positive yield and review your costs before setting a marketing plan.')
    if (hasBundledNonLandCosts(budgetCosts) && budgetCosts.some((line) => !isNonLandBundle(line) && line.category !== 'land')) fail('Remove the bundled non-land estimate before adding itemized costs.')
    if (profitGoalPerAcre < 0 || deliveryCostPerBushel < 0) fail('Profit goals and delivery costs cannot be negative.')
    const goal = boundedDecimal(profitGoalPerAcre, { precision: 14, scale: 2, label: 'the profit goal per acre' })
    const delivery = boundedDecimal(deliveryCostPerBushel, { precision: 12, scale: 4, label: 'the delivery cost per bushel' })
    const currentActive = workspace.budgets.find((item) => item.marketing_active && item.farm_id === farmId && item.crop_year === value.crop_year && item.commodity_id === value.commodity_id && item.operating_entity_id === value.operating_entity_id && item.enterprise_label === value.enterprise_label)?.id ?? null
    const replayed = currentActive === value.id && budget.marketing_active === true && budget.profit_goal_per_acre === goal && budget.delivery_cost_per_bushel === delivery
    if ((!replayed && currentActive !== expectedActiveBudgetId) || (!replayed && budget.updated_at !== expectedUpdatedAt)) fail('MARKETING_BUDGET_CHANGED')
    const saved = mapBudget(await this.dependencies.gateway.saveMarketingBudget(farmId, value.id, goal, delivery, expectedActiveBudgetId, expectedUpdatedAt, context))
    await this.dependencies.verifyOperationContext(context)
    if (saved.id !== value.id || saved.farm_id !== farmId || !saved.marketing_active || saved.profit_goal_per_acre !== goal || saved.delivery_cost_per_bushel !== delivery) fail('Farm Rx could not confirm this marketing budget saved.')
    return saved
  }

  async saveCostLine(value: BudgetCostLine) {
    const context = await this.dependencies.getOperationContext(); const farmId = await this.operationFarmId(context)
    const raw = await this.loadRaw(farmId)
    if (!raw.budgets.some((item) => item.id === value.budget_id)) fail('That budget changed before this cost line could be saved. Refresh and try again.')
    const existing = raw.cost_lines.find((line) => line.id === value.id)
    if (existing && existing.source_kind !== undefined && existing.source_kind !== 'manual') fail(SOURCED_COST_LINE_EDIT_MESSAGE)
    await this.saveCostLineOperation(manualCostLineWrite(mintCostLine(value, raw.cost_lines)), context)
  }
  async saveCostLineOperation(value: BudgetCostLineWrite, context: FarmOperationContext): Promise<BudgetCostLine> {
    const farmId = await this.operationFarmId(context)
    const raw = await this.loadRaw(farmId)
    const existing = raw.cost_lines.find((line) => line.id === value.id)
    if (existing && existing.source_kind !== undefined && existing.source_kind !== 'manual') fail(SOURCED_COST_LINE_EDIT_MESSAGE)
    const normalized = normalizeCostLineDecimals(manualCostLineWrite(value))
    if (!uuid.test(normalized.id) || !uuid.test(normalized.budget_id) || !normalized.name.trim() || normalized.amount_per_acre < 0 || !Number.isInteger(normalized.sort_order) || normalized.sort_order < 0) fail('Farm Rx could not save this cost line.')
    const budgetCosts = raw.cost_lines.filter((line) => line.budget_id === normalized.budget_id)
    if (!compatibleWithBundle(budgetCosts, normalized)) fail('Remove the bundled non-land estimate before adding itemized costs.')
    const saved = mapCostLine(await this.dependencies.gateway.upsertCostLine(farmId, normalized, context))
    if (saved.id !== normalized.id || saved.budget_id !== normalized.budget_id || saved.name !== normalized.name || saved.amount_per_acre !== normalized.amount_per_acre) fail('Farm Rx could not confirm this cost line saved.')
    const { sort_order: _sortOrder, ...publicLine } = saved
    return publicLine
  }
  async rawCostLines(): Promise<BudgetCostLineWrite[]> { const farmId = await this.dependencies.getFarmId(); return (await this.loadRaw(farmId)).cost_lines }

  async deleteCostLine(costLineId: string) { await this.deleteCostLineOperation(costLineId, await this.dependencies.getOperationContext()) }
  async deleteCostLineOperation(costLineId: string, context: FarmOperationContext): Promise<string> {
    const farmId = await this.operationFarmId(context)
    if (!uuid.test(costLineId)) fail('Farm Rx could not remove this cost line.')
    const deletedId = await this.dependencies.gateway.deleteCostLine(farmId, costLineId, context)
    if (typeof deletedId !== 'string' || deletedId !== costLineId) fail('Farm Rx could not confirm this cost line was removed.')
    return deletedId as string
  }

  private validateEquipmentSnapshotRequest(request: EquipmentCostSnapshotRequest) {
    if (!uuid.test(request.budget_id) || !uuid.test(request.equipment_id) || !uuid.test(request.line_id) || date(request.period_start) > date(request.period_end) || !Number.isFinite(request.allocation_acres) || request.allocation_acres <= 0) fail('Choose one budget, one machine, valid dates, and allocation acres greater than zero.')
  }
  async previewEquipmentCostSnapshot(request: EquipmentCostSnapshotRequest) { return this.previewEquipmentCostSnapshotOperation(request, await this.dependencies.getOperationContext()) }
  async previewEquipmentCostSnapshotOperation(request: EquipmentCostSnapshotRequest, context: FarmOperationContext): Promise<EquipmentCostSnapshotPreview> {
    this.validateEquipmentSnapshotRequest(request)
    const farmId = await this.operationFarmId(context); const raw = await this.loadRaw(farmId)
    if (!raw.budgets.some((item) => item.id === request.budget_id) || !raw.equipment.some((item) => item.id === request.equipment_id && item.farm_id === farmId)) fail('Choose a crop budget and machine from this farm.')
    const preview = mapSnapshotPreview(await this.dependencies.gateway.equipmentCostSnapshot(farmId, request, 'preview', context))
    if (preview.candidate.budget_id !== request.budget_id || preview.candidate.equipment_id !== request.equipment_id || preview.candidate.period_start !== request.period_start || preview.candidate.period_end !== request.period_end || Number(preview.candidate.allocation_acres) !== request.allocation_acres) fail('Farm Rx could not confirm the equipment cost preview.')
    return preview
  }
  async saveEquipmentCostSnapshot(request: EquipmentCostSnapshotRequest, action: 'insert' | 'replace') { await this.saveEquipmentCostSnapshotOperation(request, action, await this.dependencies.getOperationContext()) }
  async saveEquipmentCostSnapshotOperation(request: EquipmentCostSnapshotRequest, action: 'insert' | 'replace', context: FarmOperationContext): Promise<BudgetCostLine> {
    this.validateEquipmentSnapshotRequest(request)
    const expected = request.expected ?? fail('Review the current server service costs before saving this snapshot.')
    if (!Number.isFinite(Number(expected.total_source_amount)) || Number(expected.total_source_amount) <= 0 || !Number.isInteger(expected.included_row_count) || expected.included_row_count <= 0 || !Number.isInteger(expected.excluded_null_cost_count) || expected.excluded_null_cost_count < 0) fail('Review the current server service costs before saving this snapshot.')
    const farmId = await this.operationFarmId(context)
    const result = object(await this.dependencies.gateway.equipmentCostSnapshot(farmId, request, action, context)); const returnedAction = text(required(result, 'action'))
    if (!['insert', 'replace', 'kept'].includes(returnedAction)) fail('Farm Rx could not confirm the equipment cost snapshot.')
    const saved = mapCostLine(required(result, 'line'))
    if (saved.budget_id !== request.budget_id || saved.source_kind !== 'equipment' || saved.source_record_id !== request.equipment_id || saved.equipment_snapshot?.period_start !== request.period_start || saved.equipment_snapshot.period_end !== request.period_end || saved.equipment_snapshot.allocation_acres !== request.allocation_acres || saved.equipment_snapshot.total_source_amount !== Number(expected.total_source_amount) || saved.equipment_snapshot.included_row_count !== expected.included_row_count || saved.equipment_snapshot.excluded_null_cost_count !== expected.excluded_null_cost_count) fail('Farm Rx could not confirm the equipment cost snapshot.')
    const { sort_order: _sortOrder, ...publicLine } = saved
    return publicLine
  }

  async replaceMatrixSteps(budgetId: string, steps: ProfitabilityMatrixStep[]) { const context = await this.dependencies.getOperationContext(); const raw = await this.loadRaw(await this.operationFarmId(context)); await this.replaceMatrixStepsOperation(budgetId, steps, raw.matrix_steps.filter((step) => step.budget_id === budgetId), context) }
  async replaceMatrixStepsOperation(budgetId: string, steps: ProfitabilityMatrixStep[], expectedSteps: ProfitabilityMatrixStep[] | null | undefined, context: FarmOperationContext): Promise<ProfitabilityMatrixStep[]> {
    const farmId = await this.operationFarmId(context)
    if (!uuid.test(budgetId)) fail('Farm Rx could not save this matrix.')
    const normalized = steps.map((step) => normalizeMatrixStepDecimals({ ...step, budget_id: budgetId }))
    this.validateMatrix(normalized)
    const savedAll = (await this.dependencies.gateway.replaceMatrixSteps({ farmId, budgetId, steps: normalized, expectedSteps, context })).map(mapMatrixStep)
    const saved = savedAll.filter((step) => step.budget_id === budgetId)
    this.validateMatrix(saved)
    const key = (step: ProfitabilityMatrixStep) => `${step.id}|${step.axis}|${step.sort_order}|${step.value}`
    const expected = normalized.map(key).sort(); const actual = saved.map(key).sort()
    if (expected.length !== actual.length || expected.some((value, index) => value !== actual[index])) fail('Farm Rx could not confirm the matrix saved.')
    return saved
  }

  async saveAllocation(value: BudgetFieldAllocation) { await this.saveAllocationOperation(value, await this.dependencies.getOperationContext()) }
  async saveAllocationOperation(value: BudgetFieldAllocation, context: FarmOperationContext): Promise<BudgetFieldAllocation> {
    const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context); const raw = await this.loadRaw(farmId)
    const budgetRow = raw.budgets.find((item) => item.id === value.budget_id)
    const assignmentRow = fields.crop_assignments.find((item) => item.id === value.crop_assignment_id && item.farm_id === farmId)
    if (!budgetRow || !assignmentRow) fail('That field crop does not match this budget.')
    const confirmedBudget = budgetRow as NonNullable<typeof budgetRow>
    const assignment = assignmentRow as NonNullable<typeof assignmentRow>
    if (assignment.crop_year !== confirmedBudget.crop_year || assignment.commodity_id !== confirmedBudget.commodity_id) fail('That field crop does not match this budget.')
    const normalized = normalizeAllocationDecimals(value)
    if (!uuid.test(normalized.id) || normalized.allocated_acres <= 0) fail('Farm Rx could not save this field allocation.')
    if (normalized.allocated_acres > assignment.planted_acres) fail('Allocated acres cannot be more than planted acres.')
    if (raw.allocations.some((item) => item.id !== normalized.id && item.budget_id === normalized.budget_id && item.crop_assignment_id === normalized.crop_assignment_id)) fail('That field is already allocated to this budget.')
    const saved = mapAllocation(await this.dependencies.gateway.upsertAllocation(farmId, normalized, context))
    if (saved.id !== normalized.id || saved.budget_id !== normalized.budget_id || saved.crop_assignment_id !== normalized.crop_assignment_id || saved.allocated_acres !== normalized.allocated_acres ||
      saved.expected_yield_override !== normalized.expected_yield_override || saved.expected_price_override !== normalized.expected_price_override) fail('Farm Rx could not confirm this field allocation saved.')
    return saved
  }

  async deleteAllocation(allocationId: string) { await this.deleteAllocationOperation(allocationId, await this.dependencies.getOperationContext()) }
  async deleteAllocationOperation(allocationId: string, context: FarmOperationContext): Promise<string> {
    const farmId = await this.operationFarmId(context)
    if (!uuid.test(allocationId)) fail('Farm Rx could not remove this field allocation.')
    const deletedId = await this.dependencies.gateway.deleteAllocation(farmId, allocationId, context)
    if (typeof deletedId !== 'string' || deletedId !== allocationId) fail('Farm Rx could not confirm this field allocation was removed.')
    return deletedId as string
  }

  async copyBudget(sourceBudgetId: string, copy: CropBudget) {
    const context = await this.dependencies.getOperationContext(); const farmId = await this.operationFarmId(context)
    const raw = await this.loadRaw(farmId)
    const source = raw.budgets.find((item) => item.id === sourceBudgetId)
    if (!source || copy.farm_id !== farmId) fail('Choose a budget from this farm to copy.')
    // Equipment snapshots are tied to one machine and date range. Copying their
    // dollar amount as a manual line would erase that provenance and make stale
    // service costs look hand-entered. The copied budget can import a fresh snapshot.
    const costLines: BudgetCostLineWrite[] = raw.cost_lines
      .filter((line) => line.budget_id === sourceBudgetId && line.source_kind !== 'equipment')
      // A copied line is the farmer's own figure in the new budget: it does not inherit the source line's U of I provenance.
      .map((line, index) => manualCostLineWrite({ ...structuredClone(line), id: this.dependencies.createId(), budget_id: copy.id, sort_order: index, university_default_amount: null }))
    const matrixSteps: ProfitabilityMatrixStep[] = raw.matrix_steps.filter((step) => step.budget_id === sourceBudgetId).map((step) => ({ ...structuredClone(step), id: this.dependencies.createId(), budget_id: copy.id }))
    await this.copyBudgetOperation(sourceBudgetId, { ...copy, copied_from_budget_id: sourceBudgetId }, costLines, matrixSteps, context)
  }
  async copyBudgetOperation(sourceBudgetId: string, value: CropBudget, costLines: BudgetCostLineWrite[], matrixSteps: ProfitabilityMatrixStep[], context: FarmOperationContext): Promise<CropBudget> {
    const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context)
    const normalized: CropBudget = normalizeBudgetDecimals({ ...value, ...inactiveMarketingSettings, farm_id: farmId, copied_from_budget_id: sourceBudgetId })
    this.validateBudget(normalized, farmId, fields)
    if (!uuid.test(sourceBudgetId) || normalized.id === sourceBudgetId) fail('Farm Rx could not copy this budget.')
    const normalizedLines = costLines.map((line) => normalizeCostLineDecimals(manualCostLineWrite(line)))
    const normalizedSteps = matrixSteps.map(normalizeMatrixStepDecimals)
    for (const line of normalizedLines) if (line.budget_id !== normalized.id) fail('Farm Rx could not copy this budget.')
    for (const step of normalizedSteps) if (step.budget_id !== normalized.id) fail('Farm Rx could not copy this budget.')
    this.validateMatrix(normalizedSteps)
    const saved = mapBudget(await this.dependencies.gateway.copyBudget({ farmId, sourceId: sourceBudgetId, budget: normalized, costLines: normalizedLines, matrixSteps: normalizedSteps, context }))
    if (saved.id !== normalized.id || saved.copied_from_budget_id !== sourceBudgetId || saved.farm_id !== farmId || saved.crop_year !== normalized.crop_year || saved.commodity_id !== normalized.commodity_id || saved.operating_entity_id !== normalized.operating_entity_id || saved.enterprise_label !== normalized.enterprise_label) fail('Farm Rx could not confirm this budget was copied.')
    return saved
  }

  async getBreakeven(scope: PositionScope, _fields: FieldsData, production?: { bushels: number; acres: number | null }): Promise<number | null> {
    const workspace = await this.getWorkspace()
    return marketingBreakeven(workspace, scope, production)
  }
}
