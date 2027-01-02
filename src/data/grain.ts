import { farmCalendarDate } from './farmDates'
import { inputAmount } from './decimal'
import type { Commodity, FieldsData, ReadOnlySnapshot } from './fields'
import type { FarmOperationContext } from './farmOperationContext'
import type { ProfitabilityRepository } from './profitability'
import { binLotsOnHand, deriveBinLots, type BinLotOnHand } from './committedFree'

export type ProductionMathBasis = 'projected' | 'actual'
export type GrainContractType = 'cash_spot' | 'forward_cash' | 'basis' | 'hta'
export type GrainContractMarketingType = 'delayed_price' | 'minimum_price' | 'deferred_payment' | null
export type GrainStorageLocationType = 'on_farm' | 'commercial'
export type MarketingAlertRuleType = 'price_target' | 'pct_marketed_goal' | 'deadline'
export type MarketingAlertDirection = 'at_or_above' | 'at_or_below'
export type FirmOfferType = 'cash' | 'basis' | 'hta'
export type FirmOfferStatus = 'open' | 'filled' | 'expired' | 'canceled'
export type BinTransactionDirection = 'in' | 'out'
/** Matches the tiny rounding allowance enforced by the plan RPC. */
export const MARKETING_PLAN_PERCENT_TOLERANCE = 100.000001

export interface PositionScope {
  farm_id: string
  crop_year: number
  commodity_id: string
  operating_entity_id: string | null
  enterprise_label: string | null
}

/** A label every enterprise_label column accepts: absent, or 1-160 characters once trimmed. */
export function enterpriseLabelFits(label: string | null): boolean {
  return label === null || (label.trim().length >= 1 && label.trim().length <= 160)
}

/** The one join identity for every crop-year grain record. */
export function scopeKey(scope: PositionScope): string {
  return [scope.farm_id, scope.crop_year, scope.commodity_id, scope.operating_entity_id ?? '', scope.enterprise_label ?? ''].join('|')
}

export function scopeOf(row: PositionScope): PositionScope {
  return { farm_id: row.farm_id, crop_year: row.crop_year, commodity_id: row.commodity_id, operating_entity_id: row.operating_entity_id, enterprise_label: row.enterprise_label }
}

export const sameScope = (row: PositionScope, scope: PositionScope) => scopeKey(row) === scopeKey(scope)

export interface ProductionEstimate extends PositionScope {
  id: string
  planted_acres: number | null
  aph_yield: number
  expected_bushels: number
  actual_bushels: number | null
  drives_math: ProductionMathBasis
  notes: string | null
  created_at: string
  updated_at: string
}

export interface GrainContract extends PositionScope {
  marketing_history?: import('./grainAmendments').HistoryEntry[]
  id: string
  contract_type: GrainContractType
  buyer: string
  bushels: number
  futures_price: number | null
  basis: number | null
  cash_price: number | null
  delivery_start: string | null
  delivery_end: string | null
  contract_number: string | null
  premium_cents_per_bu: number
  sale_date?: string | null
  futures_month?: string | null
  pricing_deadline?: string | null
  delivery_location?: string | null
  fee_cents?: number
  /** Per-bushel delivery and hauling cost captured when this sale was reviewed. Null uses the budget. */
  delivery_cost_per_bushel?: number | null
  marketing_type?: GrainContractMarketingType
  minimum_price?: number | null
  deferred_payment_date?: string | null
  landlord_name?: string | null
  landlord_share_pct?: number | null
  notes: string | null
  created_at: string
  updated_at: string
}
export interface GrainSettlement { id: string; farm_id: string; grain_load_id: string | null; grain_contract_delivery_id: string | null; settled_on: string; wet_bushels: number; dry_bushels: number; paid_bushels: number; shrink_bushels: number; price_dollars_per_bu: number; gross_cents: number; checkoff_cents: number; discounts_cents: number; net_cents: number; payment_due_on: string | null; note: string | null; created_at: string }
export interface GrainSettlementPayment { id: string; farm_id: string; grain_settlement_id: string; paid_on: string; amount_cents: number; payment_kind: 'advance' | 'payment'; note: string | null; created_at: string }
export interface GrainContractDelivery { id: string; farm_id: string; grain_contract_id: string; bushels: number; delivered_on: string; note: string | null; created_at: string; allow_overdelivery?: boolean; /** LD-2: set when a saved load recorded this delivery as a confirmed effect. */ grain_load_id?: string | null }
export type GrainContractAttachmentState = 'uploading' | 'ready' | 'removing'
export interface GrainContractAttachment { id: string; farm_id: string; grain_contract_id: string; object_path: string; file_name: string; content_type: 'application/pdf' | 'image/jpeg' | 'image/png'; size_bytes: number; upload_state: GrainContractAttachmentState; created_at: string }
export interface GrainCapabilities { elevator_costs?: boolean; contract_delivery_cost?: boolean; grain_email?: boolean; grain_email_owner_id?: string | null; bin_movements: boolean; contract_price_finalization: boolean; contract_deliveries: boolean; /** False until the slice-3 tables exist on the live database; the screens then keep their session-only behavior. */ persisted_settings?: boolean; marketing_plan_settings?: boolean;
  /** GL-2: false until the live database carries the crop-year eligibility rule. A merge deploys this
   * client to production on its own, while applying the migration is a separate owner action, so the
   * two are guaranteed to be out of step for a while. In that window the browser and the sweep judge a
   * bid by different rules, and both write alert_rule_states -- which re-fires or suppresses the same
   * alert over and over. While this is false the browser records no transition at all and leaves the
   * rule state entirely to the sweep, which is exactly what the pre-GL-2 sweep expects. */
  gl2_alert_eligibility?: boolean;
  /** GL-3b: false until the live database carries the contract-repair RPCs and their audit table.
   * The same merge-before-migration window as above: while this is false the Contracts tab offers no
   * Correct or Delete control at all, rather than offering one that fails on the farmer's first try. */
  contract_edit_delete?: boolean;
  /** 20261227010000: the contract-details columns, metadata table and private bucket are installed. */
  contract_details?: boolean;
  contract_documents?: boolean;
  /** LD-1: false until the live database carries grain_loads and its two RPCs. Same merge-before-
   * migration window: while this is false the Loads tab says the feature is arriving rather than
   * offering a form whose save cannot land. */
  grain_loads?: boolean;
  grain_settlements?: boolean;
  /** LD-2: false until the live database carries the effect columns and the lot-aware guards. The
   * merge-before-migration window again, and a worse one than LD-1's: the table exists, so the
   * Loads tab opens, and a farmer would tick effects the save cannot honour and be shown a
   * database error. While this is false the form offers no effects and says the rest is arriving. */
  grain_load_effects?: boolean;
  /** LD-4: false until the live database carries public.bin_lots and the save_grain_load that reads
   * it. The merge-before-migration window once more, and LD-006 finding 1 is the reason this exists
   * rather than being assumed: while this is false the form offers no lot choice and falls back to
   * the bin's baseline year, which is exactly what the installed RPC will accept. Offering a picker
   * against the old RPC would let a farmer choose a year and be refused on save. */
  grain_load_bin_lot?: boolean }

/** GL-3b: the fields a contract correction may change. An absent key keeps the stored value; an
 * explicit null clears a nullable one. Crop year, commodity, contract type and every pricing column
 * are absent by design -- they are the contract's identity and its math, and pricing on a basis or
 * HTA contract belongs to the one-shot finalization rule. A farmer who got one of those wrong
 * deletes the contract with a reason and enters it again. */
export interface GrainContractCorrection {
  buyer?: string
  bushels?: number
  delivery_start?: string | null
  delivery_end?: string | null
  contract_number?: string | null
  notes?: string | null
}

/** The one message for "the GL-3b migration is not applied yet". The screens hide the controls when
 * the capability is false, so a farmer should never see it; it exists for the window between that
 * read and a click, and for a client that loaded before the capability was known. */
/** GL-3b: what a delete did beyond removing the row. A contract created from a firm offer sends that
 * offer back to open, and the farmer has to know: the correction panel tells them to enter the
 * contract again, and doing that without refilling the offer leaves the offer counted as pending and
 * still fillable into a second contract. */
