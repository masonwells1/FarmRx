import { FILLED_OFFER_DELETE_MESSAGE } from './firmOffers'
import type { BinTransaction, CashBid, FirmOffer, GrainAlertSettings, GrainBin, GrainCarryGrid, GrainCarrySettings, GrainContract, GrainContractCorrection, GrainContractDelivery, GrainLoadDraft, GrainRepository, GrainSaleLimit, GrainWorkspace, MarketingAlertRule, MarketingPlanSettings, MarketingPlanTarget, PositionScope, ProductionEstimate } from './grain'
import type { MarketingPlanSettingValues } from './marketingPlanSettings'
import { sameScope } from './grain'
import { withElevatorCost } from './elevatorCosts'
import type { GrainOperationWriter } from './SupabaseGrainRepository'
import { isTransportFailure } from './QueuedFieldsRepository'
import { setModuleSyncStatus } from './syncStatus'
import { normalizeGrainCarryGrid, normalizeGrainCarrySettings, normalizeGrainSaleLimit } from './grainSettings'
import { FarmReplayContextChangedError, isFarmReplayContextChangedError, launchReplayInBackground, type StorageLike } from './writeQueue'
import { GrainWriteQueue, type GrainQueueEntryV1, grainWriteQueueKey } from './grainWriteQueue'
import { setSaveReceipt } from '../lib/saveReceipt'
import { readNeedsAttention } from './needsAttentionStore'
import { captureWorkspaceCacheFence, financialCacheMaxAgeMs, readWorkspaceCache, readWorkspaceCachePure, WorkspaceCacheExpiredError, WorkspaceMemoryScope, writeWorkspaceCache, type WorkspaceMemoryGuard } from './workspaceCache'
import { queueTransaction } from './queueTransaction'
import { captureFarmOperationContext, verifyFarmOperationContext, type FarmOperationContext } from './farmOperationContext'
import type { ReadOnlySnapshot } from './fields'
import { captureQueuedOperationContext, verifyQueuedOperationContext, verifyQueuedReadContext } from './queuedOperationGuard'

type Context = { userId: string; farmId: string }
type Dependencies = { getContext: () => Promise<Context>; projectRef: string; storage: StorageLike; createId: () => string; clock: () => string; isOffline: () => boolean }
const blocked = 'Saved changes on this device need attention. Nothing was deleted.'; const contextChanged = 'The signed-in account or selected farm changed before this operation could finish.'; const offlineMessage = 'Your saved entries are waiting on this device. Connect to load your farm.'

