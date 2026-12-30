import { inactiveMarketingSettings, marketingSettings } from './marketingBudget'
import type { FieldsData } from './fields'
import type { PositionScope } from './grain'
import type { BudgetCostLineWrite } from './ProfitabilityDataGateway'
import { defaultMatrixValues } from './profitabilityCalculations'
import { validateRevenueProtectionInputs } from './insuranceMath'
import { SOURCED_COST_LINE_EDIT_MESSAGE, type BudgetCostLine, type BudgetFieldAllocation, type CropBudget, type EquipmentCostSnapshotRequest, type InsuranceBudgetPatch, type ProfitabilityMatrixStep, type ProfitabilityRepository, type ProfitabilityWorkspace } from './profitability'
import { ProfitabilityWriteQueue, type ProfitabilityQueueEntryV1, profitabilityWriteQueueKey } from './profitabilityWriteQueue'
import { isTransportFailure } from './QueuedFieldsRepository'
import { manualCostLineWrite, mintCostLine, type ProfitabilityOperationWriter } from './SupabaseProfitabilityRepository'
import { setModuleSyncStatus } from './syncStatus'
import { readNeedsAttention } from './needsAttentionStore'
import { isFarmReplayContextChangedError, launchReplayInBackground, type StorageLike } from './writeQueue'
import { setSaveReceipt } from '../lib/saveReceipt'
import { SAVE_DURABILITY_UPDATE_MESSAGE } from './saveDurability'
import { captureWorkspaceCacheFence, financialCacheMaxAgeMs, readWorkspaceCache, WorkspaceMemoryChangedError, WorkspaceMemoryScope, writeWorkspaceCache, type WorkspaceMemoryGuard } from './workspaceCache'
import { queueTransaction } from './queueTransaction'
import { verifyFarmOperationContext, type FarmOperationContext } from './farmOperationContext'
import { captureQueuedOperationContext, verifyQueuedOperationContext, verifyQueuedReadContext } from './queuedOperationGuard'

type Context = { userId: string; farmId: string }
type Dependencies = { getContext: () => Promise<Context>; projectRef: string; storage: StorageLike; createId: () => string; clock: () => string; isOffline: () => boolean }
const blocked = 'Saved changes on this device need attention. Nothing was deleted.'; const offlineMessage = 'Your saved entries are waiting on this device. Connect to load your farm.'
function replace<T extends { id: string }>(rows: T[], value: T) { return rows.some((row) => row.id === value.id) ? rows.map((row) => row.id === value.id ? value : row) : [...rows, value] }
function overlayRawCostLines(raw: BudgetCostLineWrite[], entries: ProfitabilityQueueEntryV1[]): BudgetCostLineWrite[] {
  let next = raw
  for (const entry of entries) {
    if (entry.kind === 'saveCostLine') next = next.some((line) => line.id === entry.row.id) ? next.map((line) => line.id === entry.row.id ? entry.row : line) : [...next, entry.row]
    else if (entry.kind === 'deleteCostLine') next = next.filter((line) => line.id !== entry.id)
    else if (entry.kind === 'copyBudget') next = [...next, ...entry.costLines]
  }
  return next
}