export interface ContractDeleteResult { reopenedFirmOfferId: string | null; reopenedFirmOfferStatus: string | null }

export const CONTRACT_REPAIR_PENDING = 'Correcting a contract arrives with the next database update.'

/** GL-3b: a contract with any delivery recorded against it is history, not a draft. The same test the
 * server applies under a row lock, so the screen offers a control the database will honour. */
/** One statement of a valid marketing plan target, used by the live repository before
 * replace_marketing_plan_targets and by the mock that stands in for it (refusal audit, LD-010). */
const invalidTarget = (): never => { throw new Error('Farm Rx found an invalid marketing plan target.') }
export function validateTarget(value: MarketingPlanTarget) {
  if (!Number.isInteger(value.crop_year) || value.crop_year < 1900 || value.crop_year > 2200
    || !Number.isFinite(value.target_pct_of_production) || value.target_pct_of_production <= 0 || value.target_pct_of_production > 100
    || (value.target_price !== null && (!Number.isFinite(value.target_price) || value.target_price < 0))
    || (value.breakeven_relative_pct !== null && !Number.isFinite(value.breakeven_relative_pct))) invalidTarget()

  const targetMonth = /^(\d{4})-(0[1-9]|1[0-2])-01$/.exec(value.target_month)
  if (!targetMonth || !isCalendarDate(value.target_month)
    || Number(targetMonth[1]) < value.crop_year - 1 || Number(targetMonth[1]) > value.crop_year + 1
    || (value.deadline !== null && !isCalendarDate(value.deadline))) invalidTarget()
}

/** Refusal audit (LD-010): a contract a load ticket names cannot be deleted. grain_loads references
 * it `on delete restrict`, and a voided ticket keeps its row, so the reference outlives the load's
 * effects. contractIsCorrectable answers whether it may be corrected; this answers whether it may
 * also be removed, so the screen never offers a Delete the database will refuse. */
export function contractIsDeletable(workspace: Pick<GrainWorkspace, 'grain_contract_deliveries' | 'grain_loads' | 'grain_contract_attachments'>, contractId: string): boolean {
  return contractIsCorrectable(workspace, contractId)
    && !workspace.grain_loads.some((load) => load.destination_grain_contract_id === contractId)
    && !(workspace.grain_contract_attachments ?? []).some((attachment) => attachment.grain_contract_id === contractId)
}

export function contractIsCorrectable(workspace: Pick<GrainWorkspace, 'grain_contract_deliveries'>, contractId: string): boolean {
  return !workspace.grain_contract_deliveries.some((delivery) => delivery.grain_contract_id === contractId)
}

/** GL-3b: what the farmer actually changed, and nothing else. Sending every field the form holds
 * would make a buyer correction also rewrite the bushels this page loaded -- so a second member
 * correcting the buyer from a stale page silently reverses a bushels correction someone else just
 * made, and the audit would record both as deliberate. An empty result means nothing changed. */
export function contractCorrectionDiff(contract: GrainContract, draft: { buyer: string; bushels: string; delivery_start: string; delivery_end: string; contract_number: string; notes: string }): GrainContractCorrection {
  const changes: GrainContractCorrection = {}
  const bushels = Number(draft.bushels)
  if (draft.buyer.trim() !== contract.buyer) changes.buyer = draft.buyer.trim()
  if (Number.isFinite(bushels) && bushels !== contract.bushels) changes.bushels = bushels
  if ((draft.delivery_start || null) !== contract.delivery_start) changes.delivery_start = draft.delivery_start || null
  if ((draft.delivery_end || null) !== contract.delivery_end) changes.delivery_end = draft.delivery_end || null
  if ((draft.contract_number.trim() || null) !== contract.contract_number) changes.contract_number = draft.contract_number.trim() || null
  if ((draft.notes.trim() || null) !== contract.notes) changes.notes = draft.notes.trim() || null
  return changes
}

/** The reason is the farmer's own record of why the number changed, so it is required and is stored
 * verbatim. The bounds match the column's check constraint exactly. */
export function validateContractCorrectionReason(reason: string): string | null {
  const trimmed = reason.trim()
  if (trimmed.length < 3) return 'Say why you are changing this contract, in at least three characters.'
  if (trimmed.length > 2000) return 'Keep the reason to 2000 characters or fewer.'
  return null
}

