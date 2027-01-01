import type { BinTransaction, CashBid, FirmOffer, GrainAlertSettings, GrainBin, GrainCapabilities, GrainCarryGrid, GrainCarrySettings, GrainContract, GrainContractCorrection, GrainContractDelivery, GrainLoadDraft, GrainSaleLimit, MarketingAlertRule, MarketingPlanSettings, MarketingPlanTarget, PositionScope, ProductionEstimate, GrainSettlement, GrainSettlementPayment } from './grain'
import type { FarmOperationContext } from './farmOperationContext'

/** The network boundary deliberately exposes untrusted rows only. */
export interface GrainRowBundle {
  production_estimates: unknown[]
  grain_contracts: unknown[]
  grain_contract_deliveries: unknown[]
  grain_contract_attachments?: unknown[]
  grain_loads: unknown[]
  grain_settlements?: unknown[]
  grain_settlement_payments?: unknown[]
  marketing_plan_targets: unknown[]
  marketing_plan_settings?: unknown[]
  grain_elevator_costs?: unknown[]
  insurance_units: unknown[]
  grain_bins: unknown[]
  bin_inventory: unknown[]
  bin_transactions: unknown[]
  cash_bids: unknown[]
  usda_report_dates: unknown[]
  usda_market_reports: unknown[]
  marketing_alert_rules: unknown[]
  firm_offers: unknown[]
  grain_alert_settings: unknown | null
  grain_sale_limits: unknown[]
  grain_carry_settings: unknown | null
  grain_carry_grids: unknown[]
  capabilities?: GrainCapabilities
}

export interface ReplaceMarketingPlanInput { farmId: string; scope: PositionScope; targets: MarketingPlanTarget[]; context: FarmOperationContext }
export interface SaveMarketingPlanInput { farmId: string; scope: PositionScope; settings: Omit<MarketingPlanSettings, keyof PositionScope | 'id' | 'created_at' | 'updated_at'>; expectedUpdatedAt: string | null; expectedTargets: MarketingPlanTarget[]; newTargets: MarketingPlanTarget[]; context: FarmOperationContext }
export interface GrainDataGateway {
  amendContractRpc?(farmId: string, contractId: string, expected: string, request: import('./grainAmendments').Amendment, context: FarmOperationContext): Promise<unknown>
  loadWorkspace(farmId: string): Promise<GrainRowBundle>
  upsertProductionEstimate(farmId: string, row: ProductionEstimate, context: FarmOperationContext): Promise<unknown>
  updateProductionActual(farmId: string, id: string, actualBushels: number, expectedUpdatedAt: string, context: FarmOperationContext): Promise<unknown>
  upsertContract(farmId: string, row: GrainContract, context: FarmOperationContext): Promise<unknown>
  uploadContractAttachment?(farmId: string, contractId: string, file: File, context: FarmOperationContext): Promise<unknown>
  getContractAttachmentUrl?(farmId: string, contractId: string, context: FarmOperationContext): Promise<string>
  deleteContractAttachment?(farmId: string, contractId: string, context: FarmOperationContext): Promise<void>
  cancelContractAttachmentUpload?(farmId: string, contractId: string, context: FarmOperationContext): Promise<void>
  replaceMarketingPlan(input: ReplaceMarketingPlanInput): Promise<unknown[]>
  appendMarketingPlan(input: ReplaceMarketingPlanInput): Promise<unknown[]>
  saveMarketingPlanSettings(input: { farmId: string; scope: PositionScope; settings: Omit<MarketingPlanSettings, keyof PositionScope | 'id' | 'created_at' | 'updated_at'>; expectedUpdatedAt: string | null; context: FarmOperationContext }): Promise<unknown>
  saveMarketingPlanAndTargets(input: SaveMarketingPlanInput): Promise<unknown>
  saveElevatorCost(farmId: string, key: string, cost: number | null, expectedUpdatedAt: string | null, context: FarmOperationContext): Promise<unknown>
  upsertCashBid(farmId: string, row: CashBid, context: FarmOperationContext): Promise<unknown>
  upsertMarketingAlertRule(farmId: string, row: MarketingAlertRule, context: FarmOperationContext): Promise<unknown>
  deleteMarketingAlertRule(farmId: string, id: string, context: FarmOperationContext): Promise<void>
  upsertFirmOffer(farmId: string, row: FirmOffer, context: FarmOperationContext): Promise<unknown>
  /** `localDate` is the farm's calendar day, which the server accepts within a day of its own when judging expiry. */
  fillFirmOffer(farmId: string, offerId: string, contract: GrainContract, context: FarmOperationContext, localDate?: string, offered?: Pick<FirmOffer, 'bushels' | 'updated_at'>): Promise<unknown>
  deleteFirmOffer(farmId: string, id: string, context: FarmOperationContext): Promise<void>
  upsertGrainBin(farmId: string, row: GrainBin, context: FarmOperationContext): Promise<unknown>
  appendBinTransactionRpc?(farmId: string, row: BinTransaction, context: FarmOperationContext): Promise<unknown>
  appendContractDeliveryRpc?(farmId: string, row: GrainContractDelivery, allowOverdelivery: boolean, context: FarmOperationContext): Promise<unknown>
  finalizeContractPriceLegRpc?(farmId: string, contractId: string, leg: 'futures_price' | 'basis', value: number, context: FarmOperationContext): Promise<unknown>
  editContractRpc?(farmId: string, contractId: string, reason: string, changes: GrainContractCorrection, expectedUpdatedAt: string, operationId: string, context: FarmOperationContext): Promise<unknown>
  deleteContractRpc?(farmId: string, contractId: string, reason: string, expectedUpdatedAt: string, operationId: string, context: FarmOperationContext): Promise<unknown>
  listBinLots?(farmId: string, binId: string, context: FarmOperationContext): Promise<unknown[]>
  listLoadTrucks?(farmId: string, context: FarmOperationContext): Promise<unknown[]>
  listHarvestLoads?(farmId: string, context: FarmOperationContext): Promise<unknown[]>
  assignBinMovementCropYearRpc?(farmId: string, transactionId: string, cropYear: number, context: FarmOperationContext): Promise<unknown>
  saveGrainLoadRpc?(farmId: string, id: string, draft: GrainLoadDraft, context: FarmOperationContext): Promise<unknown>
  voidGrainLoadRpc?(farmId: string, loadId: string, reason: string, context: FarmOperationContext): Promise<unknown>
  saveGrainSettlementRpc?(farmId: string, value: GrainSettlement, context: FarmOperationContext): Promise<unknown>
  saveGrainSettlementPaymentRpc?(farmId: string, value: GrainSettlementPayment, context: FarmOperationContext): Promise<unknown>
  upsertGrainAlertSettings(farmId: string, row: GrainAlertSettings, context: FarmOperationContext): Promise<unknown>
  upsertGrainSaleLimit(farmId: string, row: GrainSaleLimit, context: FarmOperationContext): Promise<unknown>
  upsertGrainCarrySettings(farmId: string, row: GrainCarrySettings, context: FarmOperationContext): Promise<unknown>
  upsertGrainCarryGrid(farmId: string, row: GrainCarryGrid, context: FarmOperationContext): Promise<unknown>
}
