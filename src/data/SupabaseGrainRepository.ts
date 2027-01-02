import { readHistory, type Amendment } from './grainAmendments'
import type { FieldsData, FieldsRepository, ReadOnlySnapshot } from './fields'
import type { GrainDataGateway } from './GrainDataGateway'
import type { UsdaMarketReport } from './grain'
import type { BinLotOnHand } from './committedFree'
import type { GrainSettlement, GrainSettlementPayment, BinInventory, BinTransaction, CashBid, FirmOffer, GrainAlertSettings, GrainBin, GrainCarryGrid, GrainCarryMode, GrainCarrySettings, ContractDeleteResult, GrainContract, GrainContractAttachment, GrainContractCorrection, GrainContractDelivery, GrainData, GrainLoad, GrainLoadDraft, LoadTruck, GrainRepository, GrainSaleLimit, GrainStorageLocationType, GrainWorkspace, InsuranceUnit, LoadDestinationKind, LoadOriginKind, LoadVoidBlocker, LoadVoidResult, MarketingAlertRule, MarketingPlanSettings, MarketingPlanTarget, PositionScope, ProductionEstimate, UsdaReportDate } from './grain'
import { normalizeGrainCarryGrid, normalizeGrainCarrySettings, normalizeGrainSaleLimit, validateGrainCarryGrid, validateGrainCarrySettings, validateGrainSaleLimit } from './grainSettings'
import { CONTRACT_REPAIR_PENDING, CROP_YEAR_RECONCILE_PENDING, LOAD_RECORD_PENDING, MARKETING_PLAN_PERCENT_TOLERANCE, sameScope, scopeKey, validateAssignedCropYear, validateTarget, validateContractCorrectionReason, validateGrainLoadShape, validateLoadVoidReason, validateGrainContract } from './grain'
import { validateAlertEmails, validateMarketingAlertRule } from './marketingAlerts'
import { validateMarketingPlanSettings, type MarketingPlanSettingValues } from './marketingPlanSettings'
import { validateElevatorCost, type ElevatorCost } from './elevatorCosts'
import { farmCalendarDate } from './farmDates'
import { FILLED_OFFER_DELETE_MESSAGE, validateFirmOffer } from './firmOffers'
import { PRE_BASELINE_BIN_MOVEMENT_MESSAGE, validateBinTransaction, validateGrainBin } from './binLedger'
import { functionMissing, HARVEST_LOAD_SUM_LIMIT } from './SupabaseGrainDataGateway'
import { isTransportFailure } from './QueuedFieldsRepository'
import type { FarmOperationContext } from './farmOperationContext'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const fail = (message = 'Farm Rx found invalid grain data. Please contact support.'): never => { throw new Error(message) }
const object = (value: unknown): Record<string, unknown> => { if (!value || typeof value !== 'object' || Array.isArray(value)) fail(); return value as Record<string, unknown> }
const required = (row: Record<string, unknown>, key: string) => { if (!Object.hasOwn(row, key)) fail(); return row[key] }
const id = (value: unknown): string => { if (typeof value !== 'string' || !uuid.test(value)) fail(); return value as string }
const text = (value: unknown, max = 10_000): string => { if (typeof value !== 'string' || value.length > max) fail(); return value as string }
const nullableText = (value: unknown, max = 10_000): string | null => value === null ? null : text(value, max)
const number = (value: unknown): number => { const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN; if (!Number.isFinite(parsed)) fail(); return parsed }
const nullableNumber = (value: unknown): number | null => value === null ? null : number(value)
const integer = (value: unknown, min = 1900, max = 2200): number => { const parsed = number(value); if (!Number.isInteger(parsed) || parsed < min || parsed > max) fail(); return parsed }
const date = (value: unknown): string => { const result = text(value, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) fail(); const parsed = new Date(`${result}T00:00:00.000Z`); if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== result) fail(); return result }
const nullableDate = (value: unknown): string | null => value === null ? null : date(value)
const stamp = (value: unknown): string => { const result = text(value, 64); if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(result) || Number.isNaN(Date.parse(result))) fail(); return result }
const nullableStamp = (value: unknown): string | null => value === null ? null : stamp(value)
function scope(row: Record<string, unknown>): PositionScope { return { farm_id: id(required(row, 'farm_id')), crop_year: integer(required(row, 'crop_year')), commodity_id: text(required(row, 'commodity_id'), 160), operating_entity_id: required(row, 'operating_entity_id') === null ? null : id(required(row, 'operating_entity_id')), enterprise_label: nullableText(required(row, 'enterprise_label'), 160) } }
function common(row: Record<string, unknown>) { return { id: id(required(row, 'id')), ...scope(row), created_at: stamp(required(row, 'created_at')), updated_at: stamp(required(row, 'updated_at')) } }
function production(value: unknown): ProductionEstimate { const row = object(value); const base = common(row); const drives_math = text(required(row, 'drives_math')); if (drives_math !== 'projected' && drives_math !== 'actual') fail(); const result: ProductionEstimate = { ...base, planted_acres: nullableNumber(required(row, 'planted_acres')), aph_yield: number(required(row, 'aph_yield')), expected_bushels: number(required(row, 'expected_bushels')), actual_bushels: nullableNumber(required(row, 'actual_bushels')), drives_math: drives_math as ProductionEstimate['drives_math'], notes: nullableText(required(row, 'notes')) }; if (result.aph_yield <= 0 || result.expected_bushels < 0 || (result.planted_acres !== null && result.planted_acres < 0) || (result.actual_bushels !== null && result.actual_bushels < 0) || (result.drives_math === 'actual' && result.actual_bushels === null)) fail(); return result }
function contract(value: unknown): GrainContract {
  const row = object(value)
  const result: GrainContract = {
    ...common(row), marketing_history: readHistory(row.marketing_history), contract_type: text(required(row, 'contract_type')) as GrainContract['contract_type'], buyer: text(required(row, 'buyer'), 200), bushels: number(required(row, 'bushels')),
    futures_price: nullableNumber(required(row, 'futures_price')), basis: nullableNumber(required(row, 'basis')), cash_price: nullableNumber(required(row, 'cash_price')),
    delivery_start: nullableDate(required(row, 'delivery_start')), delivery_end: nullableDate(required(row, 'delivery_end')), contract_number: nullableText(required(row, 'contract_number')),
    premium_cents_per_bu: number(required(row, 'premium_cents_per_bu')), sale_date: nullableDate(row.sale_date ?? null),
    futures_month: nullableDate(row.futures_month ?? null), pricing_deadline: nullableDate(row.pricing_deadline ?? null),
    delivery_location: nullableText(row.delivery_location ?? null, 200), fee_cents: row.fee_cents === undefined ? 0 : integer(row.fee_cents, 0, Number.MAX_SAFE_INTEGER),
    delivery_cost_per_bushel: nullableNumber(row.delivery_cost_per_bushel ?? null),
    marketing_type: row.marketing_type === undefined ? null : row.marketing_type as GrainContract['marketing_type'],
    minimum_price: nullableNumber(row.minimum_price ?? null), deferred_payment_date: nullableDate(row.deferred_payment_date ?? null),
    landlord_name: nullableText(row.landlord_name ?? null, 200), landlord_share_pct: nullableNumber(row.landlord_share_pct ?? null),
    notes: nullableText(required(row, 'notes')),
  }
  if (validateGrainContract(result, new Set([result.commodity_id])).length) fail('Farm Rx found an invalid grain contract.')
  return result
}
function contractAttachment(value: unknown): GrainContractAttachment {
  const row = object(value)
  const content_type = text(required(row, 'content_type'))
  if (content_type !== 'application/pdf' && content_type !== 'image/jpeg' && content_type !== 'image/png') fail()
  const upload_state = text(row.upload_state ?? 'ready') as GrainContractAttachment['upload_state']
  if (upload_state !== 'uploading' && upload_state !== 'ready' && upload_state !== 'removing') fail()
  const result: GrainContractAttachment = {
    id: id(required(row, 'id')), farm_id: id(required(row, 'farm_id')), grain_contract_id: id(required(row, 'grain_contract_id')),
    object_path: text(required(row, 'object_path'), 500), file_name: text(required(row, 'file_name'), 255),
    content_type: content_type as GrainContractAttachment['content_type'], size_bytes: integer(required(row, 'size_bytes'), 1, 15 * 1024 * 1024), upload_state, created_at: stamp(required(row, 'created_at')),
  }
  if (!result.file_name.trim() || !result.object_path.startsWith(`${result.farm_id}/${result.grain_contract_id}/`)) fail()
  return result
}
function settlement(value: unknown): GrainSettlement { const row=object(value); const result: GrainSettlement={ id:id(required(row,'id')), farm_id:id(required(row,'farm_id')), grain_load_id:required(row,'grain_load_id')===null?null:id(row.grain_load_id), grain_contract_delivery_id:required(row,'grain_contract_delivery_id')===null?null:id(row.grain_contract_delivery_id), settled_on:date(required(row,'settled_on')), wet_bushels:number(required(row,'wet_bushels')), dry_bushels:number(required(row,'dry_bushels')), paid_bushels:number(required(row,'paid_bushels')), shrink_bushels:number(required(row,'shrink_bushels')), price_dollars_per_bu:number(required(row,'price_dollars_per_bu')), gross_cents:number(required(row,'gross_cents')), checkoff_cents:number(required(row,'checkoff_cents')), discounts_cents:number(required(row,'discounts_cents')), net_cents:number(required(row,'net_cents')), payment_due_on:nullableDate(required(row,'payment_due_on')), note:nullableText(required(row,'note'),4000), created_at:stamp(required(row,'created_at')) }; if ((result.grain_load_id===null)===(result.grain_contract_delivery_id===null) || result.wet_bushels<=0 || result.dry_bushels<=0 || result.dry_bushels>result.wet_bushels || result.paid_bushels<0 || result.paid_bushels>result.dry_bushels || [result.gross_cents,result.checkoff_cents,result.discounts_cents,result.net_cents].some((n)=>!Number.isSafeInteger(n)) || result.net_cents!==result.gross_cents-result.checkoff_cents-result.discounts_cents || result.price_dollars_per_bu<0) fail('Farm Rx found an invalid settlement.'); return result }
function settlementPayment(value: unknown): GrainSettlementPayment { const row=object(value); const kindValue=Object.hasOwn(row,'payment_kind')?text(row.payment_kind):'payment'; if(kindValue!=='advance'&&kindValue!=='payment') fail(); const kind=kindValue as 'advance'|'payment'; const result: GrainSettlementPayment={ id:id(required(row,'id')), farm_id:id(required(row,'farm_id')), grain_settlement_id:id(required(row,'grain_settlement_id')), paid_on:date(required(row,'paid_on')), amount_cents:number(required(row,'amount_cents')), payment_kind:kind, note:nullableText(required(row,'note'),4000), created_at:stamp(required(row,'created_at')) }; if (!Number.isSafeInteger(result.amount_cents) || result.amount_cents<=0) fail('Farm Rx found an invalid payment.'); return result }
function target(value: unknown): MarketingPlanTarget { const row = object(value); const result: MarketingPlanTarget = { ...common(row), target_month: date(required(row, 'target_month')), target_pct_of_production: number(required(row, 'target_pct_of_production')), target_price: nullableNumber(required(row, 'target_price')), breakeven_relative_pct: nullableNumber(required(row, 'breakeven_relative_pct')), deadline: nullableDate(required(row, 'deadline')), notes: nullableText(required(row, 'notes')) }; validateTarget(result); return result }
function readElevatorCost(value: unknown, farmId: string): ElevatorCost {
  const row = object(value)
  const key = text(required(row, 'elevator_key'), 200)
  const cost = nullableNumber(required(row, 'cost_per_bushel'))
  if (id(required(row, 'farm_id')) !== farmId) fail()
  validateElevatorCost(key, cost)
  return { farm_id: farmId, elevator_key: key, cost_per_bushel: cost, updated_at: stamp(required(row, 'updated_at')) }
}
function marketingPlanSettings(value: unknown, farmId: string): MarketingPlanSettings {
  const row = object(value)
  const base = common(row)
  const timing = object(required(row, 'timing_by_month'))
  const timing_by_month = Object.fromEntries(Object.entries(timing).map(([month, entry]) => {
    const item = object(entry)
    return [month, { delivery_month: text(required(item, 'delivery_month'), 10), payment_date: nullableDate(required(item, 'payment_date')) }]
  }))
  const result: MarketingPlanSettings = {
    ...base,
    harvest_month: row.harvest_month === null ? null : integer(row.harvest_month, 1, 12),
    pre_harvest_limit_pct: nullableNumber(required(row, 'pre_harvest_limit_pct')),
    storage_capacity_bushels: nullableNumber(required(row, 'storage_capacity_bushels')),
    cash_needed_by: nullableDate(required(row, 'cash_needed_by')),
    cash_need_amount: nullableNumber(required(row, 'cash_need_amount')),
    timing_by_month,
  }
  if (result.farm_id !== farmId || validateMarketingPlanSettings(result, result.crop_year).length) fail('Farm Rx found invalid marketing plan settings.')
  return result
}
function insurance(value: unknown): InsuranceUnit { const row = object(value); const result: InsuranceUnit = { ...common(row), unit_name: text(required(row, 'unit_name'), 160), insured_acres: number(required(row, 'insured_acres')), aph: number(required(row, 'aph')), coverage_level_pct: number(required(row, 'coverage_level_pct')), revenue_guarantee_per_acre: number(required(row, 'revenue_guarantee_per_acre')), guarantee_per_bu: number(required(row, 'guarantee_per_bu')), notes: nullableText(required(row, 'notes')) }; if (!result.unit_name.trim() || result.insured_acres <= 0 || result.aph <= 0 || result.coverage_level_pct <= 0 || result.coverage_level_pct > 100 || result.revenue_guarantee_per_acre < 0 || result.guarantee_per_bu < 0) fail(); return result }
function bin(value: unknown): GrainBin { const row = object(value); const location_type = text(required(row, 'location_type')); if (location_type !== 'on_farm' && location_type !== 'commercial') fail(); const result: GrainBin = { id: id(required(row, 'id')), farm_id: id(required(row, 'farm_id')), name: text(required(row, 'name'), 160), capacity_bu: number(required(row, 'capacity_bu')), location_type: location_type as GrainStorageLocationType, location_name: nullableText(required(row, 'location_name')), notes: nullableText(required(row, 'notes')), moisture_pct: nullableNumber(required(row, 'moisture_pct')), moisture_checked_on: nullableDate(required(row, 'moisture_checked_on')), created_at: stamp(required(row, 'created_at')), updated_at: stamp(required(row, 'updated_at')) }; if (validateGrainBin(result).length) fail(); return result }
function inventory(value: unknown): BinInventory { const row = object(value); const result: BinInventory = { id: id(required(row, 'id')), farm_id: id(required(row, 'farm_id')), grain_bin_id: id(required(row, 'grain_bin_id')), crop_year: integer(required(row, 'crop_year')), commodity_id: text(required(row, 'commodity_id'), 160), bushels: number(required(row, 'bushels')), committed_bushels: number(required(row, 'committed_bushels')), measured_at: stamp(required(row, 'measured_at')), notes: nullableText(required(row, 'notes')), created_at: stamp(required(row, 'created_at')), updated_at: stamp(required(row, 'updated_at')) }; if (result.bushels < 0 || result.committed_bushels < 0 || result.committed_bushels > result.bushels) fail(); return result }
function binTransaction(value: unknown): BinTransaction { const row = object(value); const direction = text(required(row, 'direction')); const result: BinTransaction = { id: id(required(row, 'id')), farm_id: id(required(row, 'farm_id')), grain_bin_id: id(required(row, 'grain_bin_id')), direction: direction as BinTransaction['direction'], bushels: number(required(row, 'bushels')), commodity_id: text(required(row, 'commodity_id'), 160), crop_year: typeof row.crop_year === 'number' ? row.crop_year : null, grain_load_id: typeof row.grain_load_id === 'string' ? row.grain_load_id : null, occurred_on: date(required(row, 'occurred_on')), note: nullableText(required(row, 'note'), 4000), source_kind: nullableText(required(row, 'source_kind'), 80), created_at: stamp(required(row, 'created_at')) }; if (validateBinTransaction(result).length) fail(); return result }
function contractDelivery(value: unknown): GrainContractDelivery { const row = object(value); const result = { id: id(required(row, 'id')), farm_id: id(required(row, 'farm_id')), grain_contract_id: id(required(row, 'grain_contract_id')), grain_load_id: row.grain_load_id == null ? null : id(row.grain_load_id), bushels: number(required(row, 'bushels')), delivered_on: date(required(row, 'delivered_on')), note: nullableText(required(row, 'note'), 4000), created_at: stamp(required(row, 'created_at')) }; if (result.bushels <= 0) fail(); return result }
function bid(value: unknown): CashBid { const row = object(value); const result: CashBid = { id: id(required(row, 'id')), farm_id: id(required(row, 'farm_id')), elevator: text(required(row, 'elevator'), 200), commodity_id: text(required(row, 'commodity_id'), 160), bid_date: date(required(row, 'bid_date')), basis: nullableNumber(required(row, 'basis')), cash_price: nullableNumber(required(row, 'cash_price')), delivery_start: nullableDate(required(row, 'delivery_start')), delivery_end: nullableDate(required(row, 'delivery_end')), notes: nullableText(required(row, 'notes')), feed_source: Object.hasOwn(row, 'feed_source') ? nullableText(row.feed_source, 40) : null, feed_report_id: Object.hasOwn(row, 'feed_report_id') ? nullableText(row.feed_report_id, 20) : null, feed_geography: Object.hasOwn(row, 'feed_geography') ? nullableText(row.feed_geography, 2) : null, created_at: stamp(required(row, 'created_at')), updated_at: stamp(required(row, 'updated_at')) }; if ((result.cash_price === null && result.basis === null) || !result.elevator.trim() || (result.feed_source !== null && result.feed_source !== 'usda_mars') || (result.cash_price !== null && result.cash_price < 0) || (result.delivery_start && result.delivery_end && result.delivery_end < result.delivery_start)) fail(); return result }
function alertRule(value: unknown): MarketingAlertRule { const row = object(value); const rule_type = text(required(row, 'rule_type')); const directionValue = required(row, 'direction'); const direction = directionValue === null ? null : text(directionValue); const result: MarketingAlertRule = { ...common(row), rule_type: rule_type as MarketingAlertRule['rule_type'], direction: direction as MarketingAlertRule['direction'], threshold: nullableNumber(required(row, 'threshold')), remind_on: nullableDate(required(row, 'remind_on')), message: nullableText(required(row, 'message'), 1000), active: required(row, 'active') === true, last_triggered_at: nullableStamp(required(row, 'last_triggered_at')) }; if (required(row, 'active') !== true && required(row, 'active') !== false) fail(); const errors = validateMarketingAlertRule(result); if (errors.length) fail('Farm Rx found an invalid marketing alert rule.'); return result }
function offer(value: unknown): FirmOffer { const row = object(value); const offer_type = text(required(row, 'offer_type')); const status = text(required(row, 'status')); const result: FirmOffer = { ...common(row), buyer: text(required(row, 'buyer'), 200), offer_type: offer_type as FirmOffer['offer_type'], bushels: number(required(row, 'bushels')), price: nullableNumber(required(row, 'price')), basis: nullableNumber(required(row, 'basis')), contract_month: nullableText(required(row, 'contract_month'), 80), expires_on: nullableDate(required(row, 'expires_on')), delivery_location: nullableText(required(row, 'delivery_location'), 200), notes: nullableText(required(row, 'notes'), 4000), status: status as FirmOffer['status'], filled_contract_id: required(row, 'filled_contract_id') === null ? null : id(required(row, 'filled_contract_id')) }; if (validateFirmOffer(result).length) fail('Farm Rx found an invalid firm offer.'); return result }
function alertSettings(value: unknown, farmId: string): GrainAlertSettings | null { if (value === null) return null; const row = object(value); const emails = required(row, 'alert_emails'); const result = {
    recipient_owner_id: row.recipient_owner_id == null ? null : id(row.recipient_owner_id),
    recipient_access_epoch: typeof row.recipient_access_epoch === 'number' ? row.recipient_access_epoch : null,
    farm_id: id(required(row, 'farm_id')), alert_emails: Array.isArray(emails) ? emails.map((email) => text(email, 320)) : fail(), updated_at: stamp(required(row, 'updated_at')) }; if (result.farm_id !== farmId || validateAlertEmails(result.alert_emails).length) fail('Farm Rx found invalid alert email settings.'); return result }