export interface MarketingPlanTarget extends PositionScope {
  id: string
  target_month: string
  target_pct_of_production: number
  target_price: number | null
  breakeven_relative_pct: number | null
  deadline: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

export interface InsuranceUnit extends PositionScope {
  id: string
  unit_name: string
  insured_acres: number
  aph: number
  coverage_level_pct: number
  revenue_guarantee_per_acre: number
  guarantee_per_bu: number
  notes: string | null
  created_at: string
  updated_at: string
}

export interface GrainBin { id: string; farm_id: string; name: string; capacity_bu: number; location_type: GrainStorageLocationType; location_name: string | null; notes: string | null; moisture_pct: number | null; moisture_checked_on: string | null; created_at: string; updated_at: string }
export interface BinInventory { id: string; farm_id: string; grain_bin_id: string; crop_year: number; commodity_id: string; bushels: number; committed_bushels: number; measured_at: string; notes: string | null; created_at: string; updated_at: string }
/** Immutable record. Fixes are represented by a new movement in the other direction. */
/** LD-2: `crop_year` is the lot this movement moved. It is null on every row written before LD-2;
 * those rows are an explicit "crop year unknown" bucket that no year-specific figure may count.
 * `grain_load_id` names the load that created the row, which is how a void finds what to reverse. */
export interface BinTransaction { id: string; farm_id: string; grain_bin_id: string; direction: BinTransactionDirection; bushels: number; commodity_id: string; crop_year: number | null; occurred_on: string; note: string | null; source_kind: string | null; grain_load_id: string | null; created_at: string }
/** A farmer's bid keeps the three feed columns null; a GL-1 USDA MARS feed row sets them (display-and-history only, never position math). */
export interface CashBid { id: string; farm_id: string; elevator: string; commodity_id: string; bid_date: string; basis: number | null; cash_price: number | null; delivery_start: string | null; delivery_end: string | null; notes: string | null; feed_source: string | null; feed_report_id: string | null; feed_geography: string | null; created_at: string; updated_at: string }
export interface MarketingAlertRule extends PositionScope { id: string; rule_type: MarketingAlertRuleType; direction: MarketingAlertDirection | null; threshold: number | null; remind_on: string | null; message: string | null; active: boolean; last_triggered_at: string | null; created_at: string; updated_at: string }
export interface FirmOffer extends PositionScope { id: string; buyer: string; offer_type: FirmOfferType; bushels: number; price: number | null; basis: number | null; contract_month: string | null; expires_on: string | null; delivery_location: string | null; notes: string | null; status: FirmOfferStatus; filled_contract_id: string | null; created_at: string; updated_at: string }
export interface FirmOfferFill { contract: GrainContract; offer: FirmOffer }
export interface GrainAlertSettings {
  farm_id: string
  alert_emails: string[]
  updated_at: string
  recipient_owner_id?: string | null
  recipient_access_epoch?: number | null
}
/** The farmer's own planning limit for one crop-year position; null means no limit set. Never an insurance guarantee. */
export interface GrainSaleLimit extends PositionScope { id: string; sale_limit_bushels: number | null; created_at: string; updated_at: string }
export interface MarketingPlanSettings extends PositionScope { id: string; harvest_month: number | null; pre_harvest_limit_pct: number | null; storage_capacity_bushels: number | null; cash_needed_by: string | null; cash_need_amount: number | null; timing_by_month: Record<string, { delivery_month: string; payment_date: string | null }>; created_at: string; updated_at: string }
export type GrainCarryMode = 'monthly' | 'flat'
export interface GrainCarrySettings { farm_id: string; mode: GrainCarryMode; monthly_rate_cents_per_bu_month: number; flat_rate_per_bu: number; interest_rate_pct: number; trucking_per_bu: number; updated_at: string }
export interface GrainCarryGridRow { market_price: number | null; basis: number | null }
/** Thirteen delivery-month rows (harvest plus twelve stored months) for one production estimate. */
export interface GrainCarryGrid { id: string; farm_id: string; production_estimate_id: string; harvest_month: number; default_basis: number; rows: GrainCarryGridRow[]; updated_at: string }

/** Mirrors public.usda_market_reports (GL-1): the verified mapping from a USDA report id to the geography it covers; verified_at null means no row is written for it yet. */
export interface UsdaMarketReport { report_id: string; name: string; geography: string; geography_label: string; verified_at: string | null; verification_note: string | null; created_at: string; updated_at: string }
/** Mirrors public.usda_report_dates in 20260711222703_module2_grain.sql. */
export interface UsdaReportDate { id: string; report_name: string; report_date: string; release_at: string | null; source_url: string | null; notes: string | null; created_at: string; updated_at: string }

/** LD-1: where the grain on a truck came from. A field origin is grain coming off the combine or
 * the cart; a bin origin is grain coming out of storage. */
export type LoadOriginKind = 'bin' | 'field'
/** LD-1: where it went. `buyer` is a free-text elevator with no contract behind it. */
export type LoadDestinationKind = 'buyer' | 'contract' | 'bin'
export type LoadSaleKind = 'sale' | 'contract' | 'storage' | 'delayed_pricing'

/** LD-1: the farm's trucks, from the Equipment module, so a ticket can name a real asset instead of
 * a retyped string. Only the two fields the picker needs; Equipment owns everything else about them. */
export interface LoadTruck { id: string; name: string }

/** LD-1: a scale ticket, as the database stores it. Append-only: the only change a saved load ever
 * accepts is the one-way move into voided. */
export interface GrainLoad {
  id: string
  farm_id: string
  load_date: string
  truck_equipment_id: string | null
  truck_name: string | null
  origin_kind: LoadOriginKind
  origin_grain_bin_id: string | null
  origin_crop_assignment_id: string | null
  destination_kind: LoadDestinationKind
  destination_buyer: string | null
  destination_grain_contract_id: string | null
  destination_grain_bin_id: string | null
  sale_kind?: LoadSaleKind | null
  commodity_id: string
  crop_year: number
  gross_lbs: number | null
  tare_lbs: number | null
  net_bushels: number
  moisture_pct: number | null
  ticket_number: string | null
  photo_path: string | null
  notes: string | null
  /** LD-2: which effects the farmer confirmed on the save that created this ticket. These are the
   * record of what the load did, which is why they are on the row and not inferred later. */
  effect_bin_out: boolean
  effect_bin_in: boolean
  effect_contract_delivery: boolean
  effect_harvest: boolean
  voided_at: string | null
  void_reason: string | null
  created_at: string
  updated_at: string
}

/** LD-1: the form's own shape. Every numeric field is the string the farmer typed, so a half-entered
 * number is never silently read as zero. An empty string means the farmer left it blank. */
export interface GrainLoadDraft {
  load_date: string
  truck_equipment_id: string
  truck_name: string
  origin_kind: LoadOriginKind
  origin_grain_bin_id: string
  origin_crop_assignment_id: string
  /** LD-4: which lot a bin origin is being hauled from. A lot is a commodity IN a crop year, so
   * both halves travel together -- a bin that held 2025 soybeans and was reused for 2025 corn has a
   * record of both, and the year alone does not say which. Empty means the farmer has not chosen,
   * which is correct and common: a bin holding one lot needs no answer. Ignored entirely for a
   * field origin, where the crop assignment already names the lot. */
  origin_crop_year: string
  origin_commodity_id: string
  destination_kind: LoadDestinationKind
  destination_buyer: string
  destination_grain_contract_id: string
  destination_grain_bin_id: string
  sale_kind?: LoadSaleKind | ''
  gross_lbs: string
  tare_lbs: string
  net_bushels: string
  moisture_pct: string
  ticket_number: string
  notes: string
  /** LD-2: the four effects, each a box the farmer ticks. Only the ones the draft's shape can
   * actually reach are ever shown; normalizeLoadEffects keeps the rest false. */
  effect_bin_out: boolean
  effect_bin_in: boolean
  effect_contract_delivery: boolean
  effect_harvest: boolean
  /** Set only on the copy sent for a save the farmer confirmed as an over-delivery. save_grain_load
   * passes it to record_grain_contract_delivery, which otherwise refuses a delivery past the
   * contract's remaining bushels. The form's own draft never carries it. */
  allow_overdelivery?: boolean
}

/** LD-2: one later bin movement standing in the way of a void, as the server names it. */
export interface LoadVoidBlocker {
  id: string
  grain_bin_id: string
  direction: 'in' | 'out'
  bushels: number
  commodity_id: string
  crop_year: number | null
  occurred_on: string
  source_kind: string | null
}

/** LD-1: what a void did. LD-2 fills `blockedBy` with the later movements that depend on the load
 * and make the void impossible, and `reason` with the guard's own words. A blocked void changed
 * nothing at all -- not the ledger, not the delivery, not the ticket. */
export interface LoadVoidResult {
  status: 'voided' | 'blocked'
  load: GrainLoad | null
  blockedBy: LoadVoidBlocker[]
  reason: string | null
}

/** LD-1: the lot a load is carrying -- the commodity and the crop year together. Keeping them as one
 * value is the point: a load that knew its commodity but guessed its crop year would let carry-over
 * grain pay down a current-year contract, which is the defect this tranche exists to prevent. */
export interface LoadLot { commodity_id: string; crop_year: number }

export const LOAD_RECORD_PENDING = 'Recording a load arrives with the next database update.'
export const CROP_YEAR_RECONCILE_PENDING = 'Naming the crop year of older movements arrives with the next database update.'

/** LD-2: the movements that carry no crop year. They are an explicit "unknown" bucket -- no
 * year-specific figure counts them and nothing assigns them to the bin baseline's year on the
 * farmer's behalf. This is what the reconciliation list is built from. */
export function movementsWithoutCropYear(transactions: readonly BinTransaction[]): BinTransaction[] {
  return transactions.filter((row) => row.crop_year === null)
}

/** LD-2: the same 1900-2200 range the database checks, so the picker cannot offer an answer the
 * server would refuse. */
export function validateAssignedCropYear(cropYear: number): string | null {
  if (!Number.isInteger(cropYear) || cropYear < 1900 || cropYear > 2200) return 'Pick a crop year.'
  return null
}

/** LD-1: the browser's twin of the server's derivation. The origin decides the lot and nothing else
 * may; this returns null when the origin cannot name one, and the form then refuses to save rather
 * than sending a guess the server would have to reject. */
export function loadLotFor(
  workspace: Pick<GrainWorkspace, 'bin_inventory' | 'bin_transactions' | 'fields' | 'capabilities'>,
  draft: Pick<GrainLoadDraft, 'origin_kind' | 'origin_grain_bin_id' | 'origin_crop_assignment_id' | 'origin_crop_year' | 'origin_commodity_id'>,
  /** LD-4 repair: the lots the DATABASE says this bin holds, when the form has them. The workspace
   * derivation below reads a movement array PostgREST may have truncated, so where the two could
   * differ this one wins -- it is the same answer save_grain_load will reach. */
  authoritativeLots?: readonly BinLotOnHand[],
): LoadLot | null {
  if (draft.origin_kind === 'field') {
    const crop = workspace.fields.crop_assignments.find((row) => row.id === draft.origin_crop_assignment_id)
    return crop ? { commodity_id: crop.commodity_id, crop_year: crop.crop_year } : null
  }
  // LD-4, and the LD-006 finding 1 lesson applied in the other direction: until the migration is
  // applied, the installed save_grain_load still reads the baseline alone. Deriving a lot it would
  // refuse would tell the farmer a load is fine and let the server contradict it, so while the
  // capability is false this answers exactly as LD-1 did.
  if (workspace.capabilities?.grain_load_bin_lot === false) {
    const baseline = workspace.bin_inventory.find((row) => row.grain_bin_id === draft.origin_grain_bin_id)
    return baseline ? { commodity_id: baseline.commodity_id, crop_year: baseline.crop_year } : null
  }
  // LD-4: the bin's lots, not its baseline. LD-1 read bin_inventory alone here, which is why a bin
  // could only ever be hauled as its baseline's crop year and a bin with no baseline could not be
  // hauled at all. The chosen year wins when the farmer named one; otherwise a bin holding a single
  // lot answers for itself, and a bin holding several names nothing rather than guessing.
  const lots = authoritativeLots ?? binLotsOnHand(
    workspace.bin_inventory.find((row) => row.grain_bin_id === draft.origin_grain_bin_id),
    workspace.bin_transactions.filter((row) => row.grain_bin_id === draft.origin_grain_bin_id),
  )
  if (draft.origin_crop_year.trim()) {
    const chosen = lots.find((lot) => lot.crop_year === Number(draft.origin_crop_year)
      && (!draft.origin_commodity_id || lot.commodity_id === draft.origin_commodity_id))
    return chosen ? { commodity_id: chosen.commodity_id, crop_year: chosen.crop_year } : null
  }
  return lots.length === 1 ? { commodity_id: lots[0].commodity_id, crop_year: lots[0].crop_year } : null
}

/** LD-4: the lots a bin origin could be hauled from, for the picker and for the messages below. */
/** The bushels a bin holds that carry no crop year (movements written before crop years existed). The bin's own total
 * counts them, so a bin can show grain while naming no lot: that grain needs its year named, never a second "In". */
export function binUndatedBushels(workspace: Pick<GrainWorkspace, 'bin_inventory' | 'bin_transactions'>, binId: string): number {
  if (!binId) return 0
  return deriveBinLots(
    workspace.bin_inventory.find((row) => row.grain_bin_id === binId),
    workspace.bin_transactions.filter((row) => row.grain_bin_id === binId),
  ).filter((lot) => lot.crop_year === null).reduce((total, lot) => total + lot.bushels, 0)
}

/** Said when a bin names no crop year: grain with no year is named under Bins & basis; only an empty bin is told to add an "In". */
export const BIN_UNDATED_GRAIN = 'That bin’s grain has no crop year yet, so Farm Rx cannot tell which crop year this load is. Name it under "Which crop year were these?" on Bins & basis, or ask the farm owner or a manager to.'

export function originBinLots(workspace: Pick<GrainWorkspace, 'bin_inventory' | 'bin_transactions'>, binId: string): BinLotOnHand[] {
  if (!binId) return []
  return binLotsOnHand(
    workspace.bin_inventory.find((row) => row.grain_bin_id === binId),
    workspace.bin_transactions.filter((row) => row.grain_bin_id === binId),
  )
}

/** LD-4 repair (Codex P2 on ef8a29e): every lot the bin has a RECORD of, emptied ones included --
 * the browser's twin of `public.bin_lots`, where `originBinLots` above is the twin of that function
 * filtered to what the bin still holds. Both exist because the two lists answer different
 * questions, and using one where the other belongs is the mistake this tranche kept making. */
export function recordedBinLots(workspace: Pick<GrainWorkspace, 'bin_inventory' | 'bin_transactions'>, binId: string): BinLotOnHand[] {
  if (!binId) return []
  return deriveBinLots(
    workspace.bin_inventory.find((row) => row.grain_bin_id === binId),
    workspace.bin_transactions.filter((row) => row.grain_bin_id === binId),
  ).filter((lot): lot is BinLotOnHand => lot.crop_year !== null)
}

/** LD-5: the crop years the manual bin movement form offers, and the one it may fill in unasked.
 *
 * Every hand-entered movement used to carry no crop year, so each one joined the unknown bucket
 * that LD-3's committed and free figures exclude. The form now asks, under the same rules the load
 * form's bin origin follows:
 *
 * - **Out** can only name a lot the bin still holds for this crop. `append_bin_movement` refuses to
 *   draw a lot below zero, so offering an empty year would only offer a refusal.
 * - **In** can name a lot already in the bin, a year this crop is planted in the farm's fields, or
 *   this year and last. Grain arriving is new to the bin, so its year cannot be read off the bin.
 * - The form fills a year in only when the bin holds exactly one lot of this crop -- the amendment's
 *   "defaulting only when the bin holds a single lot". Otherwise the farmer picks; nothing guesses.
 *
 * `lots` is what `public.bin_lots` returns: every recorded lot, emptied ones at zero. */
export function manualMovementCropYears(
  direction: BinTransaction['direction'],
  commodityId: string,
  lots: readonly BinLotOnHand[],
  plantedYears: readonly number[],
  thisYear: number,
): { years: number[]; defaultYear: number | null } {
  const forCrop = lots.filter((lot) => lot.commodity_id === commodityId)
  const onHand = forCrop.filter((lot) => lot.bushels > 0.000001)
  const defaultYear = onHand.length === 1 ? onHand[0]!.crop_year : null
  const candidates = direction === 'out'
    ? onHand.map((lot) => lot.crop_year)
    : [...forCrop.map((lot) => lot.crop_year), ...plantedYears, thisYear, thisYear - 1]
  const years = [...new Set(candidates)]
    .filter((year) => Number.isInteger(year) && year >= 1900 && year <= 2200)
    .sort((a, b) => b - a)
  return { years, defaultYear }
}

/** LD-4 repair (Codex P2 on ef8a29e): the list `save_grain_load` itself resolves a draft against,
 * stated once so a stand-in for that function cannot quietly use a different one.
 *
 * The server keys on whether a year was NAMED, and on nothing else:
 *
 * - A named year is looked up among every recorded lot. That is how a ticket for grain already
 *   hauled away names the year it really was, and it is why `bin_lots` keeps emptied rows at all.
 * - An unnamed year is defaulted from what the bin still HOLDS, because a lot at zero is no answer
 *   to "which crop year is this load". The server's own default reads `bushels > 0.000001`.
 *
 * `MockGrainRepository.saveLoad` stands in for that function and passed NEITHER list, so both
 * `validateGrainLoad` and `loadLotFor` fell through to `binLotsOnHand` -- on-hand for both cases.
 * A ticket-only load naming an emptied lot was therefore refused by the mock while production
 * accepted it, which meant the path two earlier repairs had opened could not be covered by any
 * mock-backed test. The form's own list is deliberately wider than this for DISPLAY, and closes
 * the gap by always naming the year it showed; this is the server's rule, not the form's. */
export function lotsSaveResolvesAgainst(
  recordedLots: readonly BinLotOnHand[],
  draft: Pick<GrainLoadDraft, 'origin_crop_year'>,
): readonly BinLotOnHand[] {
  return draft.origin_crop_year.trim()
    ? recordedLots
    : recordedLots.filter((lot) => lot.bushels > 0.000001)
}

/** LD-1: a load that has been voided still shows on the ledger, and still must not count toward
 * anything. Every figure derived from loads reads through this. */
export function activeLoads(loads: readonly GrainLoad[]): GrainLoad[] {
  return loads.filter((load) => load.voided_at === null)
}

/** LD-1: the same 3-to-2000-character rule the database applies to a void reason. */
export function validateLoadVoidReason(reason: string): string | null {
  const trimmed = reason.trim()
  if (trimmed.length < 3) return 'Say why this ticket is being voided.'
  if (trimmed.length > 2000) return 'That reason is too long.'
  return null
}

/** LD-1: everything the form can tell the farmer before the network is involved. The server checks
 * all of it again under a row lock -- this exists so a farmer in a truck with one bar of signal is
 * told what is wrong immediately, not after a round trip. */
/** A real calendar day written YYYY-MM-DD -- 2026-02-30 is not one. Shared by the load form and the
 * mock that stands in for the database's date casts (refusal audit, LD-010). */
export function isCalendarDate(value: string | null | undefined): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === value
}