export class QueuedProfitabilityRepository implements ProfitabilityRepository {
  private workspace: ProfitabilityWorkspace | null = null
  private rawCostLineCache: BudgetCostLineWrite[] = []
  private readonly memoryScope = new WorkspaceMemoryScope()
  constructor(private readonly writer: ProfitabilityRepository & ProfitabilityOperationWriter, private readonly dependencies: Dependencies) {}
  async getSnapshot(operationContext: FarmOperationContext) {
    const context = { userId: operationContext.userId, farmId: operationContext.farmId }
    const verifyRead = () => verifyQueuedReadContext(this.dependencies, operationContext)
    await verifyRead()
    if (!this.writer.getSnapshot) throw new Error('Profitability does not expose a side-effect-free snapshot.')
    const queue = new ProfitabilityWriteQueue(this.dependencies.storage, profitabilityWriteQueueKey(this.dependencies.projectRef, context.userId, context.farmId))
    if (queue.read().entries.length) throw new Error('Let pending budget changes sync before reviewing current marketing prices.')
    const snapshot = await this.writer.getSnapshot(operationContext)
    await verifyRead()
    if (snapshot.source !== 'live' || snapshot.data.fields.farm.id !== context.farmId) throw new Error('Profitability could not verify the current farm budget.')
    if (queue.read().entries.length) throw new Error('Let pending budget changes sync before reviewing current marketing prices.')
    await verifyRead()
    return snapshot
  }
  private async contextAndQueue() { const operationContext = await captureQueuedOperationContext(this.dependencies); const context = { userId: operationContext.userId, farmId: operationContext.farmId }; const queue = new ProfitabilityWriteQueue(this.dependencies.storage, profitabilityWriteQueueKey(this.dependencies.projectRef, context.userId, context.farmId)); const memoryGuard = this.memoryScope.enter(this.dependencies.storage, { projectRef: this.dependencies.projectRef, ...context, module: 'profitability' }, () => { this.workspace = null; this.rawCostLineCache = [] }); return { context, operationContext, queue, memoryGuard } }
  async getNeedsAttentionQueueKey() { return (await this.contextAndQueue()).queue.key }
  async getInsuranceDraftContext() { const { context } = await this.contextAndQueue(); return { projectRef: this.dependencies.projectRef, ...context } }
  private async locked<T>(queue: ProfitabilityWriteQueue, task: (verify: () => void) => Promise<T>) { return queueTransaction(queue.key, this.dependencies.storage, this.dependencies.createId, task) }
  async inspectAndReplay() { await this.replayCurrent() }
  async getSaveDurabilityCapability() { return this.writer.getSaveDurabilityCapability() }
  async getWorkspace(): Promise<ProfitabilityWorkspace> {
    const { context, operationContext, queue, memoryGuard } = await this.contextAndQueue()
    const verifyRead = () => verifyQueuedReadContext(this.dependencies, operationContext)
    const cacheScope = { projectRef: this.dependencies.projectRef, ...context, module: 'profitability' }
    try {
      const cacheFence = captureWorkspaceCacheFence(cacheScope)
      const workspace = await this.writer.getWorkspace(); await verifyRead()
      this.memoryScope.verify(this.dependencies.storage, memoryGuard)
      let rawCostLines: BudgetCostLineWrite[] = []
      try { rawCostLines = await this.writer.rawCostLines(); await verifyRead(); this.memoryScope.verify(this.dependencies.storage, memoryGuard) }
      catch (error) { await verifyRead(); if (error instanceof WorkspaceMemoryChangedError) throw error; /* best-effort cache refresh; an empty auxiliary cache is safe */ }
      this.memoryScope.verify(this.dependencies.storage, memoryGuard)
      this.workspace = workspace
      this.rawCostLineCache = rawCostLines
      await writeWorkspaceCache(cacheScope, { workspace, rawCostLines }, cacheFence); await verifyRead()
      this.memoryScope.verify(this.dependencies.storage, memoryGuard)
      const result = await this.locked(queue, () => { this.memoryScope.verify(this.dependencies.storage, memoryGuard); return Promise.resolve(this.overlay(workspace, queue.read().entries)) })
      await verifyRead(); this.memoryScope.verify(this.dependencies.storage, memoryGuard)
      return result
    } catch (error) {
      await verifyRead()
      const entries = await this.locked(queue, () => Promise.resolve(queue.read().entries)); await verifyRead()
      if (!this.workspace && isTransportFailure(error, this.dependencies.isOffline())) { const cached = await readWorkspaceCache<{ workspace: ProfitabilityWorkspace; rawCostLines: BudgetCostLineWrite[] }>(cacheScope, financialCacheMaxAgeMs); await verifyRead(); this.memoryScope.verify(this.dependencies.storage, memoryGuard); if (cached) { this.workspace = cached.data.workspace; this.rawCostLineCache = cached.data.rawCostLines } }
      if (this.workspace && isTransportFailure(error, this.dependencies.isOffline())) { await verifyRead(); this.memoryScope.verify(this.dependencies.storage, memoryGuard); return this.overlay(this.workspace, entries) }
      if (!this.workspace && entries.length && isTransportFailure(error, this.dependencies.isOffline())) throw new Error(offlineMessage)
      throw error
    }
  }
  private async currentWorkspace(): Promise<ProfitabilityWorkspace> { if (this.workspace) { const { queue, memoryGuard } = await this.contextAndQueue(); const workspace = this.workspace; const result = await this.locked(queue, () => { this.memoryScope.verify(this.dependencies.storage, memoryGuard); return Promise.resolve(this.overlay(workspace, queue.read().entries)) }); this.memoryScope.verify(this.dependencies.storage, memoryGuard); return result } return this.getWorkspace() }
  private async effectiveRawCostLines(): Promise<BudgetCostLineWrite[]> { const { queue, memoryGuard } = await this.contextAndQueue(); const raw = this.rawCostLineCache; const entries = await this.locked(queue, () => { this.memoryScope.verify(this.dependencies.storage, memoryGuard); return Promise.resolve(queue.read().entries) }); this.memoryScope.verify(this.dependencies.storage, memoryGuard); return overlayRawCostLines(raw, entries) }
  private queuedBase(kind: ProfitabilityQueueEntryV1['kind'], context: Context) { return { version: 1 as const, module: 'profitability' as const, kind, operationId: this.dependencies.createId(), userId: context.userId, farmId: context.farmId, enqueuedAt: this.dependencies.clock() } }
  private async write(entry: ProfitabilityQueueEntryV1, operationContext: FarmOperationContext, memoryGuard: WorkspaceMemoryGuard) {
    await this.verifyDirect(entry, operationContext, memoryGuard)
    switch (entry.kind) {
      case 'createBudget': return this.writer.createBudgetOperation(entry.row, entry.priceSteps, entry.yieldSteps, operationContext)
      case 'saveBudget': return this.writer.saveBudgetOperation(entry.row, operationContext)
      case 'saveCostLine': return this.writer.saveCostLineOperation(entry.row, operationContext)
      case 'deleteCostLine': return this.writer.deleteCostLineOperation(entry.id, operationContext)
      case 'replaceMatrixSteps': if ('legacyUnknownSnapshot' in entry) throw new Error('LEGACY_MATRIX_UNKNOWN_SNAPSHOT'); return this.writer.replaceMatrixStepsOperation(entry.budgetId, entry.steps, entry.expectedSteps, operationContext)
      case 'saveAllocation': return this.writer.saveAllocationOperation(entry.row, operationContext)
      case 'deleteAllocation': return this.writer.deleteAllocationOperation(entry.id, operationContext)
      case 'copyBudget': return { budget: await this.writer.copyBudgetOperation(entry.sourceBudgetId, entry.budget, entry.costLines, entry.matrixSteps, operationContext) }
    }
  }
  private async verifyDirect(context: Context, operationContext: FarmOperationContext, memoryGuard: WorkspaceMemoryGuard) { verifyFarmOperationContext(this.dependencies.storage, operationContext, memoryGuard.fence); this.memoryScope.verify(this.dependencies.storage, memoryGuard); const current = await this.dependencies.getContext(); if (current.userId !== context.userId || current.farmId !== context.farmId || operationContext.userId !== context.userId || operationContext.farmId !== context.farmId) throw new Error(blocked); verifyFarmOperationContext(this.dependencies.storage, operationContext, memoryGuard.fence); this.memoryScope.verify(this.dependencies.storage, memoryGuard) }
  private async verifyOperation(entry: ProfitabilityQueueEntryV1, operationContext: FarmOperationContext, memoryGuard: WorkspaceMemoryGuard) { await this.verifyDirect(entry, operationContext, memoryGuard) }
  private mutableKey(entry: ProfitabilityQueueEntryV1) { return ['saveBudget', 'saveCostLine', 'saveAllocation'].includes(entry.kind) && 'row' in entry ? `${entry.kind}:${entry.row.id}` : null }
  private rebase(entry: ProfitabilityQueueEntryV1, versions: Map<string, string>): ProfitabilityQueueEntryV1 { const key = this.mutableKey(entry); if (!key || !versions.has(key) || !('row' in entry)) return entry; return { ...entry, row: { ...entry.row, updated_at: versions.get(key)! } } as ProfitabilityQueueEntryV1 }
  private syncOrParked(queue: ProfitabilityWriteQueue) { const parked = readNeedsAttention(this.dependencies.storage, queue.key).length; setModuleSyncStatus('profitability', parked ? { kind: 'blocked', pending: parked, message: `${parked} saves need attention.` } : { kind: 'synced', pending: 0 }) }
  private receiptId(entry: ProfitabilityQueueEntryV1) { if (entry.kind === 'createBudget' || entry.kind === 'saveBudget') return entry.row.id; if (entry.kind === 'copyBudget') return entry.budget.id; if (entry.kind === 'saveCostLine' || entry.kind === 'saveAllocation') return entry.row.id; return entry.kind === 'replaceMatrixSteps' ? entry.budgetId : entry.id }
  private async save(entry: ProfitabilityQueueEntryV1, operationContext: FarmOperationContext): Promise<'saved' | 'queued offline'> { const { context, queue, memoryGuard } = await this.contextAndQueue(); if (entry.userId !== context.userId || entry.farmId !== context.farmId) throw new Error(blocked); await this.verifyOperation(entry, operationContext, memoryGuard); const receiptId = this.receiptId(entry); setSaveReceipt(receiptId, 'saving'); const disposition = await this.locked(queue, async (verify) => { verify(); const enqueue = async () => { verify(); await this.verifyOperation(entry, operationContext, memoryGuard); const next = queue.append(entry); setModuleSyncStatus('profitability', { kind: 'pending', pending: next.entries.length }); if (this.workspace) { this.memoryScope.verify(this.dependencies.storage, memoryGuard); this.workspace = this.overlay(this.workspace, next.entries) } setSaveReceipt(receiptId, 'queued offline'); return 'queued offline' as const }; await this.verifyOperation(entry, operationContext, memoryGuard); if (queue.read().entries.length || this.dependencies.isOffline()) return enqueue(); try { await this.write(entry, operationContext, memoryGuard); verify(); await this.verifyOperation(entry, operationContext, memoryGuard); this.syncOrParked(queue); setSaveReceipt(receiptId, 'saved'); return 'saved' as const } catch (error) { await this.verifyOperation(entry, operationContext, memoryGuard); if (isTransportFailure(error, this.dependencies.isOffline())) return enqueue(); setSaveReceipt(receiptId, 'needs attention'); throw error } }); launchReplayInBackground(() => this.replayCurrent()); return disposition }