function marketReport(value: unknown): UsdaMarketReport { const row = object(value); const result: UsdaMarketReport = { report_id: text(required(row, 'report_id'), 6), name: text(required(row, 'name'), 200), geography: text(required(row, 'geography'), 2), geography_label: text(required(row, 'geography_label'), 80), verified_at: nullableStamp(required(row, 'verified_at')), verification_note: nullableText(required(row, 'verification_note'), 1000), created_at: stamp(required(row, 'created_at')), updated_at: stamp(required(row, 'updated_at')) }; if (!/^[0-9]{3,6}$/.test(result.report_id) || !/^[A-Z]{2}$/.test(result.geography)) fail(); return result }
function report(value: unknown): UsdaReportDate { const row = object(value); return { id: id(required(row, 'id')), report_name: text(required(row, 'report_name'), 200), report_date: date(required(row, 'report_date')), release_at: nullableStamp(required(row, 'release_at')), source_url: nullableText(required(row, 'source_url')), notes: nullableText(required(row, 'notes')), created_at: stamp(required(row, 'created_at')), updated_at: stamp(required(row, 'updated_at')) } }

function loadTruck(value: unknown): LoadTruck { const row = object(value); return { id: id(required(row, 'id')), name: text(required(row, 'name'), 200) } }

/** LD-1: a scale ticket as the database returns it. Strict like every other grain parser -- an absent
 * column is a schema the client does not understand, not a null to shrug at. */
function grainLoad(value: unknown): GrainLoad {
  const row = object(value)
  const originKind = text(required(row, 'origin_kind'), 16)
  const destinationKind = text(required(row, 'destination_kind'), 16)
  if (originKind !== 'bin' && originKind !== 'field') fail()
  if (destinationKind !== 'buyer' && destinationKind !== 'contract' && destinationKind !== 'bin') fail()
  const nullableId = (raw: unknown) => raw === null ? null : id(raw)
  const result: GrainLoad = {
    id: id(required(row, 'id')),
    farm_id: id(required(row, 'farm_id')),
    load_date: date(required(row, 'load_date')),
    truck_equipment_id: nullableId(required(row, 'truck_equipment_id')),
    truck_name: nullableText(required(row, 'truck_name'), 200),
    origin_kind: originKind as LoadOriginKind,
    origin_grain_bin_id: nullableId(required(row, 'origin_grain_bin_id')),
    origin_crop_assignment_id: nullableId(required(row, 'origin_crop_assignment_id')),
    destination_kind: destinationKind as LoadDestinationKind,
    sale_kind: row.sale_kind === 'sale' || row.sale_kind === 'contract' || row.sale_kind === 'storage' || row.sale_kind === 'delayed_pricing' ? row.sale_kind : null,
    destination_buyer: nullableText(required(row, 'destination_buyer'), 200),
    destination_grain_contract_id: nullableId(required(row, 'destination_grain_contract_id')),
    destination_grain_bin_id: nullableId(required(row, 'destination_grain_bin_id')),
    commodity_id: text(required(row, 'commodity_id'), 160),
    crop_year: integer(required(row, 'crop_year')),
    gross_lbs: nullableNumber(required(row, 'gross_lbs')),
    tare_lbs: nullableNumber(required(row, 'tare_lbs')),
    net_bushels: number(required(row, 'net_bushels')),
    moisture_pct: nullableNumber(required(row, 'moisture_pct')),
    ticket_number: nullableText(required(row, 'ticket_number'), 120),
    photo_path: nullableText(required(row, 'photo_path'), 400),
    notes: nullableText(required(row, 'notes'), 4000),
    // LD-2 columns, read tolerantly: a row cached by an LD-1 client carries none of them, and an
    // absent flag means the effect was never confirmed, which is the safe reading.
    effect_bin_out: row.effect_bin_out === true,
    effect_bin_in: row.effect_bin_in === true,
    effect_contract_delivery: row.effect_contract_delivery === true,
    effect_harvest: row.effect_harvest === true,
    voided_at: nullableStamp(required(row, 'voided_at')),
    void_reason: nullableText(required(row, 'void_reason'), 2000),
    created_at: stamp(required(row, 'created_at')),
    updated_at: stamp(required(row, 'updated_at')),
  }
  if (result.net_bushels <= 0) fail()
  // The same shape rules the table's check constraints carry. A row that reaches here breaking one of
  // them means the client and the database disagree about what a load is, which is not recoverable.
  if (result.truck_equipment_id !== null && result.truck_name !== null) fail()
  if (result.origin_kind === 'bin' ? result.origin_grain_bin_id === null : result.origin_crop_assignment_id === null) fail()
  if ((result.voided_at === null) !== (result.void_reason === null)) fail()
  return result
}