export function validateGrainLoadShape(draft: GrainLoadDraft): string[] {
  const problems: string[] = []
  // Refusal audit (LD-010): save_grain_load casts load_date to a date, so it has to be a real one.
  if (!draft.load_date) problems.push('Pick the date this load was hauled.')
  else if (!isCalendarDate(draft.load_date)) problems.push('Pick a real date for this load.')
  // And the grain_loads text columns carry length limits the form should meet before the database does.
  if (draft.truck_name.trim().length > 200) problems.push('Keep the truck name to 200 characters.')
  if (draft.destination_kind === 'buyer' && draft.destination_buyer.trim().length > 200) problems.push('Keep the buyer name to 200 characters.')
  if (draft.ticket_number.trim().length > 120) problems.push('Keep the ticket number to 120 characters.')
  if (draft.notes.trim().length > 4000) problems.push('Keep the notes to 4,000 characters.')

  // A word, a decimal comma or a third decimal is told apart from a zero, so the farmer is not told "more than zero" about
  // something they did type. Net bushels are compared exactly when a ticket is retried, so a net the column would round is
  // refused here, before it is ever sent.
  // Each box is read by the one typed-amount rule, so "1,200" is 1200 here exactly as it is when it is sent.
  const netProblem = typedAmountProblem(draft.net_bushels, 'net bushels', 'Type net bushels as a number, like 1000.')
  const net = typedAmount(draft.net_bushels)
  if (netProblem) problems.push(netProblem)
  else if (net === null || net <= 0) problems.push('Net bushels must be more than zero.')

  const grossProblem = typedAmountProblem(draft.gross_lbs, 'the gross weight', 'Type the gross weight as a number of pounds.')
  const tareProblem = typedAmountProblem(draft.tare_lbs, 'the tare weight', 'Type the tare weight as a number of pounds.')
  const gross = grossProblem ? null : typedAmount(draft.gross_lbs)
  const tare = tareProblem ? null : typedAmount(draft.tare_lbs)
  if (grossProblem) problems.push(grossProblem)
  else if (gross !== null && gross <= 0) problems.push('Gross weight must be more than zero.')
  if (tareProblem) problems.push(tareProblem)
  else if (tare !== null && tare <= 0) problems.push('Tare weight must be more than zero.')
  if (gross !== null && tare !== null && gross <= tare) {
    problems.push('The loaded truck has to weigh more than the empty one.')
  }

  if (draft.moisture_pct.trim()) {
    const moisture = Number(draft.moisture_pct)
    // The same 0-40 range a bin's moisture reading is held to; grain wetter than that is a typo.
    if (!Number.isFinite(moisture) || moisture < 0 || moisture > 40) problems.push('Moisture must be between 0 and 40 percent.')
  }

  if (draft.truck_equipment_id && draft.truck_name.trim()) problems.push('Name the truck or pick one from equipment, not both.')

  if (draft.origin_kind === 'field' && !draft.origin_crop_assignment_id) problems.push('Pick the field crop this load came from.')
  if (draft.origin_kind === 'bin' && !draft.origin_grain_bin_id) problems.push('Pick the bin this load came from.')

  if (draft.destination_kind === 'buyer' && !draft.destination_buyer.trim()) problems.push('Name the buyer or elevator this load went to.')
  if (draft.destination_kind === 'bin' && !draft.destination_grain_bin_id) problems.push('Pick the bin this load went into.')
  if (draft.destination_kind === 'contract' && !draft.destination_grain_contract_id) problems.push('Pick the contract this load went against.')

  if (draft.origin_kind === 'bin' && draft.destination_kind === 'bin'
      && draft.origin_grain_bin_id && draft.origin_grain_bin_id === draft.destination_grain_bin_id) {
    problems.push('A load cannot go from a bin back into the same bin.')
  }

  return problems
}