  async createBudget(value: CropBudget) {
    const { context, memoryGuard } = await this.contextAndQueue()
    const normalized: CropBudget = { ...value, ...inactiveMarketingSettings, farm_id: context.farmId, copied_from_budget_id: null }
    this.validateInsurance(normalized)
    const { priceValues, yieldValues } = defaultMatrixValues(normalized)
    const priceSteps: ProfitabilityMatrixStep[] = priceValues.map((amount, index) => ({ id: this.dependencies.createId(), budget_id: normalized.id, axis: 'price', value: amount, sort_order: index }))
    const yieldSteps: ProfitabilityMatrixStep[] = yieldValues.map((amount, index) => ({ id: this.dependencies.createId(), budget_id: normalized.id, axis: 'yield', value: amount, sort_order: index }))
    return this.save({ ...this.queuedBase('createBudget', context), kind: 'createBudget', row: normalized, priceSteps, yieldSteps }, memoryGuard.fence)
  }
  async saveBudget(value: CropBudget) { const { context, memoryGuard } = await this.contextAndQueue(); const row = { ...value, farm_id: context.farmId }; this.validateInsurance(row); return this.save({ ...this.queuedBase('saveBudget', context), kind: 'saveBudget', row }, memoryGuard.fence) }
  /** Insurance uses a focused SQL UPDATE, so a delayed card cannot replay stale price/yield values. */
  async saveBudgetInsurance(budgetId: string, patch: InsuranceBudgetPatch, expectedUpdatedAt?: string | null) { if (this.dependencies.isOffline()) throw new Error('Insurance changes need a connection before they can be confirmed.'); const { context, memoryGuard } = await this.contextAndQueue(); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); await this.writer.saveBudgetInsuranceOperation(budgetId, patch, expectedUpdatedAt, memoryGuard.fence); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); return 'saved' as const }
  async saveCostLine(value: BudgetCostLine) {
    const { context, memoryGuard } = await this.contextAndQueue()
    if (!this.workspace) { try { await this.getWorkspace() } catch (error) { if (isFarmReplayContextChangedError(error)) throw error /* offline with nothing cached yet is handled by mintCostLine below */ } }
    const raw = await this.effectiveRawCostLines()
    const existing = raw.find((line) => line.id === value.id)
    if (existing && existing.source_kind !== undefined && existing.source_kind !== 'manual') throw new Error(SOURCED_COST_LINE_EDIT_MESSAGE)
    const minted = manualCostLineWrite(mintCostLine(value, raw))
    const disposition = await this.save({ ...this.queuedBase('saveCostLine', context), kind: 'saveCostLine', row: minted }, memoryGuard.fence)
    // Keep the raw cache current so back-to-back saves (coach "Add typical lines",
    // university-budget seeding) mint distinct sort_orders: a flushed online write leaves
    // the queue immediately, so without this the next mint reuses its sort_order and the
    // database's unique (budget_id, sort_order) rejects it.
    this.memoryScope.verify(this.dependencies.storage, memoryGuard)
    this.rawCostLineCache = this.rawCostLineCache.some((line) => line.id === minted.id) ? this.rawCostLineCache.map((line) => line.id === minted.id ? minted : line) : [...this.rawCostLineCache, minted]
    return disposition
  }
  async deleteCostLine(id: string) { const { context, memoryGuard } = await this.contextAndQueue(); return this.save({ ...this.queuedBase('deleteCostLine', context), kind: 'deleteCostLine', id }, memoryGuard.fence) }
  private async equipmentSnapshotReady() {
    if (this.dependencies.isOffline()) throw new Error('Connect before reviewing current equipment service costs.')
    const { context, queue, memoryGuard } = await this.contextAndQueue()
    await this.verifyDirect(context, memoryGuard.fence, memoryGuard)
    const pending = await this.locked(queue, () => Promise.resolve(queue.read().entries.length))
    if (pending) throw new Error('Let your pending Profitability saves sync before importing equipment service costs.')
    return { context, memoryGuard }
  }
  async previewEquipmentCostSnapshot(request: EquipmentCostSnapshotRequest) {
    const { context, memoryGuard } = await this.equipmentSnapshotReady()
    const preview = await this.writer.previewEquipmentCostSnapshotOperation(request, memoryGuard.fence)
    await this.verifyDirect(context, memoryGuard.fence, memoryGuard)
    return preview
  }
  async saveEquipmentCostSnapshot(request: EquipmentCostSnapshotRequest, action: 'insert' | 'replace') {
    const { context, memoryGuard } = await this.equipmentSnapshotReady(); setSaveReceipt(request.line_id, 'saving')
    try {
      await this.writer.saveEquipmentCostSnapshotOperation(request, action, memoryGuard.fence)
      await this.verifyDirect(context, memoryGuard.fence, memoryGuard); setSaveReceipt(request.line_id, 'saved'); this.workspace = null; this.rawCostLineCache = []
      return 'saved' as const
    } catch (error) { setSaveReceipt(request.line_id, 'needs attention'); throw error }
  }
  async replaceMatrixSteps(budgetId: string, steps: ProfitabilityMatrixStep[]) { const { context, memoryGuard } = await this.contextAndQueue(); const workspace = await this.currentWorkspace(); const expectedSteps = workspace.matrix_steps.filter((step) => step.budget_id === budgetId); return this.save({ ...this.queuedBase('replaceMatrixSteps', context), kind: 'replaceMatrixSteps', budgetId, steps: steps.map((step) => ({ ...step, budget_id: budgetId })), expectedSteps }, memoryGuard.fence) }
  async saveAllocation(value: BudgetFieldAllocation) { const { context, memoryGuard } = await this.contextAndQueue(); return this.save({ ...this.queuedBase('saveAllocation', context), kind: 'saveAllocation', row: value }, memoryGuard.fence) }
  async deleteAllocation(id: string) { const { context, memoryGuard } = await this.contextAndQueue(); return this.save({ ...this.queuedBase('deleteAllocation', context), kind: 'deleteAllocation', id }, memoryGuard.fence) }
  async copyBudget(sourceBudgetId: string, copy: CropBudget) {
    const { context, memoryGuard } = await this.contextAndQueue()
    const workspace = await this.currentWorkspace()
    if (!workspace.budgets.some((item) => item.id === sourceBudgetId)) throw new Error('Choose a budget from this farm to copy.')
    // A copied budget must not disguise a dated equipment snapshot as a manual cost.
    // The farmer can import current service costs into the new budget explicitly.
    const costLines: BudgetCostLineWrite[] = workspace.cost_lines
      .filter((line) => line.budget_id === sourceBudgetId && line.source_kind !== 'equipment')
      // A copied line is the farmer's own figure in the new budget: it does not inherit the source line's U of I provenance.
      .map((line, index) => manualCostLineWrite({ ...structuredClone(line), id: this.dependencies.createId(), budget_id: copy.id, sort_order: index, university_default_amount: null }))
    const matrixSteps: ProfitabilityMatrixStep[] = workspace.matrix_steps.filter((step) => step.budget_id === sourceBudgetId).map((step) => ({ ...structuredClone(step), id: this.dependencies.createId(), budget_id: copy.id }))
    const normalizedCopy: CropBudget = { ...copy, ...inactiveMarketingSettings, farm_id: context.farmId, copied_from_budget_id: sourceBudgetId }
    this.validateInsurance(normalizedCopy)
    return this.save({ ...this.queuedBase('copyBudget', context), kind: 'copyBudget', sourceBudgetId, budget: normalizedCopy, costLines, matrixSteps }, memoryGuard.fence)
  }
  async saveMarketingBudget(budget: CropBudget, profitGoalPerAcre: number, deliveryCostPerBushel: number, expectedActiveBudgetId: string | null, expectedUpdatedAt: string) {
    if (this.dependencies.isOffline()) throw new Error('MARKETING_BUDGET_CONNECT_REQUIRED')
    const { context, operationContext, queue, memoryGuard } = await this.contextAndQueue()
    await this.verifyDirect(context, operationContext, memoryGuard)
    const pending = await this.locked(queue, () => Promise.resolve(queue.read().entries.length))
    if (pending) throw new Error('MARKETING_BUDGET_SYNC_REQUIRED')
    setSaveReceipt(budget.id, 'saving')
    try {
      const saved = await this.writer.saveMarketingBudgetOperation(budget, profitGoalPerAcre, deliveryCostPerBushel, expectedActiveBudgetId, expectedUpdatedAt, operationContext)
      await this.verifyDirect(context, operationContext, memoryGuard)
      this.workspace = null
      this.rawCostLineCache = []
      this.syncOrParked(queue)
      setSaveReceipt(saved.id, 'saved')
      return 'saved' as const
    } catch (error) {
      setSaveReceipt(budget.id, 'needs attention')
      throw error
    }
  }
  async getBreakeven(scope: PositionScope, fields: FieldsData, production?: { bushels: number; acres: number | null }): Promise<number | null> { return this.writer.getBreakeven(scope, fields, production) }

  private validateInsurance(budget: CropBudget) { const errors = validateRevenueProtectionInputs(budget); if (errors.length) throw new Error(errors[0]) }

  private overlay(workspace: ProfitabilityWorkspace, entries: ProfitabilityQueueEntryV1[]): ProfitabilityWorkspace {
    let next = structuredClone(workspace)
    for (const entry of entries) {
      if (entry.kind === 'createBudget') { next.budgets = replace(next.budgets, entry.row); next.matrix_steps = [...next.matrix_steps.filter((step) => step.budget_id !== entry.row.id), ...entry.priceSteps, ...entry.yieldSteps] }
      else if (entry.kind === 'saveBudget') {
        const current = next.budgets.find(budget => budget.id === entry.row.id)
        next.budgets = replace(next.budgets, { ...entry.row, ...marketingSettings(current) })
      }
      else if (entry.kind === 'saveCostLine') { const { sort_order: _sortOrder, ...publicLine } = entry.row; next.cost_lines = replace(next.cost_lines, publicLine) }
      else if (entry.kind === 'deleteCostLine') next.cost_lines = next.cost_lines.filter((line) => line.id !== entry.id)
      else if (entry.kind === 'replaceMatrixSteps') next.matrix_steps = [...next.matrix_steps.filter((step) => step.budget_id !== entry.budgetId), ...entry.steps]
      else if (entry.kind === 'saveAllocation') next.allocations = replace(next.allocations, entry.row)
      else if (entry.kind === 'deleteAllocation') next.allocations = next.allocations.filter((row) => row.id !== entry.id)
      else if (entry.kind === 'copyBudget') { next.budgets = replace(next.budgets, entry.budget); next.cost_lines = [...next.cost_lines, ...entry.costLines.map(({ sort_order: _sortOrder, ...rest }) => rest)]; next.matrix_steps = [...next.matrix_steps, ...entry.matrixSteps] }
    }
    return next
  }
  async replayCurrent() {
    let source: Awaited<ReturnType<QueuedProfitabilityRepository['contextAndQueue']>>
    try { source = await this.contextAndQueue() } catch (error) { if (isFarmReplayContextChangedError(error)) throw error; return }
    const { context, operationContext, queue, memoryGuard } = source
    try {
      await this.locked(queue, async (verify) => {
        await verifyQueuedOperationContext(this.dependencies, operationContext, context)
        verify()
        this.memoryScope.verify(this.dependencies.storage, memoryGuard)
        let envelope = queue.read()
        if (!envelope.entries.length) { const parked = readNeedsAttention(this.dependencies.storage, queue.key).length; setModuleSyncStatus('profitability', parked ? { kind: 'blocked', pending: parked, message: `${parked} saves need attention.` } : { kind: 'synced', pending: 0 }); return }
        if (this.dependencies.isOffline()) { setModuleSyncStatus('profitability', { kind: 'pending', pending: envelope.entries.length }); return }
        const versions = new Map<string, string>()
        while (envelope.entries.length) {
          const head = envelope.entries[0]
          if (head.userId !== context.userId || head.farmId !== context.farmId) throw new Error(blocked)
          await this.verifyOperation(head, memoryGuard.fence, memoryGuard)
          setModuleSyncStatus('profitability', { kind: 'syncing', pending: envelope.entries.length })
          try {
            const saved = await this.write(this.rebase(head, versions), memoryGuard.fence, memoryGuard)
            const key = this.mutableKey(head)
            if (key && saved && typeof saved === 'object' && 'updated_at' in saved) versions.set(key, saved.updated_at)
            verify()
            await this.verifyOperation(head, memoryGuard.fence, memoryGuard)
            const created = saved && typeof saved === 'object' && 'budget' in saved ? saved.budget : undefined
            envelope = queue.removeConfirmedHead(head.operationId, created)
          }
          catch (error) {
            await this.verifyOperation(head, memoryGuard.fence, memoryGuard)
            if (isTransportFailure(error, this.dependencies.isOffline())) { setModuleSyncStatus('profitability', { kind: 'pending', pending: envelope.entries.length }); return }
            const updateRequired = error instanceof Error && error.message === SAVE_DURABILITY_UPDATE_MESSAGE
            envelope = queue.parkHead(head.operationId, updateRequired ? SAVE_DURABILITY_UPDATE_MESSAGE : ('legacyUnknownSnapshot' in head ? 'This older matrix save needs attention because its original matrix snapshot is unknown. Review it after the database update.' : 'This save needs attention before it can be retried.'), updateRequired ? 'database_update_required' : undefined); continue
          }
        }
        const parked = readNeedsAttention(this.dependencies.storage, queue.key).length; setModuleSyncStatus('profitability', parked ? { kind: 'blocked', pending: parked, message: `${parked} saves need attention.` } : { kind: 'synced', pending: 0 })
      })
    } catch (error) { if (isFarmReplayContextChangedError(error)) throw error; setModuleSyncStatus('profitability', { kind: 'blocked', pending: 0, message: blocked }) }
  }
}