function privateRow(row: PositionScope | { farm_id: string }, farmId: string, fields: FieldsData) { if (row.farm_id !== farmId) fail('Farm Rx could not verify the farm for these grain records.'); if ('commodity_id' in row && !fields.commodities.some((item) => item.id === row.commodity_id)) fail(); if ('operating_entity_id' in row && row.operating_entity_id !== null && !fields.entities.some((item) => item.id === row.operating_entity_id && item.farm_id === farmId)) fail() }
function reconcile(estimate: ProductionEstimate, fields: FieldsData): ProductionEstimate { if (estimate.enterprise_label !== null) fail('Farm Rx cannot verify acreage for this enterprise yet. Choose the whole farm or an operating entity.'); const planted_acres = fields.crop_assignments.filter((assignment) => assignment.crop_year === estimate.crop_year && assignment.commodity_id === estimate.commodity_id && (estimate.operating_entity_id === null || fields.fields.some((field) => field.id === assignment.field_id && field.operating_entity_id === estimate.operating_entity_id))).reduce((total, assignment) => total + assignment.planted_acres, 0); return { ...estimate, planted_acres, expected_bushels: planted_acres * estimate.aph_yield } }
function saleLimit(value: unknown): GrainSaleLimit { const row = object(value); const result: GrainSaleLimit = { ...common(row), sale_limit_bushels: nullableNumber(required(row, 'sale_limit_bushels')) }; if (validateGrainSaleLimit(result).length) fail('Farm Rx found an invalid sale limit.'); return result }
function carrySettings(value: unknown, farmId: string): GrainCarrySettings | null { if (value === null) return null; const row = object(value); const result: GrainCarrySettings = { farm_id: id(required(row, 'farm_id')), mode: text(required(row, 'mode'), 16) as GrainCarryMode, monthly_rate_cents_per_bu_month: number(required(row, 'monthly_rate_cents_per_bu_month')), flat_rate_per_bu: number(required(row, 'flat_rate_per_bu')), interest_rate_pct: number(required(row, 'interest_rate_pct')), trucking_per_bu: number(required(row, 'trucking_per_bu')), updated_at: stamp(required(row, 'updated_at')) }; if (result.farm_id !== farmId || validateGrainCarrySettings(result).length) fail('Farm Rx found invalid storage cost settings.'); return result }
function carryGrid(value: unknown): GrainCarryGrid { const row = object(value); const rawRows = required(row, 'rows'); if (!Array.isArray(rawRows)) fail('Farm Rx found an invalid carry grid.'); const result: GrainCarryGrid = { id: id(required(row, 'id')), farm_id: id(required(row, 'farm_id')), production_estimate_id: id(required(row, 'production_estimate_id')), harvest_month: integer(required(row, 'harvest_month'), 0, 11), default_basis: number(required(row, 'default_basis')), rows: (rawRows as unknown[]).map((item) => { const cell = object(item); return { market_price: nullableNumber(required(cell, 'market_price')), basis: nullableNumber(required(cell, 'basis')) } }), updated_at: stamp(required(row, 'updated_at')) }; if (validateGrainCarryGrid(result).length) fail('Farm Rx found an invalid carry grid.'); return result }
function ordered(data: GrainData): GrainData { return { ...data, grain_sale_limits: data.grain_sale_limits.sort((a, b) => a.crop_year - b.crop_year || a.commodity_id.localeCompare(b.commodity_id) || a.id.localeCompare(b.id)), grain_carry_grids: data.grain_carry_grids.sort((a, b) => a.production_estimate_id.localeCompare(b.production_estimate_id)), production_estimates: data.production_estimates.sort((a, b) => a.crop_year - b.crop_year || a.commodity_id.localeCompare(b.commodity_id) || a.id.localeCompare(b.id)), grain_contracts: data.grain_contracts.sort((a, b) => a.crop_year - b.crop_year || a.commodity_id.localeCompare(b.commodity_id) || (a.delivery_start ?? '').localeCompare(b.delivery_start ?? '') || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)), marketing_plan_targets: data.marketing_plan_targets.sort((a, b) => a.crop_year - b.crop_year || a.commodity_id.localeCompare(b.commodity_id) || a.target_month.localeCompare(b.target_month) || a.id.localeCompare(b.id)), marketing_plan_settings: data.marketing_plan_settings?.sort((a, b) => a.crop_year - b.crop_year || a.commodity_id.localeCompare(b.commodity_id) || a.id.localeCompare(b.id)), insurance_units: data.insurance_units.sort((a, b) => a.crop_year - b.crop_year || a.commodity_id.localeCompare(b.commodity_id) || a.unit_name.localeCompare(b.unit_name)), grain_bins: data.grain_bins.sort((a, b) => a.name.localeCompare(b.name)), bin_inventory: data.bin_inventory.sort((a, b) => a.crop_year - b.crop_year || a.commodity_id.localeCompare(b.commodity_id)), bin_transactions: data.bin_transactions.sort((a, b) => b.occurred_on.localeCompare(a.occurred_on) || b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)), grain_loads: data.grain_loads.sort((a, b) => b.load_date.localeCompare(a.load_date) || b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)), cash_bids: data.cash_bids.sort((a, b) => a.bid_date.localeCompare(b.bid_date) || a.id.localeCompare(b.id)), usda_report_dates: data.usda_report_dates.sort((a, b) => a.report_date.localeCompare(b.report_date) || a.id.localeCompare(b.id)), marketing_alert_rules: data.marketing_alert_rules.sort((a, b) => a.crop_year - b.crop_year || a.commodity_id.localeCompare(b.commodity_id) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)), firm_offers: data.firm_offers.sort((a, b) => a.crop_year - b.crop_year || a.commodity_id.localeCompare(b.commodity_id) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)) } }

/** GL-3b: only the keys the farmer actually supplied are sent. The server reads an absent key as
 * "keep what is stored" and an explicit null as "clear it", so a payload that named every column
 * would turn a buyer correction into a silent wipe of the delivery window and the notes. */
function correctionPayload(changes: GrainContractCorrection): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  if (changes.buyer !== undefined) payload.buyer = changes.buyer.trim()
  if (changes.bushels !== undefined) payload.bushels = changes.bushels
  if (changes.delivery_start !== undefined) payload.delivery_start = changes.delivery_start || null
  if (changes.delivery_end !== undefined) payload.delivery_end = changes.delivery_end || null
  if (changes.contract_number !== undefined) payload.contract_number = changes.contract_number?.trim() || null
  if (changes.notes !== undefined) payload.notes = changes.notes?.trim() || null
  return payload
}

/** The GL-3b migration is applied separately from the deploy that carries this client, so a missing
 * table or function is a schema-skew message rather than the raw Postgres error. Anything else is a
 * real failure and is rethrown untouched. */
function contractRepairError(error: unknown): Error {
  const candidate = error as { code?: unknown; message?: unknown }
  if ((candidate.code === '42P01' || candidate.code === 'PGRST205' || candidate.code === '42883' || candidate.code === 'PGRST202')
    && /(?:grain_contract_audit|edit_grain_contract|delete_grain_contract)/i.test(String(candidate.message ?? ''))) return new Error(CONTRACT_REPAIR_PENDING)
  return error instanceof Error ? error : new Error(String(error))
}

/** LD-1's migration is applied separately from the deploy that carries this client, exactly like
 * GL-3b's. A missing table or function is a schema-skew message; anything else is a real failure. */
function loadRecordError(error: unknown): Error {
  const candidate = error as { code?: unknown; message?: unknown }
  if ((candidate.code === '42P01' || candidate.code === 'PGRST205' || candidate.code === '42883' || candidate.code === 'PGRST202')
    && /(?:grain_loads|save_grain_load|void_grain_load)/i.test(String(candidate.message ?? ''))) return new Error(LOAD_RECORD_PENDING)
  // A PostgREST error is a plain object, not an Error. String() of it is "[object Object]", which
  // threw away both the server's words and the "Failed to fetch" of a lost connection -- so a final
  // refusal read as "try again", and a lost response was not recognised as one and the ticket id a
  // safe retry needs was dropped. Its message is kept, and the original rides along as the cause.
  if (error instanceof Error) return error
  const message = typeof candidate?.message === 'string' && candidate.message ? candidate.message : String(error)
  return Object.assign(new Error(message), { cause: error })
}

export interface GrainOperationWriter { editContractOperation(contractId: string, reason: string, changes: GrainContractCorrection, expectedUpdatedAt: string, operationId: string, context: FarmOperationContext): Promise<GrainContract>; deleteContractOperation(contractId: string, reason: string, expectedUpdatedAt: string, operationId: string, context: FarmOperationContext): Promise<ContractDeleteResult> }
export interface GrainOperationWriter { saveProductionEstimateOperation(value: ProductionEstimate, context: FarmOperationContext): Promise<ProductionEstimate>; saveContractOperation(value: GrainContract, context: FarmOperationContext): Promise<GrainContract>; recordContractDeliveryOperation(value: GrainContractDelivery, context: FarmOperationContext): Promise<GrainContractDelivery>; finalizeContractPriceLegOperation(contractId: string, leg: 'futures_price' | 'basis', value: number, context: FarmOperationContext): Promise<GrainContract>; replaceMarketingPlanOperation(scope: PositionScope, targets: MarketingPlanTarget[], context: FarmOperationContext): Promise<MarketingPlanTarget[]>; saveMarketingPlanSettingsOperation(scope: PositionScope, settings: MarketingPlanSettingValues, expectedUpdatedAt: string | null, context: FarmOperationContext): Promise<MarketingPlanSettings>; saveCashBidOperation(value: CashBid, context: FarmOperationContext): Promise<CashBid>; saveMarketingAlertRuleOperation(value: MarketingAlertRule, context: FarmOperationContext): Promise<MarketingAlertRule>; deleteMarketingAlertRuleOperation(id: string, context: FarmOperationContext): Promise<void>; saveFirmOfferOperation(value: FirmOffer, context: FarmOperationContext): Promise<FirmOffer>; fillFirmOfferOperation(value: FirmOffer, proposedContract: GrainContract, context: FarmOperationContext): Promise<{ contract: GrainContract; offer: FirmOffer }>; deleteFirmOfferOperation(id: string, context: FarmOperationContext): Promise<void>; upsertGrainBinOperation(value: GrainBin, context: FarmOperationContext): Promise<GrainBin>; appendBinTransactionOperation(value: BinTransaction, context: FarmOperationContext): Promise<BinTransaction>; getBinTransactionOperation(id: string, context: FarmOperationContext): Promise<BinTransaction | null>; saveGrainAlertSettingsOperation(value: GrainAlertSettings, context: FarmOperationContext): Promise<GrainAlertSettings>; saveGrainSaleLimitOperation(value: GrainSaleLimit, context: FarmOperationContext): Promise<GrainSaleLimit>; saveGrainCarrySettingsOperation(value: GrainCarrySettings, context: FarmOperationContext): Promise<GrainCarrySettings>; saveGrainCarryGridOperation(value: GrainCarryGrid, context: FarmOperationContext): Promise<GrainCarryGrid> }
export interface GrainOperationWriter { reconcileHarvestActualOperation(value: ProductionEstimate, harvestActual: number, context: FarmOperationContext): Promise<ProductionEstimate> }
export interface GrainOperationWriter { saveMarketingPlanOperation(scope: PositionScope, settings: MarketingPlanSettingValues, expectedUpdatedAt: string | null, expectedTargets: MarketingPlanTarget[], newTargets: MarketingPlanTarget[], context: FarmOperationContext): Promise<{ settings: MarketingPlanSettings; targets: MarketingPlanTarget[] }> }
export interface GrainOperationWriter {
  saveElevatorCostOperation(farmId: string, key: string, cost: number | null, expectedUpdatedAt: string | null, context: FarmOperationContext): Promise<ElevatorCost>
  saveSettlementOperation?(value: GrainSettlement, context: FarmOperationContext): Promise<GrainSettlement>
  saveSettlementPaymentOperation?(value: GrainSettlementPayment, context: FarmOperationContext): Promise<GrainSettlementPayment>
  amendContractOperation?(current: GrainContract, request: Amendment, context: FarmOperationContext): Promise<void>
  saveLoadOperation(id: string, draft: GrainLoadDraft, context: FarmOperationContext): Promise<GrainLoad>; voidLoadOperation(loadId: string, reason: string, context: FarmOperationContext): Promise<LoadVoidResult> }