/** LD-1: the shape rules plus everything the loaded workspace can settle -- which lot the origin
 * names, and whether a chosen contract is for that lot. The screen calls this; the repository calls
 * the shape half only, because it does not hold a workspace and the server settles the rest under a
 * row lock anyway. */
export function validateGrainLoad(
  draft: GrainLoadDraft,
  workspace: Pick<GrainWorkspace, 'bin_inventory' | 'bin_transactions' | 'fields' | 'grain_contracts' | 'capabilities'>,
  authoritativeLots?: readonly BinLotOnHand[],
): string[] {
  const problems = validateGrainLoadShape(draft)

  const lot = loadLotFor(workspace, draft, authoritativeLots)
  if ((draft.origin_kind === 'field' && draft.origin_crop_assignment_id) || (draft.origin_kind === 'bin' && draft.origin_grain_bin_id)) {
    if (!lot) {
      // LD-4: three different reasons a bin cannot name a lot, and the farmer needs the right one.
      // "Set the bin inventory first" was LD-1's only answer and is now wrong for two of the three.
      if (draft.origin_kind === 'bin') {
        if (workspace.capabilities?.grain_load_bin_lot === false) {
          problems.push('That bin has no recorded starting amount, so Farm Rx cannot tell which crop year this load is until the next database update. Reload the app after the update.')
          return problems
        }
        const lots = authoritativeLots ?? originBinLots(workspace, draft.origin_grain_bin_id)
        if (lots.length === 0) {
          // Adding an "In" for grain the bin already shows would count it twice, so that is offered only for a bin showing none.
          problems.push(binUndatedBushels(workspace, draft.origin_grain_bin_id) > 0.000001
            ? BIN_UNDATED_GRAIN
            : 'That bin holds no crop with a crop year, so Farm Rx cannot tell which crop year this load is. If it has grain in it, tap "Add or take out grain" on that bin under Bins & basis and add an "In" for it first.')
        } else if (draft.origin_crop_year.trim()) {
          problems.push('That bin does not hold the ' + draft.origin_crop_year.trim() + ' crop.')
        } else {
          problems.push('That bin holds more than one crop year. Pick which one this load came from.')
        }
      } else {
        problems.push('That field crop is no longer on this farm.')
      }
    }
  }

  if (draft.destination_kind === 'contract') {
    if (draft.destination_grain_contract_id && lot) {
      const contract = workspace.grain_contracts.find((row) => row.id === draft.destination_grain_contract_id)
      if (!contract) {
        problems.push('That contract is no longer on this farm.')
      } else if (contract.commodity_id !== lot.commodity_id) {
        problems.push('That contract is for a different crop than this load.')
      } else if (contract.crop_year !== lot.crop_year) {
        // Carry-over grain paying down a current-year contract is the defect LD-1 exists to stop.
        problems.push('That contract is for the ' + contract.crop_year + ' crop, and this load is the ' + lot.crop_year + ' crop.')
      }
    }
  }

  // An effect the shape cannot reach is not an error the farmer has to fix -- it is a preference
  // that does not apply to this load, and normalizeLoadEffects drops it from what is sent.

  return problems
}

/** A haul date after today is a typo. Checked by the screen only, never by the repository: the
 * server accepts any real date, and a time-zone edge must never block the replay of a saved ticket. */
export function loadDateInFutureProblem(loadDate: string, today: string): string | null {
  return isCalendarDate(loadDate) && loadDate > today ? 'The date hauled cannot be in the future.' : null
}

/** Pounds in a standard bushel for each crop family -- 56 for corn, 60 for soybeans and wheat. */
export const STANDARD_BUSHEL_LBS: Record<Commodity['crop_family'], number> = { corn: 56, soybeans: 60, wheat: 60 }

/** Thousands commas in their only right places: one to three digits, then groups of exactly three ("1,200", "1,000,000",
 * "2,500,000.25"). Nothing else counts as one -- "1200,500" or "45210,125" is a decimal comma (or a slip), not a thousand. */
const THOUSANDS_GROUPED = /^-?\d{1,3}(,\d{3})+(\.\d*)?$/
/** The same thousands grouping marked with spaces ("1 200", "1\u00a0000\u00a0000"; \s covers no-break and thin spaces). */
const SPACE_GROUPED = /^-?\d{1,3}(\s\d{3})+(\.\d*)?$/

/** A bushel or pound amount as the farmer typed it, ready for Number() -- the ONE rule every box is read by. The box itself
 * keeps exactly what was typed; this runs when the value is read (a check, a figure worked from it, a save), always on the
 * whole text, so typing key by key and pasting can never end differently. Spaces at the ends go; a space inside goes only as a
 * thousands mark ("1 200"), so "1200 500" is refused rather than read as 1,200,500. Commas go only when the whole amount is
 * grouped in thousands ("1,200", "1,000,000"). Any other comma -- "1200,5" or "892,86" from a phone keyboard that types a
 * decimal comma, "1200,500", ",500", "1,2345" -- is kept, so the box is refused, by name, instead of saving another amount. */