export class QueuedGrainRepository implements GrainRepository {
  private workspace: GrainWorkspace | null = null
  private readonly memoryScope = new WorkspaceMemoryScope()
  constructor(private readonly writer: GrainRepository & GrainOperationWriter, private readonly dependencies: Dependencies) {}
  /** Pure read for projections such as Today: the caller's published context is verified around every boundary, the live snapshot
   * (or, only on a transport failure, the read-only financial cache) is overlaid with this device's queued grain entries, and
   * nothing is resolved, replayed, or written. */
  async getSnapshot(operationContext: FarmOperationContext): Promise<ReadOnlySnapshot<GrainWorkspace>> {
    const context = { userId: operationContext.userId, farmId: operationContext.farmId }
    const verifyRead = () => verifyFarmOperationContext(this.dependencies.storage, operationContext, captureFarmOperationContext(this.dependencies.storage, this.dependencies.projectRef, context))
    verifyRead()
    if (!this.writer.getSnapshot) throw new Error('Grain does not expose a side-effect-free snapshot.')
    const queue = new GrainWriteQueue(this.dependencies.storage, grainWriteQueueKey(this.dependencies.projectRef, context.userId, context.farmId))
    const entries = () => { const values = queue.read().entries; if (values.some((entry) => entry.userId !== context.userId || entry.farmId !== context.farmId)) throw new Error(blocked); return values }
    try {
      const snapshot = await this.writer.getSnapshot(operationContext); verifyRead()
      if (snapshot.source !== 'live') throw new WorkspaceCacheExpiredError()
      const data = this.overlay(snapshot.data, entries()); verifyRead()
      return { data, source: 'live', capturedAt: snapshot.capturedAt }
    } catch (error) {
      verifyRead()
      if (!isTransportFailure(error, this.dependencies.isOffline())) throw error
      const cached = await readWorkspaceCachePure<GrainWorkspace>({ projectRef: this.dependencies.projectRef, ...context, module: 'grain' }, operationContext, financialCacheMaxAgeMs, this.dependencies.storage); verifyRead()
      if (!cached) throw error
      const data = this.overlay(cached.data, entries()); verifyRead()
      return { data, source: 'offline', capturedAt: cached.capturedAt }
    }
  }
  private async contextAndQueue() { const operationContext = await captureQueuedOperationContext(this.dependencies); const context = { userId: operationContext.userId, farmId: operationContext.farmId }; const queue = new GrainWriteQueue(this.dependencies.storage, grainWriteQueueKey(this.dependencies.projectRef, context.userId, context.farmId)); const memoryGuard = this.memoryScope.enter(this.dependencies.storage, { projectRef: this.dependencies.projectRef, ...context, module: 'grain' }, () => { this.workspace = null }); return { context, operationContext, queue, memoryGuard } }
  async getNeedsAttentionQueueKey() { return (await this.contextAndQueue()).queue.key }
  private async locked<T>(queue: GrainWriteQueue, task: (verify: () => void) => Promise<T>) { return queueTransaction(queue.key, this.dependencies.storage, this.dependencies.createId, task) }
  async inspectAndReplay() { await this.replayCurrent() }
  async getData(): Promise<GrainWorkspace> {
    const { context, operationContext, queue, memoryGuard } = await this.contextAndQueue(); const verifyRead = () => verifyQueuedReadContext(this.dependencies, operationContext); const cacheScope = { projectRef: this.dependencies.projectRef, ...context, module: 'grain' }
    try {
      const cacheFence = captureWorkspaceCacheFence(cacheScope)
      const workspace = await this.writer.getData(); await verifyRead(); this.memoryScope.verify(this.dependencies.storage, memoryGuard)
      this.workspace = workspace
      await writeWorkspaceCache(cacheScope, workspace, cacheFence); await verifyRead(); this.memoryScope.verify(this.dependencies.storage, memoryGuard)
      const result = await this.locked(queue, () => { this.memoryScope.verify(this.dependencies.storage, memoryGuard); return Promise.resolve(this.overlay(workspace, queue.read().entries)) })
      await verifyRead(); this.memoryScope.verify(this.dependencies.storage, memoryGuard); return result
    } catch (error) {
      await verifyRead()
      const entries = await this.locked(queue, () => Promise.resolve(queue.read().entries)); await verifyRead()
      if (!this.workspace && isTransportFailure(error, this.dependencies.isOffline())) { const cached = await readWorkspaceCache<GrainWorkspace>(cacheScope, financialCacheMaxAgeMs); await verifyRead(); this.memoryScope.verify(this.dependencies.storage, memoryGuard); if (cached) this.workspace = cached.data }
      if (this.workspace && isTransportFailure(error, this.dependencies.isOffline())) { await verifyRead(); this.memoryScope.verify(this.dependencies.storage, memoryGuard); return this.overlay(this.workspace, entries) }
      if (!this.workspace && entries.length && isTransportFailure(error, this.dependencies.isOffline())) throw new Error(offlineMessage)
      throw error
    }
  }
  private queued<T>(kind: GrainQueueEntryV1['kind'], value: T, context: Context): GrainQueueEntryV1 { const common = { version: 1 as const, module: 'grain' as const, kind, operationId: this.dependencies.createId(), userId: context.userId, farmId: context.farmId, enqueuedAt: this.dependencies.clock() }; if (kind === 'replaceMarketingPlan') { const { scope, targets } = value as { scope: PositionScope; targets: MarketingPlanTarget[] }; return { ...common, kind, scope: { ...scope, farm_id: context.farmId }, targets: targets.map((target) => ({ ...target, farm_id: context.farmId })) } } if (kind === 'deleteMarketingAlertRule' || kind === 'deleteFirmOffer') return { ...common, kind, id: value as string } as GrainQueueEntryV1; return { ...common, kind, row: { ...(value as object), farm_id: context.farmId } } as GrainQueueEntryV1 }
  private async write(entry: GrainQueueEntryV1, operationContext: FarmOperationContext, memoryGuard: WorkspaceMemoryGuard) { await this.verifyDirect(entry, operationContext, memoryGuard); switch (entry.kind) { case 'saveProductionEstimate': return this.writer.saveProductionEstimateOperation(entry.row, operationContext); case 'saveContract': return this.writer.saveContractOperation(entry.row, operationContext); case 'replaceMarketingPlan': return this.writer.replaceMarketingPlanOperation(entry.scope, entry.targets, operationContext); case 'saveCashBid': return this.writer.saveCashBidOperation(entry.row, operationContext); case 'saveMarketingAlertRule': return this.writer.saveMarketingAlertRuleOperation(entry.row, operationContext); case 'deleteMarketingAlertRule': return this.writer.deleteMarketingAlertRuleOperation(entry.id, operationContext); case 'saveFirmOffer': return this.writer.saveFirmOfferOperation(entry.row, operationContext); case 'deleteFirmOffer': return this.writer.deleteFirmOfferOperation(entry.id, operationContext); case 'upsertGrainBin': return this.writer.upsertGrainBinOperation(entry.row, operationContext); case 'appendBinTransaction': return this.writer.appendBinTransactionOperation(entry.row, operationContext); case 'saveGrainAlertSettings': return this.writer.saveGrainAlertSettingsOperation(entry.row, operationContext); case 'saveGrainSaleLimit': return this.writer.saveGrainSaleLimitOperation(entry.row, operationContext); case 'saveGrainCarrySettings': return this.writer.saveGrainCarrySettingsOperation(entry.row, operationContext); case 'saveGrainCarryGrid': return this.writer.saveGrainCarryGridOperation(entry.row, operationContext) } }
  private async verifyDirect(context: Context, operationContext: FarmOperationContext, memoryGuard: WorkspaceMemoryGuard) { verifyFarmOperationContext(this.dependencies.storage, operationContext, memoryGuard.fence); this.memoryScope.verify(this.dependencies.storage, memoryGuard); const current = await this.dependencies.getContext(); if (current.userId !== context.userId || current.farmId !== context.farmId || operationContext.userId !== context.userId || operationContext.farmId !== context.farmId) throw new FarmReplayContextChangedError(contextChanged); verifyFarmOperationContext(this.dependencies.storage, operationContext, memoryGuard.fence); this.memoryScope.verify(this.dependencies.storage, memoryGuard) }
  private async verifyOperation(entry: GrainQueueEntryV1, operationContext: FarmOperationContext, memoryGuard: WorkspaceMemoryGuard) { await this.verifyDirect(entry, operationContext, memoryGuard) }
  private mutableKey(entry: GrainQueueEntryV1) { if (!('row' in entry) || entry.kind === 'appendBinTransaction') return null; const row = entry.row as { id?: string; farm_id?: string; updated_at?: string }; return typeof row.updated_at === 'string' ? `${entry.kind}:${row.id ?? row.farm_id}` : null }
  private rebase(entry: GrainQueueEntryV1, versions: Map<string, string>): GrainQueueEntryV1 { const key = this.mutableKey(entry); if (!key || !versions.has(key) || !('row' in entry)) return entry; return { ...entry, row: { ...entry.row, updated_at: versions.get(key)! } } as GrainQueueEntryV1 }
  /** An insert timeout can hide a successful immutable movement, so reconcile the exact persisted row before retrying. */
  private async appendAlreadyApplied(entry: GrainQueueEntryV1, operationContext: FarmOperationContext, memoryGuard: WorkspaceMemoryGuard) {
    if (entry.kind !== 'appendBinTransaction') return false
    try {
      await this.verifyOperation(entry, operationContext, memoryGuard)
      const saved = await this.writer.getBinTransactionOperation(entry.row.id, operationContext)
      await this.verifyOperation(entry, operationContext, memoryGuard)
      return !!saved && saved.grain_bin_id === entry.row.grain_bin_id && saved.direction === entry.row.direction && saved.bushels === entry.row.bushels && saved.commodity_id === entry.row.commodity_id && saved.occurred_on === entry.row.occurred_on
    } catch (error) { if (isFarmReplayContextChangedError(error)) throw error; return false }
  }
  private receiptId(entry: GrainQueueEntryV1) { return entry.kind === 'saveGrainCarrySettings' ? `carry-settings:${entry.row.farm_id}` : entry.kind === 'saveGrainAlertSettings' ? entry.row.farm_id : 'row' in entry ? (entry.row as { id: string }).id : 'id' in entry ? entry.id : entry.operationId }
  private syncOrParked(queue: GrainWriteQueue) { const parked = readNeedsAttention(this.dependencies.storage, queue.key).length; setModuleSyncStatus('grain', parked ? { kind: 'blocked', pending: parked, message: `${parked} saves need attention.` } : { kind: 'synced', pending: 0 }) }
  private async save(entry: GrainQueueEntryV1, operationContext: FarmOperationContext): Promise<unknown> { const { context, queue, memoryGuard } = await this.contextAndQueue(); if (entry.userId !== context.userId || entry.farmId !== context.farmId) throw new Error(blocked); await this.verifyOperation(entry, operationContext, memoryGuard); const id = this.receiptId(entry); setSaveReceipt(id, 'saving'); const written: unknown = await this.locked(queue, async (verify) => { verify(); const enqueue = async () => { verify(); await this.verifyOperation(entry, operationContext, memoryGuard); const next = queue.append(entry); setModuleSyncStatus('grain', { kind: 'pending', pending: next.entries.length }); setSaveReceipt(id, 'queued offline'); if (this.workspace) { this.memoryScope.verify(this.dependencies.storage, memoryGuard); this.workspace = this.overlay(this.workspace, next.entries) } }; await this.verifyOperation(entry, operationContext, memoryGuard); if (queue.read().entries.length || this.dependencies.isOffline()) return enqueue(); try { const saved: unknown = await this.write(entry, operationContext, memoryGuard); verify(); await this.verifyOperation(entry, operationContext, memoryGuard); setSaveReceipt(id, 'saved'); const pending = queue.read().entries.length; if (pending) setModuleSyncStatus('grain', { kind: 'pending', pending }); else this.syncOrParked(queue); return saved } catch (error) { await this.verifyOperation(entry, operationContext, memoryGuard); if (isTransportFailure(error, this.dependencies.isOffline())) return enqueue(); setSaveReceipt(id, 'needs attention'); throw error } }); launchReplayInBackground(() => this.replayCurrent()); return written }
  async saveProductionEstimate(value: ProductionEstimate) { const { context, memoryGuard } = await this.contextAndQueue(); await this.save(this.queued('saveProductionEstimate', value, context), memoryGuard.fence) }
  async reconcileHarvestActual(value: ProductionEstimate, harvestActual: number) { const id = value.id; if (this.dependencies.isOffline()) { setSaveReceipt(id, 'saving'); setSaveReceipt(id, 'needs attention'); throw new Error('Connect to the internet before using the harvest total.') }; const { context, memoryGuard } = await this.contextAndQueue(); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); setSaveReceipt(id, 'saving'); try { await this.writer.reconcileHarvestActualOperation(value, harvestActual, memoryGuard.fence); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); setSaveReceipt(id, 'saved') } catch (error) { if (isFarmReplayContextChangedError(error)) throw error; setSaveReceipt(id, 'needs attention'); throw error } }
  async saveContract(value: GrainContract) { const { context, memoryGuard } = await this.contextAndQueue(); await this.save(this.queued('saveContract', value, context), memoryGuard.fence) }
  async attachContractDocument(contractId: string, file: File) { if (this.dependencies.isOffline()) throw new Error('Connect to the internet before attaching a contract document.'); const { context, memoryGuard } = await this.contextAndQueue(); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); if (!this.writer.attachContractDocument) throw new Error('Contract documents arrive with the next database update.'); await this.writer.attachContractDocument(contractId, file); await this.verifyDirect(context, memoryGuard.fence, memoryGuard) }
  async getContractDocumentUrl(contractId: string) { if (this.dependencies.isOffline()) throw new Error('Connect to the internet before opening a contract document.'); const { context, memoryGuard } = await this.contextAndQueue(); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); if (!this.writer.getContractDocumentUrl) throw new Error('Contract documents arrive with the next database update.'); const url = await this.writer.getContractDocumentUrl(contractId); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); return url }
  async deleteContractDocument(contractId: string) { if (this.dependencies.isOffline()) throw new Error('Connect to the internet before removing a contract document.'); const { context, memoryGuard } = await this.contextAndQueue(); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); if (!this.writer.deleteContractDocument) throw new Error('Contract documents arrive with the next database update.'); await this.writer.deleteContractDocument(contractId); await this.verifyDirect(context, memoryGuard.fence, memoryGuard) }
  async cancelContractDocumentUpload(contractId: string) { if (this.dependencies.isOffline()) throw new Error('Connect to the internet before canceling this upload.'); const { context, memoryGuard } = await this.contextAndQueue(); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); if (!this.writer.cancelContractDocumentUpload) throw new Error('Contract documents arrive with the next database update.'); await this.writer.cancelContractDocumentUpload(contractId); await this.verifyDirect(context, memoryGuard.fence, memoryGuard) }
  async finalizeContractPriceLeg(contractId: string, leg: 'futures_price' | 'basis', value: number) { if (this.dependencies.isOffline()) throw new Error('Price finalization needs a connection.'); const { context, memoryGuard } = await this.contextAndQueue(); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); await this.writer.finalizeContractPriceLegOperation(contractId, leg, value, memoryGuard.fence); await this.verifyDirect(context, memoryGuard.fence, memoryGuard) }
  // GL-3b: neither correction is ever queued. A queued edit would replay against a contract that may
  // since have taken a delivery, and a queued delete would replay against one that no longer exists --
  // and the server, not this device, is what decides both. So they need a connection, exactly as price
  // finalization and the delivery record already do.
  async editContract(contractId: string, reason: string, changes: GrainContractCorrection, expectedUpdatedAt: string, operationId: string) { if (this.dependencies.isOffline()) throw new Error('Connect to the internet before correcting a contract.'); const { context, memoryGuard } = await this.contextAndQueue(); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); const saved = await this.writer.editContractOperation(contractId, reason, changes, expectedUpdatedAt, operationId, memoryGuard.fence); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); return saved }
  async deleteContract(contractId: string, reason: string, expectedUpdatedAt: string, operationId: string) { if (this.dependencies.isOffline()) throw new Error('Connect to the internet before deleting a contract.'); const { context, memoryGuard } = await this.contextAndQueue(); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); const result = await this.writer.deleteContractOperation(contractId, reason, expectedUpdatedAt, operationId, memoryGuard.fence); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); return result }
  // LD-1: a load is not queued offline. The server derives the lot from the origin and checks the
  // contract against it under a row lock, so a ticket held for hours would be judged against a farm
  // that may have moved underneath it -- and LD-2 makes that worse by giving the load effects that
  // have to pass the bin guards at the moment they run. Offline load entry is worth having and
  // belongs with those effects, not ahead of them.
  async listLoadTrucks() { if (this.dependencies.isOffline()) return []; return this.writer.listLoadTrucks() }
  /** LD-4 repair: offline answers null, never an empty list. A load cannot be recorded offline at
   * all (saveLoad says so), so the form only ever falls back to the workspace derivation here. */
  async listBinLots(binId: string) { if (this.dependencies.isOffline()) return null; return this.writer.listBinLots(binId) }
  // Offline there is no answer at all, and an empty list that claimed to be complete would read as
  // "no loads contribute" rather than "not known right now".
  async listHarvestLoads() { if (this.dependencies.isOffline()) return { loads: [], complete: false }; return this.writer.listHarvestLoads() }
  // Payment and price changes need the current, confirmed ledger. Carry the same access context through the write.
  async saveSettlement(value: import('./grain').GrainSettlement) {
    if (this.dependencies.isOffline() || !this.writer.saveSettlementOperation) throw new Error('Connect to save a settlement.')
    const { context, memoryGuard } = await this.contextAndQueue()
    await this.verifyDirect(context, memoryGuard.fence, memoryGuard)
    const saved = await this.writer.saveSettlementOperation(value, memoryGuard.fence)
    await this.verifyDirect(context, memoryGuard.fence, memoryGuard)
    return saved
  }
  async saveSettlementPayment(value: import('./grain').GrainSettlementPayment) {
    if (this.dependencies.isOffline() || !this.writer.saveSettlementPaymentOperation) throw new Error('Connect to record a payment.')
    const { context, memoryGuard } = await this.contextAndQueue()
    await this.verifyDirect(context, memoryGuard.fence, memoryGuard)
    const saved = await this.writer.saveSettlementPaymentOperation(value, memoryGuard.fence)
    await this.verifyDirect(context, memoryGuard.fence, memoryGuard)
    return saved
  }
  async amendContract(contract: GrainContract, request: import('./grainAmendments').Amendment) {
    if (this.dependencies.isOffline() || !this.writer.amendContractOperation) throw new Error('Connect to the internet before changing a contract.')
    const { context, memoryGuard } = await this.contextAndQueue()
    await this.verifyDirect(context, memoryGuard.fence, memoryGuard)
    await this.writer.amendContractOperation(contract, request, memoryGuard.fence)
    await this.verifyDirect(context, memoryGuard.fence, memoryGuard)
  }
  async assignBinMovementCropYear(transactionId: string, cropYear: number) { if (this.dependencies.isOffline()) throw new Error('Naming the crop year of an older movement needs a connection.'); return this.writer.assignBinMovementCropYear(transactionId, cropYear) }
  async saveLoad(id: string, draft: GrainLoadDraft) { if (this.dependencies.isOffline()) throw new Error('Connect to the internet before recording a load.'); const { context, memoryGuard } = await this.contextAndQueue(); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); const saved = await this.writer.saveLoadOperation(id, draft, memoryGuard.fence); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); return saved }
  async voidLoad(loadId: string, reason: string) { if (this.dependencies.isOffline()) throw new Error('Connect to the internet before voiding a load.'); const { context, memoryGuard } = await this.contextAndQueue(); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); const result = await this.writer.voidLoadOperation(loadId, reason, memoryGuard.fence); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); return result }
  async recordContractDelivery(value: GrainContractDelivery) { const id = value.id; if (this.dependencies.isOffline()) { setSaveReceipt(id, 'saving'); setSaveReceipt(id, 'needs attention'); throw new Error('Connect to the internet before recording a delivery.') }; const { context, memoryGuard } = await this.contextAndQueue(); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); setSaveReceipt(id, 'saving'); try { await this.writer.recordContractDeliveryOperation(value, memoryGuard.fence); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); setSaveReceipt(id, 'saved') } catch (error) { if (isFarmReplayContextChangedError(error)) throw error; setSaveReceipt(id, isTransportFailure(error, this.dependencies.isOffline()) ? 'confirmation needed' : 'needs attention'); throw error } }
  async saveCashBid(value: CashBid) { const { context, memoryGuard } = await this.contextAndQueue(); await this.save(this.queued('saveCashBid', value, context), memoryGuard.fence) }
  async saveMarketingAlertRule(value: MarketingAlertRule) { const { context, memoryGuard } = await this.contextAndQueue(); await this.save(this.queued('saveMarketingAlertRule', value, context), memoryGuard.fence) }
  async deleteMarketingAlertRule(id: string) { const { context, memoryGuard } = await this.contextAndQueue(); await this.save(this.queued('deleteMarketingAlertRule', id, context), memoryGuard.fence) }
  async saveFirmOffer(value: FirmOffer) { const { context, memoryGuard } = await this.contextAndQueue(); await this.save(this.queued('saveFirmOffer', value, context), memoryGuard.fence) }
  async fillFirmOffer(offer: FirmOffer, contract: GrainContract) { if (this.dependencies.isOffline()) throw new Error('Connect to the internet before filling this offer.'); const { context, memoryGuard } = await this.contextAndQueue(); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); const result = await this.writer.fillFirmOfferOperation(offer, contract, memoryGuard.fence); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); return result }
  async deleteFirmOffer(id: string) { const { context, memoryGuard } = await this.contextAndQueue(); await this.save(this.queued('deleteFirmOffer', id, context), memoryGuard.fence) }
  async upsertGrainBin(value: GrainBin) { const { context, memoryGuard } = await this.contextAndQueue(); await this.save(this.queued('upsertGrainBin', value, context), memoryGuard.fence) }
  async appendBinTransaction(value: BinTransaction) { const id = value.id; if (this.dependencies.isOffline()) { setSaveReceipt(id, 'saving'); setSaveReceipt(id, 'needs attention'); throw new Error('Bin movements need a connection.') }; const { context, memoryGuard } = await this.contextAndQueue(); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); setSaveReceipt(id, 'saving'); try { await this.writer.appendBinTransactionOperation(value, memoryGuard.fence); await this.verifyDirect(context, memoryGuard.fence, memoryGuard); setSaveReceipt(id, 'saved') } catch (error) { if (isFarmReplayContextChangedError(error)) throw error; setSaveReceipt(id, isTransportFailure(error, this.dependencies.isOffline()) ? 'confirmation needed' : 'needs attention'); throw error } }
  async saveGrainAlertSettings(value: GrainAlertSettings) { const { context, memoryGuard } = await this.contextAndQueue(); await this.save(this.queued('saveGrainAlertSettings', value, context), memoryGuard.fence) }
  /** Online saves return the server row; a queued (offline) save returns the client row, which replay re-stamps. */
  // The three settings saves queue the row as the database will store it (rounded to column scale), so the row handed back when the
  // save is queued equals the row a later replay produces and a screen can recognise its own write coming back.
  async saveGrainSaleLimit(value: GrainSaleLimit) { const { context, memoryGuard } = await this.contextAndQueue(); const entry = this.queued('saveGrainSaleLimit', normalizeGrainSaleLimit(value), context) as Extract<GrainQueueEntryV1, { kind: 'saveGrainSaleLimit' }>; const saved = await this.save(entry, memoryGuard.fence); return (saved as GrainSaleLimit | undefined) ?? entry.row }
  async saveElevatorCost(...args: Parameters<GrainRepository['saveElevatorCost']>) {
    const saved = await this.savePlanOnline(context => this.writer.saveElevatorCostOperation(...args, context))
    if (this.workspace) this.workspace = withElevatorCost(this.workspace, saved)
    return saved
  }
  async saveMarketingPlanSettings(scope: PositionScope, settings: MarketingPlanSettingValues, expectedUpdatedAt: string | null): Promise<MarketingPlanSettings> {
    return this.savePlanOnline(context => this.writer.saveMarketingPlanSettingsOperation(scope, settings, expectedUpdatedAt, context))
  }
  async saveMarketingPlan(...args: Parameters<GrainRepository['saveMarketingPlan']>) {
    return this.savePlanOnline(context => this.writer.saveMarketingPlanOperation(...args, context))
  }
  private async savePlanOnline<T>(write: (context: FarmOperationContext) => Promise<T>) {
    if (this.dependencies.isOffline()) throw new Error('MARKETING_PLAN_CONNECT_REQUIRED')
    const { context, queue, memoryGuard } = await this.contextAndQueue()
    return this.locked(queue, async verify => {
      verify()
      if (queue.read().entries.length) throw new Error('MARKETING_PLAN_SYNC_REQUIRED')
      await this.verifyDirect(context, memoryGuard.fence, memoryGuard)
      const saved = await write(memoryGuard.fence)
      await this.verifyDirect(context, memoryGuard.fence, memoryGuard)
      return saved
    })
  }
  async saveGrainCarrySettings(value: GrainCarrySettings) { const { context, memoryGuard } = await this.contextAndQueue(); const entry = this.queued('saveGrainCarrySettings', normalizeGrainCarrySettings(value), context) as Extract<GrainQueueEntryV1, { kind: 'saveGrainCarrySettings' }>; const saved = await this.save(entry, memoryGuard.fence); return (saved as GrainCarrySettings | undefined) ?? entry.row }
  async saveGrainCarryGrid(value: GrainCarryGrid) { const { context, memoryGuard } = await this.contextAndQueue(); const entry = this.queued('saveGrainCarryGrid', normalizeGrainCarryGrid(value), context) as Extract<GrainQueueEntryV1, { kind: 'saveGrainCarryGrid' }>; const saved = await this.save(entry, memoryGuard.fence); return (saved as GrainCarryGrid | undefined) ?? entry.row }
  private async workspaceForPlan() { const { memoryGuard } = await this.contextAndQueue(); if (this.workspace) return this.workspace; const workspace = await this.writer.getData(); this.memoryScope.verify(this.dependencies.storage, memoryGuard); this.workspace = workspace; return this.workspace }
  async saveMarketingPlanTarget(value: MarketingPlanTarget) { const { context, queue, memoryGuard } = await this.contextAndQueue(); const current = this.workspace ? await this.locked(queue, () => Promise.resolve(this.overlay(this.workspace!, queue.read().entries))) : await this.workspaceForPlan(); const row = { ...value, farm_id: context.farmId }; const targets = current.marketing_plan_targets.filter((item) => !sameScope(item, row) || item.id !== row.id).concat(row); await this.save(this.queued('replaceMarketingPlan', { scope: row, targets: targets.filter((item) => sameScope(item, row)) }, context), memoryGuard.fence) }
  async replaceMarketingPlanTargets(scope: PositionScope, targets: MarketingPlanTarget[]) { const { context, memoryGuard } = await this.contextAndQueue(); await this.save(this.queued('replaceMarketingPlan', { scope, targets }, context), memoryGuard.fence) }
  async appendMarketingPlanTargets(scope: PositionScope, targets: MarketingPlanTarget[]) {
    if (this.dependencies.isOffline()) throw new Error('Adding budget targets needs a connection. Your saved plan was not changed.')
    const { context, queue, memoryGuard } = await this.contextAndQueue()
    await this.locked(queue, async verify => {
      verify()
      if (queue.read().entries.some(entry => entry.kind === 'replaceMarketingPlan' && sameScope(entry.scope, scope))) throw new Error('A marketing plan save is still waiting to sync. Resolve it before adding budget targets.')
      await this.verifyDirect(context, memoryGuard.fence, memoryGuard)
      await this.writer.appendMarketingPlanTargets(scope, targets)
      await this.verifyDirect(context, memoryGuard.fence, memoryGuard)
    })
  }
  private overlay(workspace: GrainWorkspace, entries: GrainQueueEntryV1[]): GrainWorkspace { let next = structuredClone(workspace); for (const entry of entries) { if (entry.kind === 'saveProductionEstimate') next.production_estimates = replace(next.production_estimates, entry.row); else if (entry.kind === 'saveContract') next.grain_contracts = replace(next.grain_contracts, entry.row); else if (entry.kind === 'saveCashBid') next.cash_bids = replace(next.cash_bids, entry.row); else if (entry.kind === 'saveMarketingAlertRule') next.marketing_alert_rules = replace(next.marketing_alert_rules, entry.row); else if (entry.kind === 'deleteMarketingAlertRule') next.marketing_alert_rules = next.marketing_alert_rules.filter((row) => row.id !== entry.id); else if (entry.kind === 'saveFirmOffer') next.firm_offers = replace(next.firm_offers, entry.row); else if (entry.kind === 'deleteFirmOffer') next.firm_offers = next.firm_offers.filter((row) => row.id !== entry.id); else if (entry.kind === 'upsertGrainBin') next.grain_bins = replace(next.grain_bins, entry.row); else if (entry.kind === 'appendBinTransaction') next.bin_transactions = replace(next.bin_transactions, entry.row); else if (entry.kind === 'saveGrainAlertSettings') next.grain_alert_settings = entry.row; else if (entry.kind === 'saveGrainSaleLimit') next.grain_sale_limits = replace(next.grain_sale_limits, entry.row); else if (entry.kind === 'saveGrainCarrySettings') next.grain_carry_settings = entry.row; else if (entry.kind === 'saveGrainCarryGrid') next.grain_carry_grids = replace(next.grain_carry_grids, entry.row); else next.marketing_plan_targets = [...next.marketing_plan_targets.filter((row) => !sameScope(row, entry.scope)), ...entry.targets] } return next }
  async replayCurrent() { let source: Awaited<ReturnType<QueuedGrainRepository['contextAndQueue']>>; try { source = await this.contextAndQueue() } catch (error) { if (isFarmReplayContextChangedError(error)) throw error; return }; const { context, operationContext, queue, memoryGuard } = source; try { await this.locked(queue, async (verify) => { await verifyQueuedOperationContext(this.dependencies, operationContext, context); verify(); this.memoryScope.verify(this.dependencies.storage, memoryGuard); let envelope = queue.read(); if (!envelope.entries.length) { this.syncOrParked(queue); return } if (this.dependencies.isOffline()) { setModuleSyncStatus('grain', { kind: 'pending', pending: envelope.entries.length }); return } const versions = new Map<string, string>(); while (envelope.entries.length) { const head = envelope.entries[0]; if (head.userId !== context.userId || head.farmId !== context.farmId) throw new Error(blocked); await this.verifyOperation(head, memoryGuard.fence, memoryGuard); setModuleSyncStatus('grain', { kind: 'syncing', pending: envelope.entries.length }); try { const sent = this.rebase(head, versions); const saved = await this.write(sent, memoryGuard.fence, memoryGuard); const key = this.mutableKey(head); if (key && saved && typeof saved === 'object' && typeof (saved as { updated_at?: unknown }).updated_at === 'string') versions.set(key, (saved as { updated_at: string }).updated_at); verify(); await this.verifyOperation(head, memoryGuard.fence, memoryGuard); setSaveReceipt(this.receiptId(head), 'saved'); envelope = queue.removeConfirmedHead(head.operationId) } catch (error) { await this.verifyOperation(head, memoryGuard.fence, memoryGuard); if (isTransportFailure(error, this.dependencies.isOffline())) { if (await this.appendAlreadyApplied(head, memoryGuard.fence, memoryGuard)) { verify(); await this.verifyOperation(head, memoryGuard.fence, memoryGuard); setSaveReceipt(this.receiptId(head), 'saved'); envelope = queue.removeConfirmedHead(head.operationId); continue } setModuleSyncStatus('grain', { kind: 'pending', pending: envelope.entries.length }); return }; verify(); setSaveReceipt(this.receiptId(head), 'needs attention'); envelope = queue.parkHead(head.operationId, error instanceof Error && error.message === FILLED_OFFER_DELETE_MESSAGE ? FILLED_OFFER_DELETE_MESSAGE : undefined) } } this.syncOrParked(queue) }) } catch (error) { if (isFarmReplayContextChangedError(error)) throw error; setModuleSyncStatus('grain', { kind: 'blocked', pending: 0, message: blocked }) } }
}
function replace<T extends { id: string }>(rows: T[], value: T) { return rows.some((row) => row.id === value.id) ? rows.map((row) => row.id === value.id ? value : row) : [...rows, value] }