export class SupabaseGrainRepository implements GrainRepository, GrainOperationWriter {
  constructor(private readonly dependencies: { gateway: GrainDataGateway; fieldsRepository: FieldsRepository; getFarmId: () => Promise<string>; getOperationContext: () => Promise<FarmOperationContext>; verifyOperationContext: (expected: FarmOperationContext) => Promise<void>; verifySnapshotContext?: (expected: FarmOperationContext) => void; createId: () => string; clock: () => string }) {}
  private async operationFarmId(expected: FarmOperationContext) { await this.dependencies.verifyOperationContext(expected); return expected.farmId }
  private async fields() { return this.dependencies.fieldsRepository.getData() }
  private async operationFields(context: FarmOperationContext) {
    await this.dependencies.verifyOperationContext(context)
    const snapshot = this.dependencies.fieldsRepository.getSnapshot
    if (!snapshot) fail('Grain requires a side-effect-free Fields snapshot before saving.')
    const result = await snapshot!.call(this.dependencies.fieldsRepository, context)
    await this.dependencies.verifyOperationContext(context)
    if (result.source !== 'live' || result.data.farm.id !== context.farmId) fail('Grain could not load a current Fields snapshot before saving.')
    return result.data
  }
  private validateScope(value: PositionScope, farmId: string, fields: FieldsData) { privateRow(value, farmId, fields) }
  private async loadWorkspace(farmId: string, fields: FieldsData): Promise<GrainWorkspace> {
    const rows = await this.dependencies.gateway.loadWorkspace(farmId)
    if (fields.farm.id !== farmId) fail('Farm Rx could not verify the selected farm.')
    const costs = rows.grain_elevator_costs?.map(value => readElevatorCost(value, farmId)) ?? []
    if (new Set(costs.map(row => row.elevator_key)).size !== costs.length) fail()
    const data = ordered({ grain_elevator_costs: costs, production_estimates: rows.production_estimates.map(production), grain_contracts: rows.grain_contracts.map(contract), grain_contract_deliveries: rows.grain_contract_deliveries.map(contractDelivery), grain_settlements: (rows.grain_settlements ?? []).map(settlement), grain_settlement_payments: (rows.grain_settlement_payments ?? []).map(settlementPayment), grain_contract_attachments: (rows.grain_contract_attachments ?? []).map(contractAttachment), grain_loads: rows.grain_loads.map(grainLoad), marketing_plan_targets: rows.marketing_plan_targets.map(target), marketing_plan_settings: rows.marketing_plan_settings?.map((value) => marketingPlanSettings(value, farmId)), insurance_units: rows.insurance_units.map(insurance), grain_bins: rows.grain_bins.map(bin), bin_inventory: rows.bin_inventory.map(inventory), bin_transactions: rows.bin_transactions.map(binTransaction), cash_bids: rows.cash_bids.map(bid), usda_report_dates: rows.usda_report_dates.map(report), usda_market_reports: rows.usda_market_reports.map(marketReport), marketing_alert_rules: rows.marketing_alert_rules.map(alertRule), firm_offers: rows.firm_offers.map(offer), grain_alert_settings: alertSettings(rows.grain_alert_settings, farmId), grain_sale_limits: rows.grain_sale_limits.map(saleLimit), grain_carry_settings: carrySettings(rows.grain_carry_settings, farmId), grain_carry_grids: rows.grain_carry_grids.map(carryGrid), capabilities: rows.capabilities ?? { bin_movements: false, contract_price_finalization: false, contract_deliveries: false } })
    for (const row of [...data.production_estimates, ...data.grain_contracts, ...data.marketing_plan_targets, ...(data.marketing_plan_settings ?? []), ...data.insurance_units, ...data.cash_bids, ...data.marketing_alert_rules, ...data.firm_offers]) privateRow(row, farmId, fields)
    for (const row of data.grain_contract_attachments ?? []) if (row.farm_id !== farmId || !data.grain_contracts.some((item) => item.id === row.grain_contract_id)) fail('Farm Rx could not verify contract document access.')
    for (const row of data.grain_settlements ?? []) if (row.farm_id !== farmId) fail()
    for (const row of data.grain_settlement_payments ?? []) if (row.farm_id !== farmId || !(data.grain_settlements ?? []).some((settlement) => settlement.id === row.grain_settlement_id)) fail()
    for (const row of data.grain_bins) privateRow(row, farmId, fields)
    for (const row of data.grain_sale_limits) privateRow(row, farmId, fields)
    for (const row of data.grain_carry_grids) { privateRow(row, farmId, fields); if (!data.production_estimates.some((estimate) => estimate.id === row.production_estimate_id)) fail('Farm Rx found a carry grid for an unknown production estimate.') }
    const bins = new Map(data.grain_bins.map((row) => [row.id, row])); const inventories = new Set<string>()
    for (const row of data.bin_inventory) { privateRow(row, farmId, fields); if (!fields.commodities.some((item) => item.id === row.commodity_id) || !bins.has(row.grain_bin_id) || inventories.has(row.grain_bin_id) || row.bushels > bins.get(row.grain_bin_id)!.capacity_bu) fail(); inventories.add(row.grain_bin_id) }
    for (const row of data.bin_transactions) { privateRow(row, farmId, fields); if (!bins.has(row.grain_bin_id) || !fields.commodities.some((item) => item.id === row.commodity_id)) fail() }
    const targetIds = new Set<string>(); const targetMonths = new Set<string>(); const percent = new Map<string, number>()
    for (const row of data.marketing_plan_targets) { const key = scopeKey(row); if (targetIds.has(row.id) || targetMonths.has(`${key}|${row.target_month}`)) fail(); targetIds.add(row.id); targetMonths.add(`${key}|${row.target_month}`); percent.set(key, (percent.get(key) ?? 0) + row.target_pct_of_production) }
    const settingIds = new Set<string>(); const settingScopes = new Set<string>()
    for (const row of data.marketing_plan_settings ?? []) { const key = scopeKey(row); if (settingIds.has(row.id) || settingScopes.has(key) || validateMarketingPlanSettings(row, row.crop_year).length) fail('Farm Rx found invalid marketing plan settings.'); settingIds.add(row.id); settingScopes.add(key) }
    if ([...percent.values()].some((value) => value > MARKETING_PLAN_PERCENT_TOLERANCE)) fail('Farm Rx found a marketing plan above 100%.')
    return { ...data, production_estimates: data.production_estimates.map((value) => reconcile(value, fields)), fields }
  }
  async getData(): Promise<GrainWorkspace> { const farmId = await this.dependencies.getFarmId(); return this.loadWorkspace(farmId, await this.fields()) }
  /** Pure read for projections such as Today: the published context is verified around every boundary, Fields comes from its own
   * pure snapshot, and nothing is resolved, replayed, or written. The rows are whatever the database lets this member read. */
  async getSnapshot(context: FarmOperationContext): Promise<ReadOnlySnapshot<GrainWorkspace>> {
    const verify = () => this.dependencies.verifySnapshotContext?.(context)
    verify()
    const fieldsRepository = this.dependencies.fieldsRepository
    if (!fieldsRepository.getSnapshot) fail('Grain requires a side-effect-free Fields snapshot.')
    const fields = await fieldsRepository.getSnapshot!(context); verify()
    // A Fields snapshot served from its cache means the network failed under it; say so in the words the queued layer's transport
    // check recognizes, so it can answer from the read-only financial cache instead of surfacing a validation error.
    if (fields.source !== 'live') fail('Grain could not fetch a current Fields snapshot because the network is unavailable.')
    const data = await this.loadWorkspace(context.farmId, fields.data); verify()
    return { data, source: 'live' as const, capturedAt: this.dependencies.clock() }
  }
  private async operationWorkspace(context: FarmOperationContext, fields: FieldsData) { const workspace = await this.loadWorkspace(context.farmId, fields); await this.dependencies.verifyOperationContext(context); return workspace }
  async saveProductionEstimate(value: ProductionEstimate) { await this.saveProductionEstimateOperation(value, await this.dependencies.getOperationContext()) }
  async saveProductionEstimateOperation(value: ProductionEstimate, context: FarmOperationContext): Promise<ProductionEstimate> { const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context); const normalized = reconcile({ ...value, farm_id: farmId, planted_acres: null, expected_bushels: 0 }, fields); this.validateScope(normalized, farmId, fields); if (!uuid.test(normalized.id) || !Number.isFinite(normalized.aph_yield) || normalized.aph_yield <= 0 || (normalized.actual_bushels !== null && (!Number.isFinite(normalized.actual_bushels) || normalized.actual_bushels < 0)) || (normalized.drives_math === 'actual' && normalized.actual_bushels === null)) fail('APH must be above zero and actual bushels must be available before using actual production.'); const saved = production(await this.dependencies.gateway.upsertProductionEstimate(farmId, normalized, context)); privateRow(saved, farmId, fields); if (saved.id !== normalized.id || !sameScope(saved, normalized)) fail('Farm Rx could not confirm the production record saved.'); return reconcile(saved, fields) }
  async reconcileHarvestActual(value: ProductionEstimate, harvestActual: number) { await this.reconcileHarvestActualOperation(value, harvestActual, await this.dependencies.getOperationContext()) }
  async reconcileHarvestActualOperation(value: ProductionEstimate, harvestActual: number, context: FarmOperationContext): Promise<ProductionEstimate> { const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context); this.validateScope(value, farmId, fields); if (!uuid.test(value.id) || !Number.isFinite(harvestActual) || harvestActual < 0) fail('Farm Rx could not reconcile this harvest total.'); const saved = production(await this.dependencies.gateway.updateProductionActual(farmId, value.id, harvestActual, value.updated_at, context)); await this.dependencies.verifyOperationContext(context); privateRow(saved, farmId, fields); if (saved.id !== value.id || !sameScope(saved, value) || saved.actual_bushels !== harvestActual || saved.drives_math !== 'actual') fail('Farm Rx could not confirm the harvest total saved.'); return saved }
  async saveContract(value: GrainContract) { await this.saveContractOperation(value, await this.dependencies.getOperationContext()) }
  async attachContractDocument(contractId: string, file: File) {
    const context = await this.dependencies.getOperationContext()
    const farmId = await this.operationFarmId(context)
    const fields = await this.operationFields(context)
    const workspace = await this.operationWorkspace(context, fields)
    const current = workspace.grain_contracts.find((item) => item.id === contractId)
    if (!current) fail('Farm Rx could not find this contract in the selected farm.')
    if (!workspace.capabilities?.contract_documents) throw new Error('Contract documents arrive with the next database update.')
    const upload = this.dependencies.gateway.uploadContractAttachment
    if (!upload) throw new Error('Contract documents arrive with the next database update.')
    const saved = contractAttachment(await upload.call(this.dependencies.gateway, farmId, contractId, file, context))
    await this.dependencies.verifyOperationContext(context)
    if (saved.farm_id !== farmId || saved.grain_contract_id !== contractId) fail('Farm Rx could not confirm the contract document saved.')
  }
  async getContractDocumentUrl(contractId: string) {
    const context = await this.dependencies.getOperationContext()
    const farmId = await this.operationFarmId(context)
    const fields = await this.operationFields(context)
    const workspace = await this.operationWorkspace(context, fields)
    if (!workspace.grain_contracts.some((item) => item.id === contractId)) fail('Farm Rx could not find this contract in the selected farm.')
    if (!workspace.capabilities?.contract_documents) throw new Error('Contract documents arrive with the next database update.')
    const read = this.dependencies.gateway.getContractAttachmentUrl
    if (!read) throw new Error('Contract documents arrive with the next database update.')
    const url = await read.call(this.dependencies.gateway, farmId, contractId, context)
    await this.dependencies.verifyOperationContext(context)
    return url
  }
  async deleteContractDocument(contractId: string) {
    const context = await this.dependencies.getOperationContext()
    const farmId = await this.operationFarmId(context)
    const fields = await this.operationFields(context)
    const workspace = await this.operationWorkspace(context, fields)
    if (!workspace.grain_contracts.some((item) => item.id === contractId)) fail('Farm Rx could not find this contract in the selected farm.')
    if (!workspace.capabilities?.contract_documents) throw new Error('Contract documents arrive with the next database update.')
    const remove = this.dependencies.gateway.deleteContractAttachment
    if (!remove) throw new Error('Contract documents arrive with the next database update.')
    await remove.call(this.dependencies.gateway, farmId, contractId, context)
    await this.dependencies.verifyOperationContext(context)
  }
  async cancelContractDocumentUpload(contractId: string) {
    const context = await this.dependencies.getOperationContext()
    const farmId = await this.operationFarmId(context)
    const fields = await this.operationFields(context)
    const workspace = await this.operationWorkspace(context, fields)
    if (!workspace.grain_contracts.some((item) => item.id === contractId)) fail('Farm Rx could not find this contract in the selected farm.')
    if (!workspace.capabilities?.contract_documents) throw new Error('Contract documents arrive with the next database update.')
    const cancel = this.dependencies.gateway.cancelContractAttachmentUpload
    if (!cancel) throw new Error('Contract documents arrive with the next database update.')
    await cancel.call(this.dependencies.gateway, farmId, contractId, context)
    await this.dependencies.verifyOperationContext(context)
  }
  async listBinLots(binId: string): Promise<BinLotOnHand[] | null> {
    const context = await this.dependencies.getOperationContext()
    const read = this.dependencies.gateway.listBinLots
    if (!read) return null
    try {
      const raw = await read.call(this.dependencies.gateway, await this.operationFarmId(context), binId, context)
      // LD-4 repair (Codex P2 on 1883377): the context is verified again AFTER the response lands,
      // as every other read and write in this repository does. operationFarmId fences before the
      // request; nothing fenced after it. So a read still in flight when the account, the selected
      // farm or the access epoch changed could resolve into authoritativeLots and put the PREVIOUS
      // farm's bin quantities on screen -- private financial figures, on a form that would then
      // offer them as lots to haul. A read is not exempt from the epoch fence just because it
      // writes nothing.
      await this.dependencies.verifyOperationContext(context)
      // Null rather than an empty list when the function is not installed yet: "this bin holds
      // nothing" and "the database cannot answer" must not look the same to the form.
      return raw
        .map((entry) => entry as { commodity_id?: unknown; crop_year?: unknown; bushels?: unknown })
        .filter((entry) => typeof entry.commodity_id === 'string' && Number.isInteger(entry.crop_year) && Number.isFinite(Number(entry.bushels)))
        .map((entry) => ({ commodity_id: entry.commodity_id as string, crop_year: entry.crop_year as number, bushels: Number(entry.bushels) }))
        // LD-4 repair (Codex P2 on 46d5252): a lot the bin has emptied is KEPT here, at zero.
        // public.bin_lots returns it on purpose, and save_grain_load accepts it when the farmer
        // names it explicitly -- which is how a historical ticket that moves nothing gets recorded
        // against the year it really was. Filtering it out here quietly removed that path, and
        // contradicted this tranche's own written limit. Defaulting still uses positive lots only;
        // that narrowing belongs to the caller, which knows whether the load moves bushels.
        .sort((a, b) => b.crop_year - a.crop_year || a.commodity_id.localeCompare(b.commodity_id))
    } catch (error) {
      if (functionMissing(error as { code?: string })) return null
      throw error
    }
  }
  async listLoadTrucks(): Promise<LoadTruck[]> {
    const context = await this.dependencies.getOperationContext()
    const read = this.dependencies.gateway.listLoadTrucks
    if (!read) return []
    const raw = await read.call(this.dependencies.gateway, await this.operationFarmId(context), context)
    return raw.map(loadTruck)
  }
  async listHarvestLoads(): Promise<{ loads: GrainLoad[]; complete: boolean }> {
    const context = await this.dependencies.getOperationContext()
    const read = this.dependencies.gateway.listHarvestLoads
    if (!read) return { loads: [], complete: true }
    const farmId = await this.operationFarmId(context)
    const raw = await read.call(this.dependencies.gateway, farmId, context)
    // The gateway reads past the bound (readAllPages stops only after more than it) precisely so this
    // can tell a full answer from a truncated one. A summed figure that is quietly short is worse than one that says it is short.
    const complete = raw.length <= HARVEST_LOAD_SUM_LIMIT
    const loads = raw.slice(0, HARVEST_LOAD_SUM_LIMIT).map(grainLoad)
    // Same farm check every other private read makes: a row from another farm is never displayed.
    for (const load of loads) if (load.farm_id !== farmId) fail('Farm Rx could not verify the farm for these loads.')
    return { loads, complete }
  }
  /** LD-2: name the crop year of a movement that predates the column. The server is the only place
   * that decides whether the answer is allowed -- it is owner-only, one-way, and refused when the
   * year would be left short -- so this sends it and reports back what came home. */
  async amendContract(current: GrainContract, request: Amendment) {
    return this.amendContractOperation(current, request, await this.dependencies.getOperationContext())
  }
  async amendContractOperation(current: GrainContract, request: Amendment, context: FarmOperationContext) {
    const farmId = await this.operationFarmId(context)
    const gateway = this.dependencies.gateway
    if (farmId !== current.farm_id || !gateway.amendContractRpc) throw new Error('Reload this farm before saving a change.')
    const raw = await gateway.amendContractRpc(farmId, current.id, current.updated_at, request, context)
    await this.dependencies.verifyOperationContext(context)
    const saved = contract(raw)
    if (saved.id !== current.id || saved.farm_id !== farmId || !saved.marketing_history?.some(entry => entry.request.id === request.id))
      fail('Could not confirm this amendment. Reload before trying again.')
  }
  async assignBinMovementCropYear(transactionId: string, cropYear: number): Promise<BinTransaction> {
    const context = await this.dependencies.getOperationContext()
    const farmId = await this.operationFarmId(context)
    const problem = validateAssignedCropYear(cropYear)
    if (!uuid.test(transactionId) || problem) fail(problem ?? 'Farm Rx could not name the crop year for this movement.')
    const write = this.dependencies.gateway.assignBinMovementCropYearRpc
    if (!write) throw new Error(CROP_YEAR_RECONCILE_PENDING)
    let raw: unknown
    try {
      raw = await write.call(this.dependencies.gateway, farmId, transactionId, cropYear, context)
    } catch (error) {
      const candidate = error as { code?: unknown; message?: unknown }
      if ((candidate.code === '42883' || candidate.code === 'PGRST202') && /assign_bin_movement_crop_year/i.test(String(candidate.message ?? ''))) {
        throw new Error(CROP_YEAR_RECONCILE_PENDING)
      }
      throw error
    }
    await this.dependencies.verifyOperationContext(context)
    const saved = binTransaction(raw)
    if (saved.farm_id !== farmId || saved.id !== transactionId || saved.crop_year !== cropYear) {
      fail('Farm Rx could not confirm the crop year was named.')
    }
    return saved
  }
  async saveLoad(id: string, draft: GrainLoadDraft) { return this.saveLoadOperation(id, draft, await this.dependencies.getOperationContext()) }
  // The id belongs to the ticket, not to the attempt: the caller keeps one across every retry, and the
  // server replays rather than writing a second load. The workspace-dependent rules (which lot the
  // origin names, whether the contract matches it) are settled on the server under a row lock, so
  // only the shape is checked here.
  async saveLoadOperation(loadId: string, draft: GrainLoadDraft, context: FarmOperationContext): Promise<GrainLoad> {
    const farmId = await this.operationFarmId(context)
    const fields = await this.operationFields(context)
    if (!uuid.test(loadId)) fail('Farm Rx could not record this load.')
    const problems = validateGrainLoadShape(draft)
    if (problems.length) fail(problems[0])
    const write = this.dependencies.gateway.saveGrainLoadRpc
    if (!write) throw new Error(LOAD_RECORD_PENDING)
    let raw: unknown
    try { raw = await write.call(this.dependencies.gateway, farmId, loadId, draft, context) }
    catch (error) { throw loadRecordError(error) }
    await this.dependencies.verifyOperationContext(context)
    const saved = grainLoad(raw)
    privateRow(saved, farmId, fields)
    if (saved.id !== loadId) fail('Farm Rx could not confirm the load was recorded.')
    return saved
  }
  async saveSettlement(value: GrainSettlement) { return this.saveSettlementOperation(value, await this.dependencies.getOperationContext()) }
  async saveSettlementOperation(value: GrainSettlement, context: FarmOperationContext): Promise<GrainSettlement> {
    const farmId = await this.operationFarmId(context)
    if (!this.dependencies.gateway.saveGrainSettlementRpc) throw new Error('Grain settlements arrive with the next database update.')
    if (!uuid.test(value.id) || !uuid.test(value.farm_id) || value.farm_id !== farmId || ((value.grain_load_id === null) === (value.grain_contract_delivery_id === null)) || !Number.isFinite(value.wet_bushels) || value.wet_bushels <= 0 || !Number.isFinite(value.dry_bushels) || value.dry_bushels <= 0 || value.dry_bushels > value.wet_bushels || !Number.isFinite(value.paid_bushels) || value.paid_bushels < 0 || value.paid_bushels > value.dry_bushels || !Number.isFinite(value.price_dollars_per_bu) || value.price_dollars_per_bu < 0) fail('Check the settlement values.')
    const saved = settlement(await this.dependencies.gateway.saveGrainSettlementRpc(farmId, value, context)); await this.dependencies.verifyOperationContext(context); if (saved.id !== value.id || saved.farm_id !== farmId) fail('Farm Rx could not confirm the settlement.'); return saved
  }
  async saveSettlementPayment(value: GrainSettlementPayment) { return this.saveSettlementPaymentOperation(value, await this.dependencies.getOperationContext()) }
  async saveSettlementPaymentOperation(value: GrainSettlementPayment, context: FarmOperationContext): Promise<GrainSettlementPayment> {
    const farmId = await this.operationFarmId(context)
    if (!this.dependencies.gateway.saveGrainSettlementPaymentRpc) throw new Error('Grain payments arrive with the next database update.')
    if (!uuid.test(value.id) || !uuid.test(value.farm_id) || value.farm_id !== farmId || !uuid.test(value.grain_settlement_id) || !Number.isSafeInteger(value.amount_cents) || value.amount_cents <= 0) fail('Check the payment values.')
    const saved = settlementPayment(await this.dependencies.gateway.saveGrainSettlementPaymentRpc(farmId, value, context)); await this.dependencies.verifyOperationContext(context); if (saved.id !== value.id || saved.farm_id !== farmId) fail('Farm Rx could not confirm the payment.'); return saved
  }
  async voidLoad(loadId: string, reason: string) { return this.voidLoadOperation(loadId, reason, await this.dependencies.getOperationContext()) }
  async voidLoadOperation(loadId: string, reason: string, context: FarmOperationContext): Promise<LoadVoidResult> {
    const farmId = await this.operationFarmId(context)
    const fields = await this.operationFields(context)
    const trimmed = reason.trim()
    const problem = validateLoadVoidReason(trimmed)
    if (!uuid.test(loadId) || problem) fail(problem ?? 'Farm Rx could not void this load.')
    const write = this.dependencies.gateway.voidGrainLoadRpc
    if (!write) throw new Error(LOAD_RECORD_PENDING)
    let raw: unknown
    try { raw = await write.call(this.dependencies.gateway, farmId, loadId, trimmed, context) }
    catch (error) { throw loadRecordError(error) }
    await this.dependencies.verifyOperationContext(context)
    const result = raw && typeof raw === 'object' ? raw as { status?: unknown; load?: unknown; blocked_by?: unknown } : null
    const status = result?.status === 'blocked' ? 'blocked' as const : 'voided' as const
    // LD-2: a blocked void names the later movements standing in the way, and changed nothing at
    // all. Anything the server did not send in the shape we expect is dropped rather than guessed.
    const blockedBy = Array.isArray(result?.blocked_by) ? result.blocked_by.flatMap((entry): LoadVoidBlocker[] => {
      if (!entry || typeof entry !== 'object') return []
      const candidate = entry as Record<string, unknown>
      const direction = candidate.direction
      if (typeof candidate.id !== 'string' || typeof candidate.grain_bin_id !== 'string') return []
      if (direction !== 'in' && direction !== 'out') return []
      const bushels = Number(candidate.bushels)
      if (!Number.isFinite(bushels)) return []
      const cropYear = candidate.crop_year === null || candidate.crop_year === undefined ? null : Number(candidate.crop_year)
      return [{
        id: candidate.id,
        grain_bin_id: candidate.grain_bin_id,
        direction,
        bushels,
        commodity_id: typeof candidate.commodity_id === 'string' ? candidate.commodity_id : '',
        crop_year: cropYear !== null && Number.isFinite(cropYear) ? cropYear : null,
        occurred_on: typeof candidate.occurred_on === 'string' ? candidate.occurred_on : '',
        source_kind: typeof candidate.source_kind === 'string' ? candidate.source_kind : null,
      }]
    }) : []
    const blockedReason = typeof (result as { reason?: unknown } | null)?.reason === 'string' ? (result as { reason: string }).reason : null
    const load = result?.load ? grainLoad(result.load) : null
    if (load) privateRow(load, farmId, fields)
    if (status === 'voided' && (!load || load.voided_at === null)) fail('Farm Rx could not confirm the load was voided.')
    // A blocked void must not look like a success: the ticket is still live and still counting.
    if (status === 'blocked' && load && load.voided_at !== null) fail('Farm Rx could not confirm what happened to this load.')
    return { status, load, blockedBy, reason: blockedReason }
  }
  async recordContractDelivery(value: GrainContractDelivery) { await this.recordContractDeliveryOperation(value, await this.dependencies.getOperationContext()) }
  async recordContractDeliveryOperation(value: GrainContractDelivery, context: FarmOperationContext): Promise<GrainContractDelivery> { const farmId = await this.operationFarmId(context); if (!uuid.test(value.id) || !uuid.test(value.grain_contract_id) || !Number.isFinite(value.bushels) || value.bushels <= 0) fail('Farm Rx could not record this delivery.'); const write = this.dependencies.gateway.appendContractDeliveryRpc; if (!write) throw new Error('Delivery tracking arrives with the next database update.'); let raw: unknown; try { raw = await write.call(this.dependencies.gateway, farmId, { ...value, farm_id: farmId, note: value.note?.trim() || null }, value.allow_overdelivery === true, context) } catch (error) { const candidate = error as { code?: unknown; message?: unknown }; if ((candidate.code === '42P01' || candidate.code === 'PGRST205' || candidate.code === '42883' || candidate.code === 'PGRST202') && /(?:grain_contract_deliveries|record_grain_contract_delivery)/i.test(String(candidate.message ?? ''))) throw new Error('Delivery tracking arrives with the next database update.'); throw error } await this.dependencies.verifyOperationContext(context); return contractDelivery(raw) }
  async finalizeContractPriceLeg(contractId: string, leg: 'futures_price' | 'basis', value: number) { await this.finalizeContractPriceLegOperation(contractId, leg, value, await this.dependencies.getOperationContext()) }
  async editContract(contractId: string, reason: string, changes: GrainContractCorrection, expectedUpdatedAt: string, operationId: string) { return this.editContractOperation(contractId, reason, changes, expectedUpdatedAt, operationId, await this.dependencies.getOperationContext()) }
  async editContractOperation(contractId: string, reason: string, changes: GrainContractCorrection, expectedUpdatedAt: string, operationId: string, context: FarmOperationContext): Promise<GrainContract> { const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context); const trimmedReason = reason.trim(); if (!uuid.test(contractId) || !uuid.test(operationId) || validateContractCorrectionReason(trimmedReason)) fail(validateContractCorrectionReason(trimmedReason) ?? 'Farm Rx could not change this contract.'); const payload = correctionPayload(changes); if (!Object.keys(payload).length) fail('Change something before saving this correction.'); const write = this.dependencies.gateway.editContractRpc; if (!write) throw new Error(CONTRACT_REPAIR_PENDING); let raw: unknown; try { raw = await write.call(this.dependencies.gateway, farmId, contractId, trimmedReason, payload, expectedUpdatedAt, operationId, context) } catch (error) { throw contractRepairError(error) } await this.dependencies.verifyOperationContext(context); const saved = contract(raw); privateRow(saved, farmId, fields); if (saved.id !== contractId) fail('Farm Rx could not confirm the contract changed.'); return saved }
  async deleteContract(contractId: string, reason: string, expectedUpdatedAt: string, operationId: string) { return this.deleteContractOperation(contractId, reason, expectedUpdatedAt, operationId, await this.dependencies.getOperationContext()) }
  async deleteContractOperation(contractId: string, reason: string, expectedUpdatedAt: string, operationId: string, context: FarmOperationContext): Promise<ContractDeleteResult> { const farmId = await this.operationFarmId(context); const trimmedReason = reason.trim(); if (!uuid.test(contractId) || !uuid.test(operationId) || validateContractCorrectionReason(trimmedReason)) fail(validateContractCorrectionReason(trimmedReason) ?? 'Farm Rx could not delete this contract.'); const write = this.dependencies.gateway.deleteContractRpc; if (!write) throw new Error(CONTRACT_REPAIR_PENDING); let raw: unknown; try { raw = await write.call(this.dependencies.gateway, farmId, contractId, trimmedReason, expectedUpdatedAt, operationId, context) } catch (error) { throw contractRepairError(error) } await this.dependencies.verifyOperationContext(context); const result = raw && typeof raw === 'object' ? raw as { reopened_firm_offer_id?: unknown; reopened_firm_offer_status?: unknown } : null; const reopened = typeof result?.reopened_firm_offer_id === 'string' ? result.reopened_firm_offer_id : null; const status = typeof result?.reopened_firm_offer_status === 'string' ? result.reopened_firm_offer_status : null; return { reopenedFirmOfferId: reopened, reopenedFirmOfferStatus: status } }
  async finalizeContractPriceLegOperation(contractId: string, leg: 'futures_price' | 'basis', value: number, context: FarmOperationContext): Promise<GrainContract> { const farmId = await this.operationFarmId(context); if (!uuid.test(contractId) || !Number.isFinite(value) || (leg !== 'basis' && leg !== 'futures_price') || (leg === 'futures_price' && value <= 0)) fail(leg === 'basis' ? 'Enter a valid basis.' : 'Enter a futures price above zero.'); const write = this.dependencies.gateway.finalizeContractPriceLegRpc; if (!write) throw new Error('Price finalization arrives with the next database update.'); let raw: unknown; try { raw = await write.call(this.dependencies.gateway, farmId, contractId, leg, value, context) } catch (error) { const candidate = error as { code?: unknown; message?: unknown }; if ((candidate.code === '42883' || candidate.code === 'PGRST202') && /finalize_contract_price_leg/i.test(String(candidate.message ?? ''))) throw new Error('Price finalization arrives with the next database update.'); throw error } await this.dependencies.verifyOperationContext(context); return contract(raw) }
  async saveContractOperation(value: GrainContract, context: FarmOperationContext): Promise<GrainContract> { const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context); const normalized = { ...value, farm_id: farmId }; this.validateScope(normalized, farmId, fields); if (!uuid.test(normalized.id) || validateGrainContract(normalized, new Set(fields.commodities.map((item) => item.id))).length) fail('Farm Rx could not save this grain contract.'); const saved = contract(await this.dependencies.gateway.upsertContract(farmId, normalized, context)); privateRow(saved, farmId, fields); if (saved.id !== normalized.id || !sameScope(saved, normalized) || (saved.delivery_cost_per_bushel ?? null) !== (normalized.delivery_cost_per_bushel ?? null) || validateGrainContract(saved, new Set(fields.commodities.map((item) => item.id))).length) fail('Farm Rx could not confirm the grain contract saved.'); return saved }
  async saveMarketingPlanTarget(value: MarketingPlanTarget) { const context = await this.dependencies.getOperationContext(); const workspace = await this.getData(); const farmId = await this.operationFarmId(context); const normalized = { ...value, farm_id: farmId }; this.validateScope(normalized, farmId, workspace.fields); validateTarget(normalized); const rows = workspace.marketing_plan_targets.filter((row) => !sameScope(row, normalized) || row.id !== normalized.id).concat(normalized); await this.replaceMarketingPlanOperation(normalized, rows.filter((row) => sameScope(row, normalized)), context) }
  async saveMarketingPlanSettings(scopeValue: PositionScope, settings: MarketingPlanSettingValues, expectedUpdatedAt: string | null): Promise<MarketingPlanSettings> { return this.saveMarketingPlanSettingsOperation(scopeValue, settings, expectedUpdatedAt, await this.dependencies.getOperationContext()) }
  async saveElevatorCost(...args: Parameters<GrainRepository['saveElevatorCost']>) {
    return this.saveElevatorCostOperation(...args, await this.dependencies.getOperationContext())
  }
  async saveElevatorCostOperation(farmId: string, key: string, cost: number | null, expectedUpdatedAt: string | null, context: FarmOperationContext) {
    if (farmId !== await this.operationFarmId(context)) fail('The selected farm changed.')
    validateElevatorCost(key, cost)
    nullableStamp(expectedUpdatedAt)
    let result: unknown
    try {
      result = await this.dependencies.gateway.saveElevatorCost(farmId, key, cost, expectedUpdatedAt, context)
    } catch (error) {
      if (functionMissing(error as { code?: string })) fail('ELEVATOR_COST_UPDATE_REQUIRED')
      if (!isTransportFailure(error, false)) throw error
      // A lost reply can follow a commit. Check the stored row once, never replay the write.
      await this.dependencies.verifyOperationContext(context)
      const rows = await this.dependencies.gateway.loadWorkspace(farmId).catch(() => null)
      result = rows?.grain_elevator_costs?.find(row => object(row).elevator_key === key)
    }
    await this.dependencies.verifyOperationContext(context)
    if (!result) fail('ELEVATOR_COST_UNCONFIRMED')
    const saved = readElevatorCost(result, farmId)
    if (saved.elevator_key !== key || saved.cost_per_bushel !== cost || saved.updated_at === expectedUpdatedAt) fail('ELEVATOR_COST_UNCONFIRMED')
    return saved
  }
  async saveMarketingPlan(scope: PositionScope, settings: MarketingPlanSettingValues, expectedUpdatedAt: string | null, expectedTargets: MarketingPlanTarget[], newTargets: MarketingPlanTarget[]): Promise<{ settings: MarketingPlanSettings; targets: MarketingPlanTarget[] }> { return this.saveMarketingPlanOperation(scope, settings, expectedUpdatedAt, expectedTargets, newTargets, await this.dependencies.getOperationContext()) }
  async saveMarketingPlanOperation(scope: PositionScope, settings: MarketingPlanSettingValues, expectedUpdatedAt: string | null, expectedTargets: MarketingPlanTarget[], newTargets: MarketingPlanTarget[], context: FarmOperationContext): Promise<{ settings: MarketingPlanSettings; targets: MarketingPlanTarget[] }> {
    const farmId = await this.operationFarmId(context)
    const fields = await this.operationFields(context)
    if (scope.farm_id !== farmId) fail('Reopen the marketing plan for the selected farm.')
    this.validateScope(scope, farmId, fields)
    if (expectedUpdatedAt !== null && (typeof expectedUpdatedAt !== 'string' || Number.isNaN(Date.parse(expectedUpdatedAt)))) fail('Reload the marketing plan before saving.')
    if (validateMarketingPlanSettings(settings, scope.crop_year).length) fail('Check the harvest, storage, cash need, and monthly delivery settings.')
    const expectedIds = new Set<string>()
    for (const item of expectedTargets) {
      if (!sameScope(item, scope) || !uuid.test(item.id) || expectedIds.has(item.id) || typeof item.updated_at !== 'string' || Number.isNaN(Date.parse(item.updated_at))) fail('Reload the marketing plan before saving.')
      expectedIds.add(item.id)
    }
    const ids = new Set<string>()
    const months = new Set<string>()
    for (const item of newTargets) {
      if (!sameScope(item, scope) || !uuid.test(item.id) || ids.has(item.id) || expectedIds.has(item.id) || months.has(item.target_month)) fail('Farm Rx could not add these marketing targets.')
      ids.add(item.id)
      months.add(item.target_month)
      validateTarget(item)
    }
    const sameTarget = (left: MarketingPlanTarget, right: MarketingPlanTarget) =>
      left.id === right.id && left.target_month === right.target_month &&
      left.target_pct_of_production === right.target_pct_of_production && left.target_price === right.target_price &&
      left.breakeven_relative_pct === right.breakeven_relative_pct && left.deadline === right.deadline && left.notes === right.notes
    const matches = (row: MarketingPlanSettings) =>
      sameScope(row, scope) && row.updated_at !== expectedUpdatedAt &&
      row.harvest_month === settings.harvest_month && row.pre_harvest_limit_pct === settings.pre_harvest_limit_pct &&
      row.storage_capacity_bushels === settings.storage_capacity_bushels && row.cash_needed_by === settings.cash_needed_by &&
      row.cash_need_amount === settings.cash_need_amount &&
      Object.keys(row.timing_by_month).length === Object.keys(settings.timing_by_month).length &&
      Object.entries(settings.timing_by_month).every(([month, value]) =>
        row.timing_by_month[month]?.delivery_month === value.delivery_month && row.timing_by_month[month]?.payment_date === value.payment_date)

    let saved: { settings: MarketingPlanSettings; targets: MarketingPlanTarget[] }
    try {
      const raw = object(await this.dependencies.gateway.saveMarketingPlanAndTargets({
        farmId, scope, settings, expectedUpdatedAt, expectedTargets, newTargets, context,
      }))
      const targetRows = required(raw, 'targets')
      if (!Array.isArray(targetRows)) return fail('Farm Rx could not confirm the marketing targets were saved.')
      saved = { settings: marketingPlanSettings(required(raw, 'settings'), farmId), targets: targetRows.map(target) }
    } catch (error) {
      if (functionMissing(error as { code?: string })) throw new Error('A combined marketing-plan save needs the latest Farm Rx update. Your plan was not saved.')
      if (!isTransportFailure(error, false)) throw error
      // A reply can be lost after commit. Verify the exact plan without repeating the write.
      await this.dependencies.verifyOperationContext(context)
      const current = await this.loadWorkspace(farmId, fields).catch(() => null)
      await this.dependencies.verifyOperationContext(context)
      const row = current?.marketing_plan_settings?.find(item => sameScope(item, scope))
      const actual = current?.marketing_plan_targets.filter(item => sameScope(item, scope)) ?? []
      const planned = [...expectedTargets, ...newTargets]
      if (!row || !matches(row) || actual.length !== planned.length ||
          !planned.every(item => actual.some(target => sameTarget(target, item)))) throw error
      saved = { settings: row, targets: actual.filter(item => ids.has(item.id)) }
    }
    await this.dependencies.verifyOperationContext(context)
    privateRow(saved.settings, farmId, fields)
    if (!matches(saved.settings)) fail('Farm Rx could not confirm the marketing plan settings saved.')
    for (const item of saved.targets) {
      privateRow(item, farmId, fields)
      if (!sameScope(item, scope)) fail('Farm Rx could not confirm the marketing targets were saved.')
    }
    if (saved.targets.length !== newTargets.length || newTargets.some(item => !saved.targets.some(row => sameTarget(row, item)))) fail('Farm Rx could not confirm the marketing targets were saved.')
    return saved
  }
  async saveMarketingPlanSettingsOperation(scopeValue: PositionScope, settings: MarketingPlanSettingValues, expectedUpdatedAt: string | null, context: FarmOperationContext): Promise<MarketingPlanSettings> {
    const farmId = await this.operationFarmId(context)
    const fields = await this.operationFields(context)
    if (scopeValue.farm_id !== farmId) fail('These plan checks belong to another farm.')
    const boundScope = scopeValue
    this.validateScope(boundScope, farmId, fields)
    if (!Number.isInteger(boundScope.crop_year) || boundScope.crop_year < 1900 || boundScope.crop_year > 2200
      || boundScope.enterprise_label !== null && (!boundScope.enterprise_label.trim() || boundScope.enterprise_label !== boundScope.enterprise_label.trim() || boundScope.enterprise_label.length > 160)) {
      fail('Choose a valid crop and enterprise for these marketing settings.')
    }
    if (expectedUpdatedAt !== null && (typeof expectedUpdatedAt !== 'string' || Number.isNaN(Date.parse(expectedUpdatedAt)))) fail('Reload the marketing settings before saving.')
    const errors = validateMarketingPlanSettings(settings, boundScope.crop_year)
    if (errors.length) fail('Check the harvest, storage, cash need, and monthly delivery settings.')
    const write = this.dependencies.gateway.saveMarketingPlanSettings
    if (!write) throw new Error('Marketing plan settings arrive with the next database update.')
    let raw: unknown
    try { raw = await write.call(this.dependencies.gateway, { farmId, scope: boundScope, settings, expectedUpdatedAt, context }) }
    catch (error) { if (functionMissing(error as { code?: string })) throw new Error('Marketing plan settings arrive with the next database update.'); throw error }
    await this.dependencies.verifyOperationContext(context)
    const saved = marketingPlanSettings(raw, farmId)
    privateRow(saved, farmId, fields)
    if (!sameScope(saved, boundScope) || saved.updated_at === expectedUpdatedAt ||
      saved.harvest_month !== settings.harvest_month || saved.pre_harvest_limit_pct !== settings.pre_harvest_limit_pct ||
      saved.storage_capacity_bushels !== settings.storage_capacity_bushels || saved.cash_needed_by !== settings.cash_needed_by ||
      saved.cash_need_amount !== settings.cash_need_amount ||
      Object.keys(saved.timing_by_month).length !== Object.keys(settings.timing_by_month).length ||
      Object.entries(settings.timing_by_month).some(([month, timing]) =>
        saved.timing_by_month[month]?.delivery_month !== timing.delivery_month || saved.timing_by_month[month]?.payment_date !== timing.payment_date)
    ) fail('Farm Rx could not confirm the marketing plan settings saved.')
    return saved
  }
  async replaceMarketingPlanTargets(scope: PositionScope, targets: MarketingPlanTarget[]) { await this.replaceMarketingPlanOperation(scope, targets, await this.dependencies.getOperationContext()) }
  async appendMarketingPlanTargets(scope: PositionScope, targets: MarketingPlanTarget[]) {
    const context = await this.dependencies.getOperationContext()
    const farmId = await this.operationFarmId(context)
    const fields = await this.operationFields(context)
    const bound = { farm_id: farmId, crop_year: scope.crop_year, commodity_id: scope.commodity_id, operating_entity_id: scope.operating_entity_id, enterprise_label: scope.enterprise_label }
    this.validateScope(bound, farmId, fields)
    const ids = new Set<string>()
    const months = new Set<string>()
    if (scope.farm_id !== farmId) fail('Reopen the marketing plan for the selected farm.')
    for (const item of targets) {
      if (!sameScope(item, bound) || !uuid.test(item.id) || ids.has(item.id) || months.has(item.target_month)) fail('Farm Rx could not add these marketing targets.')
      ids.add(item.id)
      months.add(item.target_month)
      validateTarget(item)
    }
    const confirmed = (saved: MarketingPlanTarget[]) => targets.length > 0 && targets.every(item => saved.some(row =>
      sameScope(row, bound) && row.id === item.id && row.target_month === item.target_month &&
      row.target_pct_of_production === item.target_pct_of_production && row.target_price === item.target_price &&
      row.breakeven_relative_pct === item.breakeven_relative_pct && row.notes === item.notes && row.deadline === item.deadline))
    let saved: MarketingPlanTarget[]
    try {
      saved = (await this.dependencies.gateway.appendMarketingPlan({ farmId, scope: bound, targets, context })).map(target)
    } catch (error) {
      // A response can be lost after commit. Read back the exact IDs and terms without replaying a write.
      await this.dependencies.verifyOperationContext(context)
      const current = await this.loadWorkspace(farmId, fields).catch(() => null)
      await this.dependencies.verifyOperationContext(context)
      if (current && confirmed(current.marketing_plan_targets)) return
      throw error
    }
    await this.dependencies.verifyOperationContext(context)
    for (const item of saved) { privateRow(item, farmId, fields); if (!sameScope(item, bound)) fail() }
    if (!confirmed(saved)) fail('Farm Rx could not confirm the marketing targets were added.')
  }
  async replaceMarketingPlanOperation(scope: PositionScope, targets: MarketingPlanTarget[], context: FarmOperationContext): Promise<MarketingPlanTarget[]> { const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context); const bound = { ...scope, farm_id: farmId }; this.validateScope(bound, farmId, fields); const ids = new Set<string>(); const months = new Set<string>(); for (const item of targets) if (!sameScope({ ...item, farm_id: farmId }, bound)) fail('Farm Rx could not save this marketing plan.'); const normalized = targets.map((item) => ({ ...item, ...bound })); for (const item of normalized) { if (!uuid.test(item.id) || ids.has(item.id) || months.has(item.target_month)) fail('Farm Rx could not save this marketing plan.'); ids.add(item.id); months.add(item.target_month); validateTarget(item) } if (normalized.reduce((sum, item) => sum + item.target_pct_of_production, 0) > MARKETING_PLAN_PERCENT_TOLERANCE) fail('Marketing plan percentages cannot exceed 100%.'); const saved = (await this.dependencies.gateway.replaceMarketingPlan({ farmId, scope: bound, targets: normalized, context })).map(target); const expected = normalized.map((item) => `${item.id}|${item.target_month}`).sort(); const actual = saved.map((item) => `${item.id}|${item.target_month}`).sort(); for (const item of saved) { privateRow(item, farmId, fields); if (!sameScope(item, bound)) fail() } if (expected.length !== actual.length || expected.some((item, index) => item !== actual[index])) fail('Farm Rx could not confirm the marketing plan saved.'); return saved }
  async saveCashBid(value: CashBid) { await this.saveCashBidOperation(value, await this.dependencies.getOperationContext()) }
  async saveCashBidOperation(value: CashBid, context: FarmOperationContext): Promise<CashBid> { const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context); const normalized = { ...value, farm_id: farmId }; privateRow(normalized, farmId, fields); if (!uuid.test(normalized.id) || !normalized.elevator.trim() || (normalized.basis !== null && !Number.isFinite(normalized.basis)) || (normalized.cash_price !== null && (!Number.isFinite(normalized.cash_price) || normalized.cash_price < 0)) || (normalized.cash_price === null && normalized.basis === null) || (normalized.delivery_start && normalized.delivery_end && normalized.delivery_end < normalized.delivery_start)) fail('Enter a cash price or basis and a valid delivery window.'); let saved: CashBid; try { saved = bid(await this.dependencies.gateway.upsertCashBid(farmId, normalized, context)); } catch (error) { if (normalized.basis === null && error && typeof error === 'object' && 'code' in error && error.code === '23502') fail('Update Farm Rx before saving a cash bid without basis.'); throw error } privateRow(saved, farmId, fields); if (saved.id !== normalized.id || saved.farm_id !== normalized.farm_id || saved.commodity_id !== normalized.commodity_id || (saved.basis === null) !== (normalized.basis === null) || (saved.cash_price === null) !== (normalized.cash_price === null)) fail('Farm Rx could not confirm the cash bid saved.'); return saved }
  async saveMarketingAlertRule(value: MarketingAlertRule) { await this.saveMarketingAlertRuleOperation(value, await this.dependencies.getOperationContext()) }
  async saveMarketingAlertRuleOperation(value: MarketingAlertRule, context: FarmOperationContext): Promise<MarketingAlertRule> { const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context); const normalized = { ...value, farm_id: farmId, message: value.message?.trim() || null }; this.validateScope(normalized, farmId, fields); if (!uuid.test(normalized.id) || validateMarketingAlertRule(normalized).length) fail('Farm Rx could not save this marketing alert rule.'); const saved = alertRule(await this.dependencies.gateway.upsertMarketingAlertRule(farmId, normalized, context)); privateRow(saved, farmId, fields); if (saved.id !== normalized.id || !sameScope(saved, normalized) || validateMarketingAlertRule(saved).length) fail('Farm Rx could not confirm the marketing alert rule saved.'); return saved }
  async deleteMarketingAlertRule(id: string) { await this.deleteMarketingAlertRuleOperation(id, await this.dependencies.getOperationContext()) }
  async deleteMarketingAlertRuleOperation(id: string, context: FarmOperationContext) { if (!uuid.test(id)) fail('Farm Rx could not remove this marketing alert rule.'); const farmId = await this.operationFarmId(context); await this.dependencies.gateway.deleteMarketingAlertRule(farmId, id, context) }
  async saveFirmOffer(value: FirmOffer) { await this.saveFirmOfferOperation(value, await this.dependencies.getOperationContext()) }
  async fillFirmOffer(value: FirmOffer, proposedContract: GrainContract) { return this.fillFirmOfferOperation(value, proposedContract, await this.dependencies.getOperationContext()) }
  async fillFirmOfferOperation(value: FirmOffer, proposedContract: GrainContract, context: FarmOperationContext) {
    const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context); await this.dependencies.verifyOperationContext(context); const offerValue = { ...value, farm_id: farmId }; const contractValue = { ...proposedContract, farm_id: farmId }
    this.validateScope(offerValue, farmId, fields); this.validateScope(contractValue, farmId, fields)
    if (!uuid.test(offerValue.id) || !uuid.test(contractValue.id) || validateFirmOffer(offerValue).length || validateGrainContract(contractValue, new Set(fields.commodities.map((item) => item.id))).length) fail('Farm Rx could not record this firm-offer sale.')
    try {
      const raw = await this.dependencies.gateway.fillFirmOffer(farmId, offerValue.id, contractValue, context, farmCalendarDate(new Date(), fields.farm.time_zone), offerValue); await this.dependencies.verifyOperationContext(context); const response = object(raw); const savedContract = contract(required(response, 'contract')); const savedOffer = offer(required(response, 'offer'))
      if (!sameScope(savedContract, offerValue) || savedOffer.id !== offerValue.id || savedOffer.status !== 'filled' || savedOffer.filled_contract_id !== savedContract.id) fail('Farm Rx could not confirm the firm offer was filled.')
      return { contract: savedContract, offer: savedOffer }
    } catch (error) {
      const candidate = error as { code?: unknown; message?: unknown }
      const message = typeof candidate?.message === 'string' ? candidate.message : ''
      if ((candidate?.code === '42883' || candidate?.code === 'PGRST202') && /(?:function .*fill_firm_offer.*does not exist|could not find the function .*fill_firm_offer)/i.test(message)) throw new Error('FIRM_OFFER_FILL_RPC_UNAVAILABLE')
      throw error
    }
  }
  async saveFirmOfferOperation(value: FirmOffer, context: FarmOperationContext): Promise<FirmOffer> { const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context); const normalized = { ...value, farm_id: farmId, buyer: value.buyer.trim(), contract_month: value.contract_month?.trim() || null, delivery_location: value.delivery_location?.trim() || null, notes: value.notes?.trim() || null }; this.validateScope(normalized, farmId, fields); if (!uuid.test(normalized.id) || validateFirmOffer(normalized).length) fail('Farm Rx could not save this firm offer.'); const saved = offer(await this.dependencies.gateway.upsertFirmOffer(farmId, normalized, context)); privateRow(saved, farmId, fields); if (saved.id !== normalized.id || !sameScope(saved, normalized) || validateFirmOffer(saved).length) fail('Farm Rx could not confirm the firm offer saved.'); return saved }
  async deleteFirmOffer(id: string) { await this.deleteFirmOfferOperation(id, await this.dependencies.getOperationContext()) }
  async deleteFirmOfferOperation(id: string, context: FarmOperationContext) { if (!uuid.test(id)) fail('Farm Rx could not remove this firm offer.'); const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context); const current = (await this.operationWorkspace(context, fields)).firm_offers.find((row) => row.id === id); await this.operationFarmId(context); if (current && (current.status === 'filled' || current.filled_contract_id !== null)) fail(FILLED_OFFER_DELETE_MESSAGE); await this.dependencies.gateway.deleteFirmOffer(farmId, id, context) }
  async upsertGrainBin(value: GrainBin) { await this.upsertGrainBinOperation(value, await this.dependencies.getOperationContext()) }
  async upsertGrainBinOperation(value: GrainBin, context: FarmOperationContext): Promise<GrainBin> { const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context); const normalized = { ...value, farm_id: farmId, name: value.name.trim(), location_name: value.location_name?.trim() || null, notes: value.notes?.trim() || null }; if (!uuid.test(normalized.id) || validateGrainBin(normalized).length) fail('Farm Rx could not save this bin. Check the name, capacity, and moisture reading.'); const saved = bin(await this.dependencies.gateway.upsertGrainBin(farmId, normalized, context)); privateRow(saved, farmId, fields); if (saved.id !== normalized.id || saved.name !== normalized.name || saved.capacity_bu !== normalized.capacity_bu || saved.moisture_pct !== normalized.moisture_pct || saved.moisture_checked_on !== normalized.moisture_checked_on) fail('Farm Rx could not confirm the bin saved.'); return saved }
  async appendBinTransaction(value: BinTransaction) { await this.appendBinTransactionOperation(value, await this.dependencies.getOperationContext()) }
  async appendBinTransactionOperation(value: BinTransaction, context: FarmOperationContext): Promise<BinTransaction> { const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context); await this.dependencies.verifyOperationContext(context); const normalized = { ...value, farm_id: farmId, note: value.note?.trim() || null, source_kind: value.source_kind?.trim() || null }; if (!uuid.test(normalized.id) || validateBinTransaction(normalized).length) fail('Farm Rx could not add this movement. Check the direction, bushels, and date.'); const workspace = await this.operationWorkspace(context, fields); await this.operationFarmId(context); const baseline = workspace.bin_inventory.find((row) => row.grain_bin_id === normalized.grain_bin_id); if (baseline && normalized.occurred_on <= baseline.measured_at.slice(0, 10)) throw new Error(PRE_BASELINE_BIN_MOVEMENT_MESSAGE); const appendRpc = this.dependencies.gateway.appendBinTransactionRpc; if (!appendRpc) throw new Error('Bin movements arrive with the next database update.'); let raw: unknown; try { raw = await appendRpc.call(this.dependencies.gateway, farmId, normalized, context) } catch (error) { const candidate = error as { code?: unknown; message?: unknown }; if ((candidate.code === '42883' || candidate.code === 'PGRST202') && /append_bin_movement/i.test(String(candidate.message ?? ''))) throw new Error('Bin movements arrive with the next database update.'); throw error } await this.dependencies.verifyOperationContext(context); const saved = binTransaction(raw); privateRow(saved, farmId, fields); if (saved.id !== normalized.id || saved.grain_bin_id !== normalized.grain_bin_id || saved.direction !== normalized.direction || saved.bushels !== normalized.bushels || saved.commodity_id !== normalized.commodity_id || saved.crop_year !== (normalized.crop_year ?? null) || saved.occurred_on !== normalized.occurred_on) fail('Farm Rx could not confirm the movement saved.'); return saved }
  async getBinTransactionOperation(id: string, context: FarmOperationContext) { if (!uuid.test(id)) fail(); const fields = await this.operationFields(context); return (await this.operationWorkspace(context, fields)).bin_transactions.find((row) => row.id === id) ?? null }
  async saveGrainAlertSettings(value: GrainAlertSettings) { await this.saveGrainAlertSettingsOperation(value, await this.dependencies.getOperationContext()) }
  async saveGrainSaleLimit(value: GrainSaleLimit) { return this.saveGrainSaleLimitOperation(value, await this.dependencies.getOperationContext()) }
  async saveGrainSaleLimitOperation(value: GrainSaleLimit, context: FarmOperationContext): Promise<GrainSaleLimit> { const farmId = await this.operationFarmId(context); const fields = await this.operationFields(context); const normalized = normalizeGrainSaleLimit({ ...value, farm_id: farmId }); privateRow(normalized, farmId, fields); if (!uuid.test(normalized.id) || validateGrainSaleLimit(normalized).length) fail('Farm Rx could not save this sale limit.'); const saved = saleLimit(await this.dependencies.gateway.upsertGrainSaleLimit(farmId, normalized, context)); privateRow(saved, farmId, fields); if (saved.id !== normalized.id || !sameScope(saved, normalized) || saved.sale_limit_bushels !== normalized.sale_limit_bushels) fail('Farm Rx could not confirm the sale limit saved.'); return saved }
  async saveGrainCarrySettings(value: GrainCarrySettings) { return this.saveGrainCarrySettingsOperation(value, await this.dependencies.getOperationContext()) }
  async saveGrainCarrySettingsOperation(value: GrainCarrySettings, context: FarmOperationContext): Promise<GrainCarrySettings> { const farmId = await this.operationFarmId(context); const normalized = normalizeGrainCarrySettings({ ...value, farm_id: farmId }); if (validateGrainCarrySettings(normalized).length) fail('Farm Rx could not save these storage cost settings.'); const saved = carrySettings(await this.dependencies.gateway.upsertGrainCarrySettings(farmId, normalized, context), farmId); if (!saved) fail('Farm Rx could not confirm the storage cost settings saved.'); const confirmed = saved as GrainCarrySettings; if (confirmed.mode !== normalized.mode || confirmed.monthly_rate_cents_per_bu_month !== normalized.monthly_rate_cents_per_bu_month || confirmed.flat_rate_per_bu !== normalized.flat_rate_per_bu || confirmed.interest_rate_pct !== normalized.interest_rate_pct || confirmed.trucking_per_bu !== normalized.trucking_per_bu) fail('Farm Rx could not confirm the storage cost settings saved.'); return confirmed }
  async saveGrainCarryGrid(value: GrainCarryGrid) { return this.saveGrainCarryGridOperation(value, await this.dependencies.getOperationContext()) }
  async saveGrainCarryGridOperation(value: GrainCarryGrid, context: FarmOperationContext): Promise<GrainCarryGrid> { const farmId = await this.operationFarmId(context); const normalized = normalizeGrainCarryGrid({ ...value, farm_id: farmId }); if (!uuid.test(normalized.id) || !uuid.test(normalized.production_estimate_id) || validateGrainCarryGrid(normalized).length) fail('Farm Rx could not save this carry grid.'); const saved = carryGrid(await this.dependencies.gateway.upsertGrainCarryGrid(farmId, normalized, context)); if (saved.id !== normalized.id || saved.farm_id !== farmId || saved.production_estimate_id !== normalized.production_estimate_id || saved.harvest_month !== normalized.harvest_month || JSON.stringify(saved.rows) !== JSON.stringify(normalized.rows)) fail('Farm Rx could not confirm the carry grid saved.'); return saved }
  async saveGrainAlertSettingsOperation(value: GrainAlertSettings, context: FarmOperationContext): Promise<GrainAlertSettings> { const farmId = await this.operationFarmId(context); const normalized = { ...value, farm_id: farmId, alert_emails: value.alert_emails.map((email) => email.trim()) }; if (validateAlertEmails(normalized.alert_emails).length) fail('Farm Rx could not save these alert email addresses.'); const saved = alertSettings(await this.dependencies.gateway.upsertGrainAlertSettings(farmId, normalized, context), farmId); if (!saved) throw new Error('Farm Rx could not confirm the alert email settings saved.'); const confirmed = saved as GrainAlertSettings; if (confirmed.recipient_owner_id !== context.userId || confirmed.recipient_access_epoch !== context.serverEpoch || confirmed.alert_emails.join('|') !== normalized.alert_emails.join('|')) fail('Farm Rx could not confirm the alert email settings saved.'); return confirmed }
}