export function typedNumberText(value: string): string {
  const trimmed = value.trim()
  const compact = SPACE_GROUPED.test(trimmed) ? trimmed.replace(/\s/g, '') : trimmed
  return THOUSANDS_GROUPED.test(compact) ? compact.replace(/,/g, '') : compact
}

/** Plain digits with at most one decimal point ("1200", "1200.5", "1200.", ".5"), and a minus sign each box's own "more
 * than zero" check answers. Not "1e3" or "0x10", which Number() would quietly read as 1000 and 16. */
const PLAIN_AMOUNT = /^-?(\d+\.?\d*|\.\d+)$/

/** The number a typed amount box holds, read by typedNumberText's rule, or null when the box is blank or holds something
 * that is not a plain amount ("1200,5", "1e3", a word). Callers that must tell those two apart ask typedAmountProblem. */
export function typedAmount(text: string): number | null {
  const value = typedNumberText(text)
  if (!PLAIN_AMOUNT.test(value)) return null
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : null
}

/** Why a bushel or pound amount typed in a box cannot be saved as typed, or null when it can. Run it on the box's own text:
 * it reads it by typedNumberText's rule. A blank box and a zero are each caller's own question: only it knows whether the box
 * is optional.
 * - A comma still there after that rule is a decimal comma, often the only decimal key on a phone keypad, so the message names
 *   it and says how to get past it, instead of "type a number" about something that looks like one.
 * - At most two decimals: every bushel and pound column keeps two, so the server would round a third, and the same save
 *   retried would then be refused as different (a load) or written twice (a bin movement). Zeros after them change nothing
 *   ("1200.500" is 1200.5), so only a real third decimal is refused.
 * `name` is how the message names the box ("net bushels", "the gross weight"); `notNumber` is that box's own wording. */
export function typedAmountProblem(text: string, name: string, notNumber: string): string | null {
  const value = typedNumberText(text)
  if (!value) return null
  if (value.includes(',') && PLAIN_AMOUNT.test(value.replace(/,/g, ''))) return `A comma in ${name} is read only as a thousands mark, like 1,200. For a decimal, use a period, like 1200.5, or leave off the part after the comma.`
  if (!PLAIN_AMOUNT.test(value)) return notNumber
  if ((value.split('.')[1] ?? '').replace(/0+$/, '').length > 2) return `${name.charAt(0).toUpperCase()}${name.slice(1)} can have at most 2 decimals.`
  return null
}

/** Net bushels from a scale ticket's gross and tare pounds, rounded to the cent of a bushel. Null
 * unless both weights are plain numbers and the loaded truck weighs more than the empty one. The
 * weights are read as typed, thousands commas and all ("80,000"). A starting figure the farmer sees
 * and can change -- it is never sent without being shown. */
export function netBushelsFromWeights(gross: string, tare: string, lbsPerBushel: number): string | null {
  const g = typedAmount(gross)
  const t = typedAmount(tare)
  if (g === null || t === null || !(t > 0) || !(g > t) || !(lbsPerBushel > 0)) return null
  return (Math.round(((g - t) * 100) / lbsPerBushel) / 100).toFixed(2)
}

/** A load draft with its three typed amounts read by typedNumberText's rule, so what is checked again and sent is the
 * number the form showed ("80,000" goes as 80000), and a retry of the same ticket sends the same text every time. */
export function typedLoadDraft<T extends Pick<GrainLoadDraft, 'gross_lbs' | 'tare_lbs' | 'net_bushels'>>(draft: T): T {
  return { ...draft, gross_lbs: typedNumberText(draft.gross_lbs), tare_lbs: typedNumberText(draft.tare_lbs), net_bushels: typedNumberText(draft.net_bushels) }
}

/** LD-2: the four effects a saved load can have. Each is a separate visible write the farmer
 * confirmed on that save; nothing here ever happens silently. */
export type LoadEffectKey = 'bin_out' | 'bin_in' | 'contract_delivery' | 'harvest'

export const LOAD_EFFECT_KEYS: readonly LoadEffectKey[] = ['bin_out', 'bin_in', 'contract_delivery', 'harvest']

/** LD-2: which effects this draft's shape can actually reach. A load to a buyer cannot record a
 * contract delivery, and a load out of a bin cannot count toward a field's harvest. The database
 * carries the same four rules as check constraints; this is what keeps the form from ever offering
 * a box that could not be honoured. */
export function loadEffectsAvailable(draft: Pick<GrainLoadDraft, 'origin_kind' | 'destination_kind'>): LoadEffectKey[] {
  const available: LoadEffectKey[] = []
  if (draft.origin_kind === 'bin') available.push('bin_out')
  if (draft.destination_kind === 'bin') available.push('bin_in')
  if (draft.destination_kind === 'contract') available.push('contract_delivery')
  if (draft.origin_kind === 'field') available.push('harvest')
  return available
}

export function loadEffectFlag(key: LoadEffectKey): 'effect_bin_out' | 'effect_bin_in' | 'effect_contract_delivery' | 'effect_harvest' {
  if (key === 'bin_out') return 'effect_bin_out'
  if (key === 'bin_in') return 'effect_bin_in'
  if (key === 'contract_delivery') return 'effect_contract_delivery'
  return 'effect_harvest'
}

/** LD-2: the effects this draft will ACTUALLY perform -- the farmer's preference for each one,
 * narrowed to what the load's shape can reach.
 *
 * The flags on the draft are a preference, not a promise: they survive a change of origin or
 * destination so that a box the farmer never touched keeps its default, and a box they deliberately
 * unticked stays unticked if they come back to it. Clearing them as the shape changed looked tidier
 * and was wrong -- picking a bin cleared the contract-delivery default long before the farmer chose
 * a contract destination, so the box they were promised would be ticked appeared unticked. A browser
 * journey caught it. Narrowing happens here, at the one point that matters: what is sent. */
export function normalizeLoadEffects(draft: GrainLoadDraft): GrainLoadDraft {
  const available = loadEffectsAvailable(draft)
  let next = draft
  for (const key of LOAD_EFFECT_KEYS) {
    const flag = loadEffectFlag(key)
    if (!available.includes(key) && next[flag]) next = { ...next, [flag]: false }
  }
  return next
}

/** LD-2: the effects this draft is actually asking for, in a stable order. The form shows this back
 * to the farmer in words, so what is about to happen is on screen before the button is pressed. */
export function confirmedLoadEffects(draft: GrainLoadDraft): LoadEffectKey[] {
  return loadEffectsAvailable(draft).filter((key) => draft[loadEffectFlag(key)])
}

/** LD-2: the bushels a crop assignment has from loads. This is the ONLY record of a load's harvest
 * contribution: crop_assignments.harvested_bushels is one replaceable total that the Harvest form
 * overwrites whole, so a load increment would be erased by the next manual entry or double-counted
 * by it. Voided loads drop out here and nowhere else. */
export function harvestBushelsFromLoads(loads: readonly GrainLoad[], cropAssignmentId: string): number {
  return activeLoads(loads)
    .filter((load) => load.effect_harvest && load.origin_crop_assignment_id === cropAssignmentId)
    .reduce((total, load) => total + load.net_bushels, 0)
}

/** LD-2: what Harvest and Fields show beside the manual total. `difference` is present only when
 * both figures exist, because a difference against nothing is not a difference. */
export interface LoadHarvestComparison {
  fromLoads: number
  loadCount: number
  manual: number | null
  difference: number | null
}

export function loadHarvestComparison(
  loads: readonly GrainLoad[],
  cropAssignmentId: string,
  manual: number | null,
): LoadHarvestComparison {
  const contributing = activeLoads(loads)
    .filter((load) => load.effect_harvest && load.origin_crop_assignment_id === cropAssignmentId)
  const fromLoads = contributing.reduce((total, load) => total + load.net_bushels, 0)
  return {
    fromLoads,
    loadCount: contributing.length,
    manual,
    difference: manual === null || contributing.length === 0 ? null : fromLoads - manual,
  }
}

export interface GrainData { grain_elevator_costs?: import('./elevatorCosts').ElevatorCost[]; production_estimates: ProductionEstimate[]; grain_contracts: GrainContract[]; grain_contract_attachments?: GrainContractAttachment[]; grain_contract_deliveries: GrainContractDelivery[]; grain_loads: GrainLoad[]; grain_settlements?: GrainSettlement[]; grain_settlement_payments?: GrainSettlementPayment[]; marketing_plan_targets: MarketingPlanTarget[]; marketing_plan_settings?: MarketingPlanSettings[]; insurance_units: InsuranceUnit[]; grain_bins: GrainBin[]; bin_inventory: BinInventory[]; bin_transactions: BinTransaction[]; cash_bids: CashBid[]; usda_report_dates: UsdaReportDate[]; usda_market_reports: UsdaMarketReport[]; marketing_alert_rules: MarketingAlertRule[]; firm_offers: FirmOffer[]; grain_alert_settings: GrainAlertSettings | null; grain_sale_limits: GrainSaleLimit[]; grain_carry_settings: GrainCarrySettings | null; grain_carry_grids: GrainCarryGrid[]; capabilities?: GrainCapabilities }
export interface GrainWorkspace extends GrainData { fields: FieldsData }
export interface GrainRepository {
  getData(): Promise<GrainWorkspace>
  /** Pure read for projections such as Today: consumes an already-published context and performs no access resolution, queue
   * replay, due generation, or cache write; private financial rows behind `can_read_private_financials` as the database returns them. */
  getSnapshot?(context: FarmOperationContext): Promise<ReadOnlySnapshot<GrainWorkspace>>
  getNeedsAttentionQueueKey?(): Promise<string>
  saveProductionEstimate(estimate: ProductionEstimate): Promise<void>
  reconcileHarvestActual(estimate: ProductionEstimate, harvestActual: number): Promise<void>
  amendContract?(contract: GrainContract, request: import('./grainAmendments').Amendment): Promise<void>
  saveContract(contract: GrainContract): Promise<void>
  attachContractDocument?(contractId: string, file: File): Promise<void>
  getContractDocumentUrl?(contractId: string): Promise<string>
  deleteContractDocument?(contractId: string): Promise<void>
  cancelContractDocumentUpload?(contractId: string): Promise<void>
  finalizeContractPriceLeg(contractId: string, leg: 'futures_price' | 'basis', value: number): Promise<void>
  editContract(contractId: string, reason: string, changes: GrainContractCorrection, expectedUpdatedAt: string, operationId: string): Promise<GrainContract>
  deleteContract(contractId: string, reason: string, expectedUpdatedAt: string, operationId: string): Promise<ContractDeleteResult>
  /** LD-1: one saved ticket per id. A retry after a lost response replays rather than writing a
   * second load, so the caller keeps one id for one ticket across every attempt. */
  /** LD-1: the farm's trucks, read only when the Loads form is open. Deliberately NOT part of the
   * grain workspace: Today serves its front door from the same workspace load, and a named rep's
   * Today must make no equipment read at all. */
  listLoadTrucks(): Promise<LoadTruck[]>
  /** LD-4 repair: what one bin holds, by crop year, as the database sees it. Null means the answer
   * is not available -- offline, or the migration is not applied -- and the caller must fall back
   * to the workspace derivation rather than treat an empty list as "this bin holds nothing". */
  listBinLots(binId: string): Promise<BinLotOnHand[] | null>
  /** LD-2: the loads that carry a harvest contribution, for the derived "from loads" figure on
   * Harvest and Fields. Read for the same reason listLoadTrucks is and kept out of the workspace for
   * the same reason: a scale ticket is private financial data, and Harvest is a screen a worker
   * without financial access uses every day. The caller asks for this ONLY when that member can read
   * private financials, so a worker's Harvest makes no load read at all. */
  /** `complete` is false when the farm has more contributing tickets than one read returns. The
   * figure is a SUM, so a capped read would understate it silently and "Use load total" would
   * overwrite a typed harvest with a partial total. The screens say "at least" and withhold that
   * action instead. */
  listHarvestLoads(): Promise<{ loads: GrainLoad[]; complete: boolean }>
  /** LD-2: name the crop year of a bin movement written before crop years existed. Owner or manager
   * only, one-way, and refused by the server when the answer would leave that year short. */
  assignBinMovementCropYear(transactionId: string, cropYear: number): Promise<BinTransaction>
  saveLoad(id: string, draft: GrainLoadDraft): Promise<GrainLoad>
  voidLoad(loadId: string, reason: string): Promise<LoadVoidResult>
  saveSettlement?(value: GrainSettlement): Promise<GrainSettlement>
  saveSettlementPayment?(value: GrainSettlementPayment): Promise<GrainSettlementPayment>
  recordContractDelivery(delivery: GrainContractDelivery): Promise<void>
  saveMarketingPlanTarget(target: MarketingPlanTarget): Promise<void>
  replaceMarketingPlanTargets(scope: PositionScope, targets: MarketingPlanTarget[]): Promise<void>
  appendMarketingPlanTargets(scope: PositionScope, targets: MarketingPlanTarget[]): Promise<void>
  saveElevatorCost(farmId: string, elevatorKey: string, cost: number | null, expectedUpdatedAt: string | null): Promise<import('./elevatorCosts').ElevatorCost>
  saveCashBid(bid: CashBid): Promise<void>
  saveMarketingAlertRule(rule: MarketingAlertRule): Promise<void>
  deleteMarketingAlertRule(id: string): Promise<void>
  saveFirmOffer(offer: FirmOffer): Promise<void>
  fillFirmOffer(offer: FirmOffer, contract: GrainContract): Promise<FirmOfferFill>
  deleteFirmOffer(id: string): Promise<void>
  upsertGrainBin(bin: GrainBin): Promise<void>
  appendBinTransaction(transaction: BinTransaction): Promise<void>
  saveGrainAlertSettings(settings: GrainAlertSettings): Promise<void>
  /** These three return the saved row so the screen can adopt the server's updated_at without a full workspace reload. */
  saveGrainSaleLimit(limit: GrainSaleLimit): Promise<GrainSaleLimit>
  saveMarketingPlanSettings(scope: PositionScope, settings: Omit<MarketingPlanSettings, keyof PositionScope | 'id' | 'created_at' | 'updated_at'>, expectedUpdatedAt: string | null): Promise<MarketingPlanSettings>
  saveMarketingPlan(scope: PositionScope, settings: Omit<MarketingPlanSettings, keyof PositionScope | 'id' | 'created_at' | 'updated_at'>, expectedUpdatedAt: string | null, expectedTargets: MarketingPlanTarget[], newTargets: MarketingPlanTarget[]): Promise<{ settings: MarketingPlanSettings; targets: MarketingPlanTarget[] }>
  saveGrainCarrySettings(settings: GrainCarrySettings): Promise<GrainCarrySettings>
  saveGrainCarryGrid(grid: GrainCarryGrid): Promise<GrainCarryGrid>
}
export interface GrainServices {
  grainRepository: GrainRepository
  profitabilityRepository: ProfitabilityRepository
  createGrainId: () => string
  readBidVersion?(context: FarmOperationContext): Promise<{ latest: Pick<CashBid, 'id' | 'updated_at'> | null; count: number | null }>
}

const finite = (value: number | null) => value === null || Number.isFinite(value)
export function validateGrainContract(contract: GrainContract, commodityIds: Set<string>): string[] {
  const errors: string[] = []
  if (!Number.isInteger(contract.crop_year) || contract.crop_year < 1900 || contract.crop_year > 2200) errors.push('Crop year must be between 1900 and 2200.')
  if (!commodityIds.has(contract.commodity_id)) errors.push('Choose a valid commodity.')
  if (!Object.values<GrainContractType>({ cash_spot: 'cash_spot', forward_cash: 'forward_cash', basis: 'basis', hta: 'hta' }).includes(contract.contract_type)) errors.push('Choose a valid contract type.')
  if (contract.buyer.trim().length < 1 || contract.buyer.trim().length > 200) errors.push('Buyer is required and must be 200 characters or fewer.')
  if (!enterpriseLabelFits(contract.enterprise_label)) errors.push('Enterprise label must be 1 to 160 characters.')
  if (!Number.isFinite(contract.bushels) || contract.bushels <= 0) errors.push('Bushels must be greater than zero.')
  if (!finite(contract.cash_price) || !finite(contract.futures_price) || !finite(contract.basis) || (contract.cash_price !== null && contract.cash_price < 0) || (contract.futures_price !== null && contract.futures_price < 0)) errors.push('Prices and basis must be finite; cash and futures prices cannot be negative.')
  if (!Number.isFinite(contract.premium_cents_per_bu) || contract.premium_cents_per_bu < 0) errors.push('Premium must be a finite value of zero or more cents per bushel.')
  if (!Number.isSafeInteger(contract.fee_cents ?? 0) || (contract.fee_cents ?? 0) < 0) errors.push('Fees must be a whole number of cents, zero or more.')
  if (contract.delivery_cost_per_bushel != null && inputAmount(String(contract.delivery_cost_per_bushel), 6, 999999.999999) !== contract.delivery_cost_per_bushel) errors.push('Per-bushel delivery cost must be between $0 and less than $1,000,000, with up to six decimals.')
  if (contract.delivery_location != null && (!contract.delivery_location.trim() || contract.delivery_location.length > 200)) errors.push('Delivery location must be 1 to 200 characters when present.')
  if (contract.sale_date != null && !isCalendarDate(contract.sale_date)) errors.push('Sale date must be a real date (YYYY-MM-DD) or left blank.')
  if (contract.pricing_deadline != null && !isCalendarDate(contract.pricing_deadline)) errors.push('Pricing deadline must be a real date (YYYY-MM-DD) or left blank.')
  if (contract.deferred_payment_date != null && !isCalendarDate(contract.deferred_payment_date)) errors.push('Payment date must be a real date (YYYY-MM-DD) or left blank.')
  if (contract.futures_month != null && !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(contract.futures_month)) errors.push('Futures month must be a real month (YYYY-MM) or left blank.')
  const marketingType = contract.marketing_type ?? null
  if (marketingType !== null && !['delayed_price', 'minimum_price', 'deferred_payment'].includes(marketingType)) errors.push('Choose a valid sales arrangement.')
  if (contract.minimum_price != null && (!Number.isFinite(contract.minimum_price) || contract.minimum_price < 0)) errors.push('Minimum price must be a valid cash price of zero or more.')
  if (marketingType === 'delayed_price' && contract.contract_type !== 'forward_cash') errors.push('Record a delayed-price contract as a purchase contract.')
  if (contract.minimum_price != null && contract.cash_price !== null &&
      Math.round(contract.cash_price * 1e6) + Math.round(contract.premium_cents_per_bu * 10000) < Math.round(contract.minimum_price * 1e6)) {
    errors.push('The cash price including premium must meet the contract minimum.')
  }
  if (marketingType === 'minimum_price' && (contract.contract_type !== 'forward_cash' || contract.minimum_price === null || contract.minimum_price === undefined)) errors.push('Record a minimum-price contract as a purchase contract with its minimum cash price.')
  if (marketingType === 'deferred_payment' && (!contract.deferred_payment_date || contract.cash_price === null)) errors.push('A deferred-payment contract needs its payment date and a confirmed cash price.')
  if (contract.landlord_name != null && (!contract.landlord_name.trim() || contract.landlord_name.length > 200)) errors.push('Landlord name must be 1 to 200 characters when present.')
  if (contract.landlord_share_pct != null && (!Number.isFinite(contract.landlord_share_pct) || contract.landlord_share_pct <= 0 || contract.landlord_share_pct >= 100)) errors.push('Landlord share must be more than 0% and less than 100%.')
  if ((contract.landlord_name == null) !== (contract.landlord_share_pct == null)) errors.push('Add both the landlord name and their share, or leave both blank.')
  if (contract.delivery_start && contract.delivery_end && contract.delivery_end < contract.delivery_start) errors.push('Delivery end must be on or after delivery start.')
  if ((contract.contract_type === 'cash_spot' || contract.contract_type === 'forward_cash') && contract.cash_price === null && marketingType !== 'delayed_price' && marketingType !== 'minimum_price') errors.push('Cash and forward cash contracts require a cash price unless they are delayed-price or minimum-price contracts.')
  if (contract.contract_type === 'basis' && contract.basis === null) errors.push('Basis contracts require a basis.')
  if (contract.contract_type === 'hta' && contract.futures_price === null) errors.push('HTA contracts require a futures price.')
  return errors
}

/** Basis is stored and typed in dollars per bushel, but farmers say it in cents ("35 under"). A
 * real basis is a few dimes either side of futures, so a value of two dollars or more is almost
 * always cents typed into a dollar box. Farm Rx asks before saving such a value; it never converts
 * the number on the farmer's behalf. */
export const BASIS_CENTS_LIMIT = 2

export function basisLooksLikeCents(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) >= BASIS_CENTS_LIMIT
}

/** Stored cash bids use up to six decimals. Keep the displayed price consistent with the profit calculation. */
export const grainBidFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 })

/** The basis columns keep six decimals, so the question shows every one of them: "Keep this basis" saves exactly the figure asked about. */
const basisAsTyped = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6, useGrouping: false })
export function basisCentsPrompt(value: number): { title: string; body: string; confirmLabel: string } {
  const sign = value < 0 ? '-' : ''
  const cents = Math.abs(value)
  // Up to four decimals, so a quarter-cent basis (-35.25 cents) is advised as -0.3525, not rounded to -0.35.
  const asDollars = String(Number((value / 100).toFixed(4)))
  return {
    title: `Basis of ${sign}$${basisAsTyped.format(cents)} per bushel?`,
    body: `Basis is entered in dollars per bushel. For ${cents} cents ${value < 0 ? 'under' : 'over'}, go back and type ${asDollars}.`,
    confirmLabel: 'Keep this basis',
  }
}

export function activeProductionForScope(workspace: GrainWorkspace, scope: PositionScope): number {
  const estimate = workspace.production_estimates.find((item) => sameScope(item, scope))
  if (!estimate) return 0
  return estimate.drives_math === 'actual' && estimate.actual_bushels !== null ? estimate.actual_bushels : estimate.expected_bushels
}

/** The newest crop year's estimate: where a Today grain-delivery intent lands and the position Today's grain line summarizes (the
 * repository sorts estimates oldest first, which is right for planning but wrong for work being recorded now); between estimates
 * of the same year the first stays. */
export function deliveryDefaultEstimate<T extends { crop_year: number }>(estimates: readonly T[]): T | undefined {
  return estimates.reduce<T | undefined>((newest, estimate) => (!newest || estimate.crop_year > newest.crop_year ? estimate : newest), undefined)
}

/** The farm's current day (YYYY-MM-DD) the marketing plan is judged against: the farm's day in its stored time zone, the same day
 * Today places, so the Overview and the grain line count the same targets on either side of a month boundary wherever the
 * device happens to be. The year is kept, so a plan that crosses New Year counts the right months. */
export function planDateFor(now: Date, timeZone: string | null | undefined): string {
  return farmCalendarDate(now, timeZone)
}

/** The marketing plan's cumulative target through a date's month, as the Overview's plan status accumulates it: every target
 * whose year and month are at or before that month counts. Comparing the year as well as the month keeps a plan that crosses
 * New Year honest: in January 2027 a 2026 plan's October target is already due, and a 2027 crop's March target is not yet due
 * in October 2026. Today's grain line and the Overview share this rule so the two screens report the same planned percent. */
export function plannedPercentThroughDate(targets: readonly { target_month: string; target_pct_of_production: number }[], throughDate: string): number {
  const through = throughDate.slice(0, 7)
  return targets.filter((target) => target.target_month.slice(0, 7) <= through).reduce((total, target) => total + target.target_pct_of_production, 0)
}

/** Shared by the marketing plan and alert rules: signed contract bushels / active production. */
export function marketedPercent(workspace: GrainWorkspace, scope: PositionScope): number {
  const production = activeProductionForScope(workspace, scope)
  if (!production) return 0
  return workspace.grain_contracts.filter((item) => sameScope(item, scope)).reduce((sum, item) => sum + item.bushels, 0) / production * 100
}
