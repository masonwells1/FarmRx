import { elevatorCost, withElevatorCost, validateElevatorCost, type ElevatorCost } from './elevatorCosts'
import { settlementGross } from './settlementSummary'
import { amendPreview, type Amendment } from './grainAmendments'
import type { FieldsRepository } from './fields'
import { isLotMovementSuperseded } from './committedFree'
import type { BinTransaction, BinTransactionDirection, CashBid, FirmOffer, GrainAlertSettings, GrainBin, GrainCarryGrid, GrainCarrySettings, GrainContract, GrainContractAttachment, GrainContractCorrection, GrainContractDelivery, GrainData, GrainLoad, GrainLoadDraft, GrainRepository, GrainSaleLimit, GrainWorkspace, LoadVoidBlocker, LoadVoidResult, MarketingAlertRule, MarketingPlanSettings, MarketingPlanTarget, PositionScope, ProductionEstimate, UsdaMarketReport, UsdaReportDate } from './grain'
import { normalizeGrainCarryGrid, normalizeGrainCarrySettings, normalizeGrainSaleLimit, validateGrainCarryGrid, validateGrainCarrySettings, validateGrainSaleLimit } from './grainSettings'
import { contractIsCorrectable, typedAmount, contractIsDeletable, enterpriseLabelFits, isCalendarDate, MARKETING_PLAN_PERCENT_TOLERANCE, validateTarget, loadEffectsAvailable, loadLotFor, lotsSaveResolvesAgainst, recordedBinLots, sameScope, scopeOf, validateAssignedCropYear, validateContractCorrectionReason, validateGrainContract, validateGrainLoad, validateGrainLoadShape, validateLoadVoidReason } from './grain'
import { validateAlertEmails, validateMarketingAlertRule } from './marketingAlerts'
import { validateMarketingPlanSettings, type MarketingPlanSettingValues } from './marketingPlanSettings'
import { farmCalendarDate } from './farmDates'
import { FILLED_OFFER_DELETE_MESSAGE, validateFirmOffer } from './firmOffers'
import { DELETE_PERMISSION_MESSAGE } from './saveDurability'
import { activeBinCommodityIds, deriveBinOnHand, PRE_BASELINE_BIN_MOVEMENT_MESSAGE, validateBinTransaction, validateGrainBin } from './binLedger'

const STORAGE_KEY = 'farm-rx-local-data'
const STORAGE_VERSION = 2
const now = () => new Date().toISOString()
export const mockFirmOfferIsExpired = (offer: FirmOffer, at = new Date(), timeZone?: string | null) => offer.expires_on !== null && offer.expires_on < farmCalendarDate(at, timeZone)
export const createGrainId = () => crypto.randomUUID()
const seedId = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`
const year = new Date().getFullYear()
type Envelope = { version: number; fields?: unknown; grain?: unknown }
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const contractDefaults = (row: GrainContract): GrainContract => ({ sale_date: null, futures_month: null, pricing_deadline: null, delivery_location: null, fee_cents: 0, marketing_type: null, minimum_price: null, deferred_payment_date: null, landlord_name: null, landlord_share_pct: null, marketing_history: [], ...row })
const requiredGrainArrays: Array<'production_estimates' | 'grain_contracts' | 'marketing_plan_targets' | 'insurance_units' | 'grain_bins' | 'bin_inventory' | 'cash_bids' | 'marketing_alert_rules'> = ['production_estimates', 'grain_contracts', 'marketing_plan_targets', 'insurance_units', 'grain_bins', 'bin_inventory', 'cash_bids', 'marketing_alert_rules']

export function readGrain(value: unknown): GrainData | null {
  if (!isRecord(value) || !requiredGrainArrays.every((key) => Array.isArray(value[key]))) return null
  const marketing_plan_settings = Array.isArray(value.marketing_plan_settings)
    ? value.marketing_plan_settings.filter((row): row is MarketingPlanSettings =>
      isRecord(row) && Number.isInteger(row.crop_year) && !validateMarketingPlanSettings(row as unknown as MarketingPlanSettings, Number(row.crop_year)).length)
    : []
  // Explicit projection discards the old bad nested `fields` copy on read.
  const grain_elevator_costs = Array.isArray(value.grain_elevator_costs) ? value.grain_elevator_costs.filter((row): row is ElevatorCost => {
    if (!isRecord(row) || typeof row.farm_id !== 'string' || typeof row.elevator_key !== 'string' ||
        typeof row.updated_at !== 'string' || !Number.isFinite(Date.parse(row.updated_at)) ||
        (row.cost_per_bushel !== null && typeof row.cost_per_bushel !== 'number')) return false
    try { validateElevatorCost(row.elevator_key, row.cost_per_bushel); return true } catch { return false }
  }) : []
  return { grain_elevator_costs, marketing_plan_settings, ...Object.fromEntries(requiredGrainArrays.map((key) => [key, key === 'grain_contracts' ? (value[key] as GrainContract[]).map(contractDefaults) : value[key]])), grain_settlements: Array.isArray(value.grain_settlements) ? value.grain_settlements as NonNullable<GrainData['grain_settlements']> : [], grain_settlement_payments: Array.isArray(value.grain_settlement_payments) ? value.grain_settlement_payments as NonNullable<GrainData['grain_settlement_payments']> : [], grain_contract_attachments: Array.isArray(value.grain_contract_attachments) ? value.grain_contract_attachments as GrainContractAttachment[] : [], grain_contract_deliveries: Array.isArray(value.grain_contract_deliveries) ? value.grain_contract_deliveries as GrainContractDelivery[] : [], grain_loads: Array.isArray(value.grain_loads) ? value.grain_loads as GrainLoad[] : [], bin_transactions: Array.isArray(value.bin_transactions) ? value.bin_transactions as BinTransaction[] : [], usda_market_reports: Array.isArray(value.usda_market_reports) ? value.usda_market_reports as UsdaMarketReport[] : [], firm_offers: Array.isArray(value.firm_offers) ? value.firm_offers as FirmOffer[] : [], usda_report_dates: Array.isArray(value.usda_report_dates) ? value.usda_report_dates : [], grain_alert_settings: value.grain_alert_settings && isRecord(value.grain_alert_settings) ? value.grain_alert_settings as unknown as GrainAlertSettings : null, grain_sale_limits: Array.isArray(value.grain_sale_limits) ? value.grain_sale_limits as GrainSaleLimit[] : [], grain_carry_settings: value.grain_carry_settings && isRecord(value.grain_carry_settings) ? value.grain_carry_settings as unknown as GrainCarrySettings : null, grain_carry_grids: Array.isArray(value.grain_carry_grids) ? value.grain_carry_grids as GrainCarryGrid[] : [], capabilities: { bin_movements: true, contract_price_finalization: true, contract_deliveries: true, persisted_settings: true, marketing_plan_settings: true, elevator_costs: true, grain_settlements: true, contract_details: true, contract_documents: false } } as GrainData
}

function seedGrain(farmId: string): Omit<GrainData, 'bin_transactions' | 'grain_contract_deliveries'> {
  const timestamp = `${year}-01-01T00:00:00.000Z`
  const production = (value: number, commodity_id: string, aph: number, actual: number | null = null, drives_math: ProductionEstimate['drives_math'] = 'projected'): ProductionEstimate => ({ id: seedId(500 + value), farm_id: farmId, crop_year: year, commodity_id, operating_entity_id: null, enterprise_label: null, planted_acres: null, aph_yield: aph, expected_bushels: 0, actual_bushels: actual, drives_math, notes: null, created_at: timestamp, updated_at: timestamp })
  const contract = (value: number, commodity_id: string, contract_type: GrainContract['contract_type'], buyer: string, bushels: number, cash_price: number | null, futures_price: number | null, basis: number | null, premium = 0): GrainContract => ({ id: seedId(600 + value), farm_id: farmId, crop_year: year, commodity_id, operating_entity_id: null, enterprise_label: null, contract_type, buyer, bushels, futures_price, basis, cash_price, delivery_start: `${year}-09-01`, delivery_end: `${year}-11-30`, contract_number: `WR-${year}-${101 + value}`, premium_cents_per_bu: premium, sale_date: null, futures_month: null, pricing_deadline: null, delivery_location: 'Main elevator', fee_cents: 0, marketing_type: null, minimum_price: null, deferred_payment_date: null, landlord_name: null, landlord_share_pct: null, notes: null, created_at: timestamp, updated_at: timestamp })
  const target = (value: number, commodity_id: string, month: number, pct: number, price: number | null): MarketingPlanTarget => ({ id: seedId(700 + value), farm_id: farmId, crop_year: year, commodity_id, operating_entity_id: null, enterprise_label: null, target_month: `${year}-${String(month).padStart(2, '0')}-01`, target_pct_of_production: pct, target_price: price, breakeven_relative_pct: null, deadline: `${year}-${String(month).padStart(2, '0')}-28`, notes: null, created_at: timestamp, updated_at: timestamp })
  const insurance = (value: number, commodity_id: string, name: string, acres: number, aph: number, coverage: number, revenue: number) => ({ id: seedId(800 + value), farm_id: farmId, crop_year: year, commodity_id, operating_entity_id: null, enterprise_label: null, unit_name: name, insured_acres: acres, aph, coverage_level_pct: coverage, revenue_guarantee_per_acre: revenue, guarantee_per_bu: revenue / aph, notes: null, created_at: timestamp, updated_at: timestamp })
  const bins = [{ id: seedId(901), farm_id: farmId, name: 'North dryer bin', capacity_bu: 42000, location_type: 'on_farm' as const, location_name: 'Home farm', notes: null, moisture_pct: 14.2, moisture_checked_on: `${year}-01-01`, created_at: timestamp, updated_at: timestamp }, { id: seedId(902), farm_id: farmId, name: 'South storage bin', capacity_bu: 30000, location_type: 'on_farm' as const, location_name: 'Home farm', notes: null, moisture_pct: null, moisture_checked_on: null, created_at: timestamp, updated_at: timestamp }, { id: seedId(903), farm_id: farmId, name: 'White corn IP bin', capacity_bu: 18000, location_type: 'on_farm' as const, location_name: 'Home farm', notes: null, moisture_pct: 15.4, moisture_checked_on: `${year}-01-01`, created_at: timestamp, updated_at: timestamp }]
  const bid = (value: number, elevator: string, commodity_id: string, date: string, basis: number, cash_price: number | null): CashBid => ({ id: seedId(1000 + value), farm_id: farmId, elevator, commodity_id, bid_date: date, basis, cash_price, delivery_start: null, delivery_end: null, notes: null, feed_source: null, feed_report_id: null, feed_geography: null, created_at: timestamp, updated_at: timestamp })
  const report = (value: number, report_name: string, report_date: string, release_at: string | null, source_url: string): UsdaReportDate => ({ id: seedId(1100 + value), report_name, report_date, release_at, source_url, notes: null, created_at: timestamp, updated_at: timestamp })
  const usda = 'https://www.nass.usda.gov/Publications/Calendar/2026/2026ReleaseCalendar_12Months_11x17_Color.pdf'
  return { production_estimates: [production(1, 'corn_yellow', 202, 199850), production(2, 'corn_white', 190), production(3, 'corn_non_gmo', 180), production(4, 'soybeans', 62, 33240), production(5, 'soybeans_double_crop', 46, 4140), production(6, 'wheat', 82, 11460, 'actual')], grain_contracts: [contract(1, 'corn_yellow', 'forward_cash', 'Cargill - Olney', 72000, 4.86, null, null), contract(2, 'corn_yellow', 'hta', 'ADM - Mt. Carmel', 30000, null, 4.74, null), contract(3, 'soybeans', 'forward_cash', 'Cargill - Olney', 12000, 10.68, null, null), contract(4, 'corn_white', 'basis', 'Premier White Corn', 18000, null, null, -0.12, 28)], marketing_plan_targets: [target(1, 'corn_yellow', 3, 10, 4.8), target(2, 'corn_yellow', 6, 10, 4.95), target(3, 'corn_yellow', 9, 15, 5.05), target(4, 'corn_yellow', 11, 15, null), target(5, 'soybeans', 5, 10, 10.7), target(6, 'soybeans', 8, 10, 10.95), target(7, 'soybeans', 10, 15, null)], insurance_units: [insurance(1, 'corn_yellow', 'Corn enterprise unit', 1014.25, 202, 80, 790), insurance(2, 'corn_white', 'White corn enterprise unit', 280, 190, 80, 780), insurance(3, 'corn_non_gmo', 'Non-GMO corn unit', 155.5, 180, 80, 710), insurance(4, 'soybeans', 'Soybean enterprise unit', 544.25, 62, 80, 405), insurance(5, 'wheat', 'Wheat enterprise unit', 142, 82, 75, 405)], grain_bins: bins, bin_inventory: [{ id: seedId(951), farm_id: farmId, grain_bin_id: bins[0].id, crop_year: year, commodity_id: 'corn_yellow', bushels: 27800, committed_bushels: 18400, measured_at: timestamp, notes: null, created_at: timestamp, updated_at: timestamp }, { id: seedId(952), farm_id: farmId, grain_bin_id: bins[1].id, crop_year: year, commodity_id: 'soybeans', bushels: 16500, committed_bushels: 4200, measured_at: timestamp, notes: null, created_at: timestamp, updated_at: timestamp }, { id: seedId(953), farm_id: farmId, grain_bin_id: bins[2].id, crop_year: year, commodity_id: 'corn_white', bushels: 11250, committed_bushels: 6000, measured_at: timestamp, notes: null, created_at: timestamp, updated_at: timestamp }], cash_bids: [bid(1, 'Cargill - Olney', 'corn_yellow', `${year}-07-08`, -0.24, 4.44), bid(2, 'Cargill - Olney', 'corn_yellow', `${year}-07-10`, -0.22, 4.46), bid(3, 'ADM - Mt. Carmel', 'corn_yellow', `${year}-07-09`, -0.28, 4.4), bid(4, 'ADM - Mt. Carmel', 'corn_yellow', `${year}-07-10`, -0.26, 4.42), bid(5, 'Cargill - Olney', 'soybeans', `${year}-07-10`, -0.35, 10.07), bid(6, 'ADM - Mt. Carmel', 'soybeans', `${year}-07-10`, -0.39, 10.03), bid(7, 'Premier White Corn', 'corn_white', `${year}-07-10`, -0.12, null)], usda_market_reports: [], usda_report_dates: [...['01-12', '02-10', '03-10', '04-09', '05-12', '06-11', '07-10', '08-12', '09-11', '10-09', '11-10', '12-10'].map((date, index) => report(index + 1, 'WASDE', `${year}-${date}`, `${year}-${date}T12:00:00-04:00`, 'https://www.usda.gov/about-usda/general-information/staff-offices/office-chief-economist/commodity-markets/wasde-report')), report(20, 'Grain Stocks', `${year}-03-31`, `${year}-03-31T12:00:00-04:00`, usda), report(21, 'Grain Stocks', `${year}-06-30`, `${year}-06-30T12:00:00-04:00`, usda), report(22, 'Grain Stocks', `${year}-09-30`, `${year}-09-30T12:00:00-04:00`, usda), report(23, 'Prospective Plantings', `${year}-03-31`, `${year}-03-31T12:00:00-04:00`, usda), ...['04-06', '05-04', '06-01', '07-06', '08-03', '09-08', '10-05', '11-02'].map((date, index) => report(30 + index, 'Crop Progress', `${year}-${date}`, `${year}-${date}T16:00:00-04:00`, usda))], marketing_alert_rules: [], firm_offers: [], grain_alert_settings: null, grain_sale_limits: [], grain_carry_settings: null, grain_carry_grids: [], grain_loads: [] }
}

function reconcileProduction(fields: GrainWorkspace['fields'], data: GrainData): GrainData {
  return { ...data, production_estimates: data.production_estimates.map((estimate) => {
    const planted_acres = fields.crop_assignments.filter((assignment) => assignment.crop_year === estimate.crop_year && assignment.commodity_id === estimate.commodity_id && (estimate.operating_entity_id === null || fields.fields.find((field) => field.id === assignment.field_id)?.operating_entity_id === estimate.operating_entity_id)).reduce((total, assignment) => total + assignment.planted_acres, 0)
    return { ...estimate, planted_acres, expected_bushels: planted_acres * estimate.aph_yield }
  }) }
}

async function load(fieldsRepository: FieldsRepository): Promise<GrainWorkspace> {
  const fields = await fieldsRepository.getData()
  try { const saved = localStorage.getItem(STORAGE_KEY); if (saved) { const envelope = JSON.parse(saved) as Envelope; const grain = envelope.version === STORAGE_VERSION ? readGrain(envelope.grain) : null; if (grain) { const updated = grain.usda_report_dates.length ? grain : { ...grain, usda_report_dates: seedGrain(fields.farm.id).usda_report_dates }; return { ...reconcileProduction(fields, updated), fields } } } } catch { /* seed without compromising the authoritative Fields slice */ }
  const grain = reconcileProduction(fields, { ...seedGrain(fields.farm.id), marketing_plan_settings: [], bin_transactions: [], grain_contract_deliveries: [], capabilities: { bin_movements: true, contract_price_finalization: true, contract_deliveries: true, persisted_settings: true, marketing_plan_settings: true, elevator_costs: true, grain_settlements: true, contract_details: true, contract_documents: false } }); persist(grain); return { ...grain, fields }
}

export function writeGrainEnvelope(existing: string | null, grain: GrainData & { fields?: unknown }): string {
  let fields: unknown
  try { const parsed = existing ? JSON.parse(existing) : null; if (isRecord(parsed) && parsed.version === STORAGE_VERSION) fields = parsed.fields } catch { /* current write still succeeds */ }
  // Grain owns only its own slice; it never serializes GrainWorkspace.fields.
  const { fields: _fields, ...grainSlice } = grain as GrainData & { fields?: unknown }
  return JSON.stringify({ version: STORAGE_VERSION, ...(fields === undefined ? {} : { fields }), grain: grainSlice } satisfies Envelope)
}
function persist(grain: GrainData) {
  const { fields: _fields, ...grainSlice } = grain as GrainData & { fields?: unknown }
  localStorage.setItem(STORAGE_KEY, writeGrainEnvelope(localStorage.getItem(STORAGE_KEY), grainSlice))
}
/** LD-2: one bin movement a load causes. The mock writes these for real rather than recording the
 * flag and stopping, because a fake that quietly skips the effect would let a test prove the
 * opposite of what the product does. */
function loadMovement(load: GrainLoad, binId: string, direction: BinTransactionDirection, note: string, sourceKind: string): BinTransaction {
  return {
    id: createGrainId(), farm_id: load.farm_id, grain_bin_id: binId, direction,
    bushels: load.net_bushels, commodity_id: load.commodity_id, crop_year: load.crop_year,
    occurred_on: load.load_date, note, source_kind: sourceKind, grain_load_id: load.id,
    created_at: now(),
  }
}

/** LD-2: the bushels of one lot -- a commodity AND a crop year -- in one bin. The baseline counts
 * only for its own crop year, and rows carrying no crop year are their own bucket and are never
 * credited to a named year. */
function lotBalance(workspace: GrainWorkspace, binId: string, commodityId: string, cropYear: number | null): number {
  const baseline = workspace.bin_inventory.find((row) => row.grain_bin_id === binId)
  const base = baseline && baseline.commodity_id === commodityId && baseline.crop_year === cropYear ? baseline.bushels : 0
  return workspace.bin_transactions
    .filter((row) => row.grain_bin_id === binId && row.commodity_id === commodityId && row.crop_year === cropYear)
    // LD-4 repair (Codex P2 on ceb547b): a movement the baseline already measured is not counted
    // again, which is the rule assign_bin_movement_crop_year applies and the rule this function
    // was missing entirely. Without it an older outbound movement is subtracted twice and the mock
    // refuses a crop-year assignment the server accepts -- the same mock-against-server divergence
    // found two rounds ago in saveLoad, in the one helper that had not been checked against it.
    //
    // isLotMovementSuperseded, not a fourth copy of the predicate: it is the browser's single
    // statement of "the baseline already covers this", and bin_lots derives through it too.
    .filter((row) => !isLotMovementSuperseded(baseline, row))
    .reduce((total, row) => total + (row.direction === 'in' ? row.bushels : -row.bushels), base)
}

/** LD-4 repair (Codex P2 on 849959d): every refusal append_bin_movement makes, in ONE place, so
 * both writers of a movement enforce the same ones.
 *
 * A load's bin-out effect was pushed straight into bin_transactions with no balance check at all,
 * so a mock-backed workflow could name an emptied lot and create negative inventory -- a save the
 * real RPC refuses with FR001. Sixth stand-in on this tranche found disagreeing with the server,
 * and the first in a WRITE path rather than a read: the round-17 audit checked what the stand-ins
 * returned, not what they refused.
 *
 * The lot balance -- the same arithmetic narrowed to one crop year -- is checked here too. The
 * manual movement path never had it either; it stopped at the commodity balance, which is the
 * server's guard immediately before it. */
function binMovementRefusal(workspace: GrainWorkspace, movement: BinTransaction): string | null {
  const bin = workspace.grain_bins.find((item) => item.id === movement.grain_bin_id)
  const inventory = workspace.bin_inventory.find((item) => item.grain_bin_id === movement.grain_bin_id)
  const prior = workspace.bin_transactions.filter((item) => item.grain_bin_id === movement.grain_bin_id)
  if (!bin || !workspace.fields.commodities.some((commodity) => commodity.id === movement.commodity_id)) return 'Choose a bin and commodity from this farm.'
  if (inventory && movement.occurred_on <= inventory.measured_at.slice(0, 10)) return PRE_BASELINE_BIN_MOVEMENT_MESSAGE
  const active = activeBinCommodityIds(inventory, prior)
  if (active.length && !active.includes(movement.commodity_id)) return `This bin still holds ${active.join(' and ')}. Empty those lots before storing another crop.`
  const signed = movement.direction === 'in' ? movement.bushels : -movement.bushels
  const lotInventory = inventory?.commodity_id === movement.commodity_id ? inventory : undefined
  const next = deriveBinOnHand(lotInventory, prior.filter((item) => item.commodity_id === movement.commodity_id)).rawOnHand + signed
  if (next < 0) return 'This movement would make the bin balance negative.'
  // Rows carrying no crop year are their own bucket and are never credited to a named year, so a
  // movement without one is answered by the commodity balance above and nothing further.
  if (movement.crop_year !== null && lotBalance(workspace, movement.grain_bin_id, movement.commodity_id, movement.crop_year) + signed < 0) {
    return `That bin does not hold enough of the ${movement.crop_year} crop.`
  }
  const total = active.reduce((sum, commodity) => sum + deriveBinOnHand(inventory?.commodity_id === commodity ? inventory : undefined, prior.filter((item) => item.commodity_id === commodity)).rawOnHand, 0) + signed
  if (total > bin.capacity_bu) return 'This movement would put more grain in the bin than it holds.'
  return null
}

/** Refusal audit (LD-010): small statements of what the live path refuses, shared by the methods
 * below so each one does not grow its own copy. */
const INVALID_GRAIN_DATA = 'Farm Rx found invalid grain data. Please contact support.'
const OVER_DELIVERY_MESSAGE = 'Delivery would exceed the remaining contract bushels; confirm over-delivery to record it.'
const CONTRACT_NAMED_BY_A_LOAD = 'A load ticket names this contract, so it can be corrected but not deleted.'
/** The live repository's privateRow: the crop and the entity must be this farm's. */
function knownScope(workspace: GrainWorkspace, value: { commodity_id: string; operating_entity_id: string | null }): boolean {
  return workspace.fields.commodities.some((commodity) => commodity.id === value.commodity_id)
    && (value.operating_entity_id === null || workspace.fields.entities.some((entity) => entity.id === value.operating_entity_id))
}
/** record_grain_contract_delivery's guard, used by the manual delivery and by a load's delivery effect. */
function overDelivers(workspace: GrainWorkspace, contract: GrainContract, bushels: number): boolean {
  const delivered = workspace.grain_contract_deliveries.filter((item) => item.grain_contract_id === contract.id).reduce((sum, item) => sum + item.bushels, 0)
  return delivered + bushels > contract.bushels
}
/** Whether a retried contract insert is the same contract, ignoring the timestamps the server sets. */
function sameContractContent(a: GrainContract, b: GrainContract): boolean {
  const { created_at: _ac, updated_at: _au, ...left } = contractDefaults(a)
  const { created_at: _bc, updated_at: _bu, ...right } = contractDefaults(b)
  return JSON.stringify(Object.entries(left).sort()) === JSON.stringify(Object.entries(right).sort())
}

function grainSlice(workspace: GrainWorkspace): GrainData { const { fields: _fields, ...grain } = workspace; return grain }

export class MockGrainRepository implements GrainRepository {
  constructor(private readonly fieldsRepository: FieldsRepository) {}
  async getData() {
    const data = await load(this.fieldsRepository)
    return { ...data, grain_contracts: data.grain_contracts.map(contract => ({ marketing_history: [], ...contract })) }
  }
  async saveProductionEstimate(estimate: ProductionEstimate) {
    if (!Number.isFinite(estimate.aph_yield) || estimate.aph_yield <= 0 || (estimate.actual_bushels !== null && (!Number.isFinite(estimate.actual_bushels) || estimate.actual_bushels < 0)) || (estimate.drives_math === 'actual' && estimate.actual_bushels === null)) throw new Error('APH must be above zero and actual bushels must be available before using actual production.')
    // Refusal audit (LD-010): the live repository refuses an enterprise scope outright (reconcile),
    // the column refuses a crop year outside 1900-2200, and the scope must name this farm's crop and entity.
    if (estimate.enterprise_label !== null) throw new Error('Farm Rx cannot verify acreage for this enterprise yet. Choose the whole farm or an operating entity.')
    if (!Number.isInteger(estimate.crop_year) || estimate.crop_year < 1900 || estimate.crop_year > 2200) throw new Error(INVALID_GRAIN_DATA)
    const workspace = await load(this.fieldsRepository)
    if (!knownScope(workspace, estimate)) throw new Error(INVALID_GRAIN_DATA)
    // production_estimates_scope_unique: one estimate per scope, nulls equal.
    if (workspace.production_estimates.some((row) => row.id !== estimate.id && sameScope(row, estimate))) throw new Error('This crop already has a production estimate. Reload to see it.')
    // A new estimate is inserted, as the live upsert does. This used to map over existing rows only,
    // so "Add a first estimate" saved nothing at all in practice mode.
    const exists = workspace.production_estimates.some((row) => row.id === estimate.id)
    const rows = exists
      ? workspace.production_estimates.map((row) => row.id === estimate.id ? { ...estimate, updated_at: now() } : row)
      : [...workspace.production_estimates, { ...estimate, updated_at: now() }]
    persist({ ...grainSlice(workspace), production_estimates: rows })
  }
  async reconcileHarvestActual(estimate: ProductionEstimate, harvestActual: number) { if (!Number.isFinite(harvestActual) || harvestActual < 0) throw new Error('Farm Rx could not reconcile this harvest total.'); const workspace = await load(this.fieldsRepository); const current = workspace.production_estimates.find((row) => row.id === estimate.id); if (!current) throw new Error('This production estimate is no longer available. Reload before trying again.'); persist({ ...grainSlice(workspace), production_estimates: workspace.production_estimates.map((row) => row.id === estimate.id ? { ...row, actual_bushels: harvestActual, drives_math: 'actual', updated_at: now() } : row) }); }
  async amendContract(contract: GrainContract, request: Amendment) {
    const workspace = await load(this.fieldsRepository)
    const current = workspace.grain_contracts.find(item => item.id === contract.id && item.farm_id === contract.farm_id)
    if (!current) throw new Error('Reload this farm to find the contract.')
    if (current.updated_at !== contract.updated_at && !current.marketing_history?.some(entry => entry.request.id === request.id))
      throw new Error('This contract changed. Reload it before trying again.')
    const next = amendPreview(current, request, 'Practice owner', now())
    if (next.crop_year !== current.crop_year && (!workspace.production_estimates.some(row => sameScope(row, next))
        || workspace.grain_loads.some(load => load.destination_grain_contract_id === current.id)
        || workspace.firm_offers.some(offer => offer.filled_contract_id === current.id)))
      throw new Error('Check the destination crop and linked tickets or offers before moving this contract.')
    persist({ ...grainSlice(workspace), grain_contracts: workspace.grain_contracts.map(row => row.id === current.id ? next : row) })
  }
  async saveContract(contract: GrainContract) {
    const workspace = await load(this.fieldsRepository)
    const errors = validateGrainContract(contract, new Set(workspace.fields.commodities.map((commodity) => commodity.id)))
    if (errors.length) throw new Error(errors.join(' '))
    // Refusal audit (LD-010): the entity must be this farm's. The enterprise label is checked by the
    // shared validateGrainContract above, which the live repository runs too.
    if (!knownScope(workspace, contract)) throw new Error(INVALID_GRAIN_DATA)
    // GL-3b revoked UPDATE on grain_contracts, so the live path can only insert a contract or accept
    // an identical retry of one. A changed contract under an existing id is refused; corrections go
    // through editContract.
    const existing = workspace.grain_contracts.find((row) => row.id === contract.id)
    if (existing) {
      if (sameContractContent(existing, contract)) return
      throw new Error('FARM_RX_STALE_WRITE')
    }
    persist({ ...grainSlice(workspace), grain_contracts: [...workspace.grain_contracts, { ...contract, marketing_history: [] }] })
  }
  async editContract(contractId: string, reason: string, changes: GrainContractCorrection, expectedUpdatedAt: string, _operationId: string) {
    const problem = validateContractCorrectionReason(reason)
    if (problem) throw new Error(problem)
    // Refusal audit (LD-010): the live repository refuses an empty correction before sending it.
    if (!Object.keys(changes).length) throw new Error('Change something before saving this correction.')
    const workspace = await load(this.fieldsRepository)
    const current = workspace.grain_contracts.find((row) => row.id === contractId)
    if (!current) throw new Error('This contract is no longer available. Reload before trying again.')
    if (current.marketing_history?.length && changes.bushels !== undefined) throw new Error('A contract with pricing history has a fixed quantity.')
    if (current.updated_at !== expectedUpdatedAt) throw new Error('FARM_RX_STALE_WRITE')
    if (!contractIsCorrectable(workspace, contractId)) throw new Error('This contract already has delivered bushels and can no longer be changed.')
    const next = { ...current, ...(changes.buyer !== undefined ? { buyer: changes.buyer.trim() } : {}), ...(changes.bushels !== undefined ? { bushels: changes.bushels } : {}), ...(changes.delivery_start !== undefined ? { delivery_start: changes.delivery_start || null } : {}), ...(changes.delivery_end !== undefined ? { delivery_end: changes.delivery_end || null } : {}), ...(changes.contract_number !== undefined ? { contract_number: changes.contract_number?.trim() || null } : {}), ...(changes.notes !== undefined ? { notes: changes.notes?.trim() || null } : {}), updated_at: now() }
    // edit_grain_contract refuses a correction that names fields but changes none of them: a no-op
    // must not move updated_at and turn every other member's open draft stale.
    if (next.buyer === current.buyer && next.bushels === current.bushels && next.delivery_start === current.delivery_start && next.delivery_end === current.delivery_end && next.contract_number === current.contract_number && next.notes === current.notes) throw new Error('A correction must change something.')
    const errors = validateGrainContract(next, new Set(workspace.fields.commodities.map((commodity) => commodity.id)))
    if (errors.length) throw new Error(errors.join(' '))
    persist({ ...grainSlice(workspace), grain_contracts: workspace.grain_contracts.map((row) => row.id === contractId ? next : row) })
    return next
  }
  async listLoadTrucks() { return [{ id: seedId(1201), name: 'Red semi' }, { id: seedId(1202), name: 'Blue tandem' }] }
  /** LD-4 repair: the mock's workspace is complete by construction, so deriving here IS the
   * authoritative answer -- there is no row cap in front of an in-memory array.
   *
   * LD-4 repair (Codex P2 on 178208c): every RECORDED lot, including the ones the bin has emptied.
   * public.bin_lots keeps those rows on purpose -- it is how a ticket that moves no bushels names
   * the year it really was -- and a mock that dropped them would reject a path production accepts,
   * so no mock-backed test could ever cover it. Filtering to what the bin still holds belongs to
   * the form, which knows whether the load moves anything. */
  async listBinLots(binId: string) {
    const workspace = await load(this.fieldsRepository)
    return [...recordedBinLots(workspace, binId)]
      .sort((a, b) => b.crop_year - a.crop_year || a.commodity_id.localeCompare(b.commodity_id))
  }
  async listHarvestLoads(): Promise<{ loads: GrainLoad[]; complete: boolean }> { const workspace = await load(this.fieldsRepository); return { loads: workspace.grain_loads.filter((row) => row.effect_harvest && row.voided_at === null), complete: true } }
  async assignBinMovementCropYear(transactionId: string, cropYear: number): Promise<BinTransaction> {
    const problem = validateAssignedCropYear(cropYear)
    if (problem) throw new Error(problem)
    const workspace = await load(this.fieldsRepository)
    const existing = workspace.bin_transactions.find((row) => row.id === transactionId)
    if (!existing) throw new Error('That movement is no longer available. Reload before trying again.')
    if (existing.crop_year !== null) {
      if (existing.crop_year === cropYear) return existing
      throw new Error(`This movement already names the ${existing.crop_year} crop and cannot be changed.`)
    }
    // The same refusal the server makes: naming a year the bin never held that grain in would
    // create a lot out of nothing.
    const named: BinTransaction = { ...existing, crop_year: cropYear }
    const after = { ...workspace, bin_transactions: workspace.bin_transactions.map((row) => row.id === transactionId ? named : row) }
    if (lotBalance(after, existing.grain_bin_id, existing.commodity_id, cropYear) < 0) {
      throw new Error(`Calling this the ${cropYear} crop would leave that year short.`)
    }
    persist({ ...grainSlice(workspace), bin_transactions: after.bin_transactions })
    return named
  }
  async saveLoad(id: string, draft: GrainLoadDraft) {
    const workspace = await load(this.fieldsRepository)
    // LD-4 repair (Codex P2 on ef8a29e): this method stands in for save_grain_load, so it resolves
    // the draft against the list THAT function uses -- see lotsSaveResolvesAgainst. It passed no
    // list at all before, and both calls below then fell through to binLotsOnHand, which drops the
    // emptied lots. So a ticket-only load naming a lot the bin has already emptied was refused
    // here while the real RPC accepts it, and the path listBinLots had just been repaired for
    // could not be reached through the mock by any test.
    const existing = workspace.grain_loads.find((row) => row.id === id)
    // LD-4 repair (Codex P2 on bedb237): the server's order, step for step, because the previous
    // two repairs each fixed one step and broke another.
    //
    // Shape first. save_grain_load checks it before anything else, and a malformed payload is
    // malformed whether or not the ticket id is already known. Moving the replay ahead of the lot
    // resolution had left an unconditional return that bypassed validation entirely, so a reused id
    // with a cleared net amount came back as a successful save.
    const shape = validateGrainLoadShape(draft)
    if (shape.length) throw new Error(shape[0])
    // Then the lot, with the recovery the server does inside the bin lock: a retry that names no
    // crop year, whose ticket id is already saved, resolves to the lot that load was recorded
    // under. That is what stops a bin the first call emptied from failing the retry.
    const resolvedDraft = existing && draft.origin_kind === 'bin' && !draft.origin_crop_year.trim()
      ? { ...draft, origin_crop_year: String(existing.crop_year), origin_commodity_id: existing.commodity_id }
      : draft
    // LD-4 repair (Codex P2 on ef8a29e): resolved against the list THAT function uses -- see
    // lotsSaveResolvesAgainst. It passed no list at all before, and both calls below then fell
    // through to binLotsOnHand, which drops the emptied lots.
    const lots = resolvedDraft.origin_kind === 'bin' && resolvedDraft.origin_grain_bin_id
      ? lotsSaveResolvesAgainst(recordedBinLots(workspace, resolvedDraft.origin_grain_bin_id), resolvedDraft)
      : undefined
    if (!existing) {
      const problems = validateGrainLoad(resolvedDraft, workspace, lots)
      if (problems.length) throw new Error(problems[0])
      // Refusal audit (LD-010): grain_loads references the destination bin whether or not the load
      // puts anything in it, so a bin that is not this farm's is refused even with bin-in off.
      if (resolvedDraft.destination_kind === 'bin' && !workspace.grain_bins.some((bin) => bin.id === resolvedDraft.destination_grain_bin_id)) throw new Error('That bin does not belong to this farm.')
    }
    // Refusal audit (LD-010): a lot is a crop IN a year. save_grain_load refuses a named year the bin
    // has held two crops in when the load does not say which; loadLotFor would take the first.
    if (resolvedDraft.origin_kind === 'bin' && resolvedDraft.origin_crop_year.trim() && !resolvedDraft.origin_commodity_id) {
      const crops = new Set(recordedBinLots(workspace, resolvedDraft.origin_grain_bin_id).filter((binLot) => String(binLot.crop_year) === resolvedDraft.origin_crop_year.trim()).map((binLot) => binLot.commodity_id))
      if (crops.size > 1) throw new Error('This bin has held more than one crop in that year, so this load has to say which one.')
    }
    const lot = loadLotFor(workspace, resolvedDraft, lots)
    if (!lot) throw new Error('Farm Rx cannot tell which crop year this load is.')
    const stamp = now()
    const available = loadEffectsAvailable(resolvedDraft)
    const confirmed = (key: 'bin_out' | 'bin_in' | 'contract_delivery' | 'harvest') => available.includes(key) && (
      key === 'bin_out' ? resolvedDraft.effect_bin_out
        : key === 'bin_in' ? resolvedDraft.effect_bin_in
        : key === 'contract_delivery' ? resolvedDraft.effect_contract_delivery
        : resolvedDraft.effect_harvest)
    const saved: GrainLoad = {
      id, farm_id: workspace.fields.farm.id, load_date: resolvedDraft.load_date,
      truck_equipment_id: resolvedDraft.truck_equipment_id || null,
      truck_name: resolvedDraft.truck_name.trim() || null,
      origin_kind: resolvedDraft.origin_kind,
      origin_grain_bin_id: resolvedDraft.origin_kind === 'bin' ? resolvedDraft.origin_grain_bin_id : null,
      origin_crop_assignment_id: resolvedDraft.origin_kind === 'field' ? resolvedDraft.origin_crop_assignment_id : null,
      destination_kind: resolvedDraft.destination_kind,
      sale_kind: resolvedDraft.sale_kind || (resolvedDraft.destination_kind === 'contract' ? 'contract' : resolvedDraft.destination_kind === 'bin' ? 'storage' : null),
      destination_buyer: resolvedDraft.destination_kind === 'buyer' ? resolvedDraft.destination_buyer.trim() : null,
      destination_grain_contract_id: resolvedDraft.destination_kind === 'contract' ? resolvedDraft.destination_grain_contract_id : null,
      destination_grain_bin_id: resolvedDraft.destination_kind === 'bin' ? resolvedDraft.destination_grain_bin_id : null,
      commodity_id: lot.commodity_id, crop_year: lot.crop_year,
      gross_lbs: resolvedDraft.gross_lbs.trim() ? typedAmount(resolvedDraft.gross_lbs) : null,
      tare_lbs: resolvedDraft.tare_lbs.trim() ? typedAmount(resolvedDraft.tare_lbs) : null,
      net_bushels: typedAmount(resolvedDraft.net_bushels) ?? Number.NaN,
      moisture_pct: resolvedDraft.moisture_pct.trim() ? Number(resolvedDraft.moisture_pct) : null,
      ticket_number: resolvedDraft.ticket_number.trim() || null,
      photo_path: null,
      notes: resolvedDraft.notes.trim() || null,
      effect_bin_out: confirmed('bin_out'),
      effect_bin_in: confirmed('bin_in'),
      effect_contract_delivery: confirmed('contract_delivery'),
      effect_harvest: confirmed('harvest'),
      voided_at: null, void_reason: null,
      created_at: stamp, updated_at: stamp,
    }
    // A lost-response retry must match all of the original ticket fields.
    if (existing) {
      const same = existing.farm_id === saved.farm_id
        && existing.load_date === saved.load_date
        && existing.origin_kind === saved.origin_kind
        && existing.origin_grain_bin_id === saved.origin_grain_bin_id
        && existing.origin_crop_assignment_id === saved.origin_crop_assignment_id
        && existing.destination_kind === saved.destination_kind
        && existing.destination_buyer === saved.destination_buyer
        && existing.destination_grain_contract_id === saved.destination_grain_contract_id
        && existing.destination_grain_bin_id === saved.destination_grain_bin_id
        && existing.commodity_id === saved.commodity_id
        && existing.crop_year === saved.crop_year
        && existing.net_bushels === saved.net_bushels
        && existing.truck_equipment_id === saved.truck_equipment_id
        && existing.truck_name === saved.truck_name
        && existing.gross_lbs === saved.gross_lbs
        && existing.tare_lbs === saved.tare_lbs
        && existing.moisture_pct === saved.moisture_pct
        && existing.ticket_number === saved.ticket_number
        && existing.photo_path === saved.photo_path
        && existing.notes === saved.notes
        && (existing.sale_kind ?? null) === saved.sale_kind
        && existing.effect_bin_out === saved.effect_bin_out
        && existing.effect_bin_in === saved.effect_bin_in
        && existing.effect_contract_delivery === saved.effect_contract_delivery
        && existing.effect_harvest === saved.effect_harvest
      if (same) return existing
      throw new Error('FARM_RX_LOAD_ID_REUSED')
    }
    if (saved.destination_kind === 'buyer' && !['sale', 'delayed_pricing', 'storage'].includes(saved.sale_kind ?? '')) {
      throw new Error('Choose sold, delivered for later pricing or warehouse storage.')
    }
    // LD-2: every effect the farmer confirmed, applied here the way the server applies it. The
    // harvest effect writes nothing -- it is the flag above, and the figure is derived from it.
    const note = saved.ticket_number ? `Scale ticket ${saved.ticket_number}` : 'Recorded from a load'
    const movements: BinTransaction[] = []
    if (saved.effect_bin_out && saved.origin_grain_bin_id) movements.push(loadMovement(saved, saved.origin_grain_bin_id, 'out', note, 'grain_load'))
    if (saved.effect_bin_in && saved.destination_grain_bin_id) movements.push(loadMovement(saved, saved.destination_grain_bin_id, 'in', note, 'grain_load'))
    // The same refusals a manual movement gets. append_bin_movement makes them under a row lock on
    // the real thing; without them here a load could name an emptied lot with the bin-out effect on
    // and quietly create negative inventory, which production answers with FR001.
    for (const movement of movements) {
      const refusal = binMovementRefusal(workspace, movement)
      if (refusal) throw new Error(refusal)
    }
    // Refusal audit (LD-010): the delivery effect goes through record_grain_contract_delivery, which
    // refuses an over-delivery -- unless the farmer confirmed it, in which case save_grain_load passes
    // allow_overdelivery through exactly as a contract's own delivery does.
    if (saved.effect_contract_delivery && saved.destination_grain_contract_id) {
      const contract = workspace.grain_contracts.find((row) => row.id === saved.destination_grain_contract_id)
      if (!contract) throw new Error('Farm Rx could not record this delivery.')
      if (overDelivers(workspace, contract, saved.net_bushels) && resolvedDraft.allow_overdelivery !== true) throw new Error(OVER_DELIVERY_MESSAGE)
    }
    const deliveries: GrainContractDelivery[] = saved.effect_contract_delivery && saved.destination_grain_contract_id
      ? [{ id: createGrainId(), farm_id: saved.farm_id, grain_contract_id: saved.destination_grain_contract_id, bushels: saved.net_bushels, delivered_on: saved.load_date, note, grain_load_id: saved.id, created_at: stamp }]
      : []
    persist({
      ...grainSlice(workspace),
      grain_loads: [saved, ...workspace.grain_loads],
      bin_transactions: [...movements, ...workspace.bin_transactions],
      grain_contract_deliveries: [...deliveries, ...workspace.grain_contract_deliveries],
    })
    return saved
  }
  async saveSettlement(value: import('./grain').GrainSettlement) {
    const workspace = await load(this.fieldsRepository); const rows = workspace.grain_settlements ?? []
    const existing = rows.find((row) => row.id === value.id)
    const same = (row: import('./grain').GrainSettlement) => row.farm_id === value.farm_id && row.grain_load_id === value.grain_load_id && row.grain_contract_delivery_id === value.grain_contract_delivery_id && row.settled_on === value.settled_on && row.wet_bushels === value.wet_bushels && row.dry_bushels === value.dry_bushels && row.paid_bushels === value.paid_bushels && row.price_dollars_per_bu === value.price_dollars_per_bu && row.checkoff_cents === value.checkoff_cents && row.discounts_cents === value.discounts_cents && row.payment_due_on === value.payment_due_on && row.note === value.note
    if (existing) { if (same(existing)) return existing; throw new Error('FARM_RX_SETTLEMENT_ID_REUSED') }
    if (value.farm_id !== workspace.fields.farm.id || ((value.grain_load_id === null) === (value.grain_contract_delivery_id === null))) throw new Error('Choose one delivered source on this farm.')
    const sourceLoad = value.grain_load_id ? workspace.grain_loads.find((row) => row.farm_id === value.farm_id && row.id === value.grain_load_id && row.voided_at === null && row.destination_kind === 'buyer' && (row.sale_kind === 'sale' || row.sale_kind === 'delayed_pricing')) : null
    const sourceDelivery = value.grain_contract_delivery_id ? workspace.grain_contract_deliveries.find((row) => row.farm_id === value.farm_id && row.id === value.grain_contract_delivery_id) : null
    const used = rows.filter((row) => value.grain_load_id !== null && row.grain_load_id === value.grain_load_id || value.grain_contract_delivery_id !== null && row.grain_contract_delivery_id === value.grain_contract_delivery_id).reduce((sum, row) => sum + row.wet_bushels, 0)
    const limit = sourceLoad?.net_bushels ?? sourceDelivery?.bushels
    const validBushels = [value.wet_bushels, value.dry_bushels, value.paid_bushels].every((amount) => Number.isFinite(amount) && Math.round(amount * 100) / 100 === amount)
    const validDeductions = Number.isSafeInteger(value.checkoff_cents) && Number.isSafeInteger(value.discounts_cents) && value.checkoff_cents >= 0 && value.discounts_cents >= 0
    if ((!sourceLoad && !sourceDelivery) || limit === undefined || !validBushels || value.wet_bushels <= 0 || value.dry_bushels <= 0 || value.paid_bushels < 0 || value.dry_bushels > value.wet_bushels || value.paid_bushels > value.dry_bushels || used + value.wet_bushels > limit + 0.000001 || !validDeductions) throw new Error('Check the settlement amounts and remaining delivered bushels.')
    const gross = settlementGross(value.paid_bushels, value.price_dollars_per_bu)
    const saved = { ...value, shrink_bushels: Math.round((value.wet_bushels - value.dry_bushels) * 100) / 100, gross_cents: gross, net_cents: gross - value.checkoff_cents - value.discounts_cents }
    if (saved.net_cents < 0) throw new Error('Deductions cannot exceed the settlement.')
    persist({ ...grainSlice(workspace), grain_settlements: [saved, ...rows] }); return saved
  }
  async saveSettlementPayment(value: import('./grain').GrainSettlementPayment) {
    const workspace = await load(this.fieldsRepository); const rows = workspace.grain_settlement_payments ?? []; const settlements = workspace.grain_settlements ?? []
    const existing = rows.find((row) => row.id === value.id)
    const same = (row: import('./grain').GrainSettlementPayment) => row.farm_id === value.farm_id && row.grain_settlement_id === value.grain_settlement_id && row.paid_on === value.paid_on && row.amount_cents === value.amount_cents && row.payment_kind === value.payment_kind && row.note === value.note
    if (existing) { if (same(existing)) return existing; throw new Error('FARM_RX_PAYMENT_ID_REUSED') }
    const settlement = settlements.find((row) => row.farm_id === value.farm_id && row.id === value.grain_settlement_id)
    const paid = rows.filter((row) => row.farm_id === value.farm_id && row.grain_settlement_id === value.grain_settlement_id).reduce((sum, row) => sum + row.amount_cents, 0)
    if (value.farm_id !== workspace.fields.farm.id || !settlement || !Number.isSafeInteger(value.amount_cents) || value.amount_cents <= 0 || (value.payment_kind !== 'advance' && value.payment_kind !== 'payment') || paid + value.amount_cents > settlement.net_cents) throw new Error('Payment exceeds the settlement balance or has invalid details.')
    const saved = { ...value }; persist({ ...grainSlice(workspace), grain_settlement_payments: [saved, ...rows] }); return saved
  }
  async voidLoad(loadId: string, reason: string): Promise<LoadVoidResult> {
    const problem = validateLoadVoidReason(reason)
    if (problem) throw new Error(problem)
    const workspace = await load(this.fieldsRepository)
    const existing = workspace.grain_loads.find((row) => row.id === loadId)
    if (!existing) throw new Error('That load is no longer available. Reload before trying again.')
    if (existing.voided_at !== null) {
      if (existing.void_reason === reason.trim()) return { status: 'voided', load: existing, blockedBy: [], reason: null }
      throw new Error('FARM_RX_LOAD_ALREADY_VOIDED')
    }

    // LD-2: the rows this load created, found by link rather than guesswork.
    const created = workspace.bin_transactions
      .filter((row) => row.grain_load_id === loadId && row.source_kind === 'grain_load')
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))

    // Refusal audit (LD-010): each reversal goes through the SAME refusals a movement gets, in order,
    // each one seeing the reversals before it -- which is what void_grain_load does by calling
    // append_bin_movement in a loop. This used to check only that a bin-in's lot still held the
    // bushels, so a void could overfill a bin, put a crop into a bin holding another, draw a
    // commodity below zero, or undercut a newer baseline -- and it voided whenever no later
    // movement happened to be found, leaving a negative lot. The reversal is dated today, as the
    // server dates it (current_date), not on the load's own date.
    const reversalNote = `Reversing a voided load: ${reason.trim()}`
    const today = new Date().toISOString().slice(0, 10)
    let working = workspace
    const compensating: BinTransaction[] = []
    for (const movement of created) {
      const reversal: BinTransaction = {
        ...loadMovement(existing, movement.grain_bin_id, movement.direction === 'in' ? 'out' : 'in', reversalNote, 'grain_load_void'),
        bushels: movement.bushels, commodity_id: movement.commodity_id, crop_year: movement.crop_year, occurred_on: today,
      }
      const refusal = binMovementRefusal(working, reversal)
      if (refusal) {
        // Blocked: nothing changes, and the later movements standing in the way are named with the
        // server's own query -- same bin, crop and year, after this load's movement.
        const blockedBy: LoadVoidBlocker[] = workspace.bin_transactions
          .filter((later) => later.grain_load_id !== loadId && created.some((mine) => mine.grain_bin_id === later.grain_bin_id
            && mine.commodity_id === later.commodity_id && mine.crop_year === later.crop_year
            && (later.occurred_on > mine.occurred_on || (later.occurred_on === mine.occurred_on && later.created_at > mine.created_at))))
          .sort((a, b) => a.occurred_on.localeCompare(b.occurred_on) || a.created_at.localeCompare(b.created_at))
          .map((later) => ({ id: later.id, grain_bin_id: later.grain_bin_id, direction: later.direction, bushels: later.bushels, commodity_id: later.commodity_id, crop_year: later.crop_year, occurred_on: later.occurred_on, source_kind: later.source_kind }))
        return { status: 'blocked', load: existing, blockedBy, reason: refusal }
      }
      compensating.push(reversal)
      working = { ...working, bin_transactions: [reversal, ...working.bin_transactions] }
    }

    const voided: GrainLoad = { ...existing, voided_at: now(), void_reason: reason.trim(), updated_at: now() }
    persist({
      ...grainSlice(workspace),
      grain_loads: workspace.grain_loads.map((row) => row.id === loadId ? voided : row),
      bin_transactions: [...compensating, ...workspace.bin_transactions],
      // A delivery is a claim rather than a physical event, so it is removed outright and every
      // reader of delivered bushels stays correct with no second rule to learn.
      grain_contract_deliveries: workspace.grain_contract_deliveries.filter((row) => row.grain_load_id !== loadId),
    })
    return { status: 'voided', load: voided, blockedBy: [], reason: null }
  }
  async deleteContract(contractId: string, reason: string, expectedUpdatedAt: string, _operationId: string) {
    const problem = validateContractCorrectionReason(reason)
    if (problem) throw new Error(problem)
    const workspace = await load(this.fieldsRepository)
    const existing = workspace.grain_contracts.find((row) => row.id === contractId)
    if (!existing) return { reopenedFirmOfferId: null, reopenedFirmOfferStatus: null }
    if (existing.marketing_history?.length) throw new Error('Keep this contract for its pricing history.')
    if (existing.updated_at !== expectedUpdatedAt) throw new Error('FARM_RX_STALE_WRITE')
    if (!contractIsCorrectable(workspace, contractId)) throw new Error('This contract already has delivered bushels and can no longer be deleted.')
    // Refusal audit (LD-010): grain_loads references the contract `on delete restrict`, voided
    // tickets included, so the live delete fails for any contract a load names.
    if (!contractIsDeletable(workspace, contractId)) throw new Error(CONTRACT_NAMED_BY_A_LOAD)
    const reopenedOffer = workspace.firm_offers.find((row) => row.filled_contract_id === contractId)
    const reopened = reopenedOffer?.id ?? null
    persist({ ...grainSlice(workspace), grain_contracts: workspace.grain_contracts.filter((row) => row.id !== contractId), firm_offers: workspace.firm_offers.map((row) => row.filled_contract_id === contractId ? { ...row, status: 'open' as const, filled_contract_id: null, updated_at: now() } : row) })
    return { reopenedFirmOfferId: reopened, reopenedFirmOfferStatus: reopened ? 'open' : null }
  }
  async finalizeContractPriceLeg(contractId: string, leg: 'futures_price' | 'basis', value: number) {
    if (!Number.isFinite(value) || (leg === 'futures_price' && value <= 0)) throw new Error(leg === 'basis' ? 'Enter a valid basis.' : 'Enter a futures price above zero.')
    const workspace = await load(this.fieldsRepository)
    const current = workspace.grain_contracts.find((row) => row.id === contractId)
    if (!current) throw new Error('This contract is no longer available. Reload before trying again.')
    if (current.marketing_history?.length) throw new Error('Use an amendment to price remaining bushels.')
    if (current[leg] !== null) throw new Error('This price leg is already finalized. Add a contract note for a correction.')
    // Refusal audit (LD-010): finalize_contract_price_leg prices one leg only once the other is set.
    // Without this the mock read the missing leg as zero and wrote a cash price nobody agreed to.
    if (leg === 'futures_price' && current.basis === null) throw new Error('Set the basis before finalizing the futures price.')
    if (leg === 'basis' && current.futures_price === null) throw new Error('Set the futures price before finalizing the basis.')
    const next = { ...current, [leg]: value, cash_price: (leg === 'basis' ? current.futures_price! + value : value + current.basis!) + current.premium_cents_per_bu / 100, updated_at: now() }
    persist({ ...grainSlice(workspace), grain_contracts: workspace.grain_contracts.map((row) => row.id === contractId ? next : row) })
  }
  async recordContractDelivery(value: GrainContractDelivery) {
    // Refusal audit (LD-010): the live repository trims the note to null before sending, and the
    // server compares the trimmed note on a retry, so a whitespace difference is the same delivery.
    const delivery = { ...value, note: value.note?.trim() || null }
    if (!Number.isFinite(delivery.bushels) || delivery.bushels <= 0) throw new Error('Delivered bushels must be greater than zero.')
    if (!isCalendarDate(delivery.delivered_on)) throw new Error('Enter the date these bushels were delivered.')
    if (delivery.note !== null && delivery.note.length > 4000) throw new Error('Keep the delivery note under 4,000 characters.')
    const workspace = await load(this.fieldsRepository)
    const contract = workspace.grain_contracts.find((item) => item.id === delivery.grain_contract_id)
    const existing = workspace.grain_contract_deliveries.find((item) => item.id === delivery.id)
    if (existing) { if (existing.grain_contract_id === delivery.grain_contract_id && existing.bushels === delivery.bushels && existing.delivered_on === delivery.delivered_on && existing.note === delivery.note) return; throw new Error('Delivery id was already used with different content.') }
    if (!contract) throw new Error('Farm Rx could not record this delivery.')
    if (overDelivers(workspace, contract, delivery.bushels) && delivery.allow_overdelivery !== true) throw new Error(OVER_DELIVERY_MESSAGE)
    persist({ ...grainSlice(workspace), grain_contract_deliveries: [...workspace.grain_contract_deliveries, delivery] })
  }
  async saveMarketingPlanTarget(target: MarketingPlanTarget) { const workspace = await load(this.fieldsRepository); const scope = scopeOf(target); const unchanged = workspace.marketing_plan_targets.filter((row) => !sameScope(row, scope) || row.id !== target.id); const replacement = [...unchanged, { ...target, updated_at: now() }]; await this.replaceMarketingPlanTargets(scope, replacement.filter((row) => sameScope(row, scope))) }
  async replaceMarketingPlanTargets(scope: PositionScope, targets: MarketingPlanTarget[]) {
    const total = targets.reduce((sum, target) => sum + target.target_pct_of_production, 0)
    // The same tolerance the live repository and replace_marketing_plan_targets use.
    if (!Number.isFinite(total) || total > MARKETING_PLAN_PERCENT_TOLERANCE || targets.some((target) => !sameScope(target, scope) || target.target_pct_of_production <= 0 || target.target_pct_of_production > 100)) throw new Error('Marketing plan totals must be greater than 0% per month and no more than 100% for this crop scope.')
    // Refusal audit (LD-010): every rule the live path applies to a target, stated once in grain.ts,
    // then the list rules replace_marketing_plan_targets enforces: no id twice, no month twice, the
    // scope's labels well formed, and an id that belongs to another scope is not taken over.
    for (const target of targets) validateTarget(target)
    if (new Set(targets.map((target) => target.id)).size !== targets.length || new Set(targets.map((target) => target.target_month)).size !== targets.length) throw new Error('Farm Rx found an invalid marketing plan target.')
    if (scope.enterprise_label !== null && (scope.enterprise_label !== scope.enterprise_label.trim() || !enterpriseLabelFits(scope.enterprise_label))) throw new Error('Farm Rx found an invalid marketing plan target.')
    const workspace = await load(this.fieldsRepository)
    if (!knownScope(workspace, scope)) throw new Error(INVALID_GRAIN_DATA)
    const ids = new Set(targets.map((target) => target.id))
    if (workspace.marketing_plan_targets.some((row) => ids.has(row.id) && !sameScope(row, scope))) throw new Error('Farm Rx found an invalid marketing plan target.')
    persist({ ...grainSlice(workspace), marketing_plan_targets: [...workspace.marketing_plan_targets.filter((row) => !sameScope(row, scope)), ...targets.map((target) => ({ ...target, updated_at: now() }))] })
  }
  async appendMarketingPlanTargets(scope: PositionScope, targets: MarketingPlanTarget[]) {
    const workspace = await load(this.fieldsRepository)
    const existing = workspace.marketing_plan_targets.filter((row) => sameScope(row, scope))
    await this.replaceMarketingPlanTargets(scope, [...existing, ...targets])
  }
  async saveCashBid(bid: CashBid) {
    if ((bid.basis !== null && !Number.isFinite(bid.basis)) || (bid.cash_price !== null && (!Number.isFinite(bid.cash_price) || bid.cash_price < 0)) || (bid.cash_price === null && bid.basis === null) || (bid.delivery_start && bid.delivery_end && bid.delivery_end < bid.delivery_start)) throw new Error('Enter a valid cash price or basis, and delivery window.')
    // Refusal audit (LD-010): an elevator is required (1-200 characters) and the bid needs a real date.
    const elevator = bid.elevator.trim()
    if (!elevator || elevator.length > 200 || !isCalendarDate(bid.bid_date)) throw new Error('Enter the elevator and the date of this bid.')
    const workspace = await load(this.fieldsRepository)
    if (!workspace.fields.commodities.some((commodity) => commodity.id === bid.commodity_id)) throw new Error('Choose a valid commodity.')
    // cash_bids policies admit a client row only while feed_source is null: a USDA feed row can be
    // neither written nor turned into a manual bid from the browser.
    const existing = workspace.cash_bids.find((row) => row.id === bid.id)
    if (bid.feed_source !== null || (existing && existing.feed_source !== null)) throw new Error('USDA feed prices cannot be edited here.')
    const rows = existing ? workspace.cash_bids.map((row) => row.id === bid.id ? { ...bid, updated_at: now() } : row) : [...workspace.cash_bids, bid]
    persist({ ...grainSlice(workspace), cash_bids: rows })
  }
  async saveMarketingAlertRule(value: MarketingAlertRule) {
    // Refusal audit (LD-010): the live repository trims a blank message to null before validating,
    // so a message of spaces is "no message", not a refusal.
    const rule = { ...value, message: value.message?.trim() || null }
    if (validateMarketingAlertRule(rule).length) throw new Error('Enter a complete alert rule with the right price, percent, or date.')
    const workspace = await load(this.fieldsRepository)
    if (!enterpriseLabelFits(rule.enterprise_label) || !knownScope(workspace, rule)) throw new Error(INVALID_GRAIN_DATA)
    const rows = workspace.marketing_alert_rules.some((row) => row.id === rule.id) ? workspace.marketing_alert_rules.map((row) => row.id === rule.id ? { ...rule, updated_at: now() } : row) : [...workspace.marketing_alert_rules, rule]
    persist({ ...grainSlice(workspace), marketing_alert_rules: rows })
  }
  async deleteMarketingAlertRule(id: string) {
    const workspace = await load(this.fieldsRepository)
    // Refusal audit (LD-010): the live delete confirms a row went, and says so when none did.
    if (!workspace.marketing_alert_rules.some((rule) => rule.id === id)) throw new Error(DELETE_PERMISSION_MESSAGE)
    persist({ ...grainSlice(workspace), marketing_alert_rules: workspace.marketing_alert_rules.filter((rule) => rule.id !== id) })
  }
  async saveFirmOffer(value: FirmOffer) {
    // Refusal audit (LD-010): the same trimming the live repository does before validating, so a
    // blank optional field is empty rather than refused.
    const offer = { ...value, buyer: value.buyer.trim(), contract_month: value.contract_month?.trim() || null, delivery_location: value.delivery_location?.trim() || null, notes: value.notes?.trim() || null }
    if (validateFirmOffer(offer).length) throw new Error('Enter a complete firm offer with the right price or basis.')
    const workspace = await load(this.fieldsRepository)
    if (!knownScope(workspace, offer)) throw new Error(INVALID_GRAIN_DATA)
    if (offer.filled_contract_id !== null && !workspace.grain_contracts.some((row) => row.id === offer.filled_contract_id)) throw new Error(INVALID_GRAIN_DATA)
    const rows = workspace.firm_offers.some((row) => row.id === offer.id) ? workspace.firm_offers.map((row) => row.id === offer.id ? { ...offer, updated_at: now() } : row) : [...workspace.firm_offers, offer]
    persist({ ...grainSlice(workspace), firm_offers: rows })
  }
  async fillFirmOffer(offer: FirmOffer, contract: GrainContract) { const workspace = await load(this.fieldsRepository); const current = workspace.firm_offers.find((row) => row.id === offer.id); if (!current) throw new Error('This firm offer is no longer available. Reload before trying again.'); if (current.status === 'filled' && current.filled_contract_id) { const existing = workspace.grain_contracts.find((row) => row.id === current.filled_contract_id); if (existing) return { contract: existing, offer: current }; throw new Error('This firm offer is marked filled but its contract cannot be found. Reload before retrying.'); }
    if (current.status !== 'open' || mockFirmOfferIsExpired(current, new Date(), workspace.fields.farm.time_zone)) throw new Error('This firm offer is no longer open. Reload before trying again.');
    if (validateGrainContract(contract, new Set(workspace.fields.commodities.map((commodity) => commodity.id))).length) throw new Error('Farm Rx could not record this grain contract.');
    // Refusal audit (LD-010): fill_firm_offer inserts the contract, and its on-conflict clause covers
    // firm_offer_id only, so an id another contract already holds is a primary-key refusal.
    if (workspace.grain_contracts.some((row) => row.id === contract.id)) throw new Error('Farm Rx could not record this grain contract.');
    const savedOffer = { ...current, status: 'filled' as const, filled_contract_id: contract.id, updated_at: now() }; persist({ ...grainSlice(workspace), grain_contracts: [...workspace.grain_contracts, contract], firm_offers: workspace.firm_offers.map((row) => row.id === current.id ? savedOffer : row) }); return { contract, offer: savedOffer }
  }
  async deleteFirmOffer(id: string) { const workspace = await load(this.fieldsRepository); const current = workspace.firm_offers.find((offer) => offer.id === id); if (!current) throw new Error(DELETE_PERMISSION_MESSAGE); if (current && (current.status === 'filled' || current.filled_contract_id !== null)) throw new Error(FILLED_OFFER_DELETE_MESSAGE); persist({ ...grainSlice(workspace), firm_offers: workspace.firm_offers.filter((offer) => offer.id !== id) }); }
  async upsertGrainBin(bin: GrainBin) {
    if (validateGrainBin(bin).length) throw new Error('Check the bin name, capacity, and moisture reading.')
    const workspace = await load(this.fieldsRepository)
    // Refusal audit (LD-010): grain_bins is unique on (farm_id, name).
    if (workspace.grain_bins.some((row) => row.id !== bin.id && row.name.trim() === bin.name.trim())) throw new Error('Another bin already has that name.')
    const rows = workspace.grain_bins.some((row) => row.id === bin.id) ? workspace.grain_bins.map((row) => row.id === bin.id ? { ...bin, updated_at: now() } : row) : [...workspace.grain_bins, bin]
    persist({ ...grainSlice(workspace), grain_bins: rows })
  }
  async appendBinTransaction(value: BinTransaction) {
    // Refusal audit (LD-010): the note and source are trimmed to null as the live repository does,
    // and a retry is compared on every column append_bin_movement compares, not six of them.
    const transaction = { ...value, note: value.note?.trim() || null, source_kind: value.source_kind?.trim() || null }
    if (validateBinTransaction(transaction).length) throw new Error('Check the direction, bushels, crop year, and movement date.')
    const workspace = await load(this.fieldsRepository)
    // The live repository refuses a movement at or before the bin's baseline before it calls the
    // server, retry or not, so this comes ahead of the replay.
    const baseline = workspace.bin_inventory.find((row) => row.grain_bin_id === transaction.grain_bin_id)
    if (baseline && transaction.occurred_on <= baseline.measured_at.slice(0, 10)) throw new Error(PRE_BASELINE_BIN_MOVEMENT_MESSAGE)
    const existing = workspace.bin_transactions.find((row) => row.id === transaction.id)
    if (existing) {
      if (existing.grain_bin_id === transaction.grain_bin_id && existing.direction === transaction.direction && existing.bushels === transaction.bushels && existing.commodity_id === transaction.commodity_id && existing.crop_year === transaction.crop_year && existing.grain_load_id === transaction.grain_load_id && existing.occurred_on === transaction.occurred_on && existing.note === transaction.note && existing.source_kind === transaction.source_kind) return
      throw new Error('Movement id was already used with different content.')
    }
    const refusal = binMovementRefusal(workspace, transaction)
    if (refusal) throw new Error(refusal)
    persist({ ...grainSlice(workspace), bin_transactions: [...workspace.bin_transactions, transaction] })
  }
  async saveGrainSaleLimit(value: GrainSaleLimit) {
    const limit = normalizeGrainSaleLimit(value)
    if (validateGrainSaleLimit(limit).length) throw new Error('Enter a sale limit of zero or more bushels.')
    const workspace = await load(this.fieldsRepository)
    if (!knownScope(workspace, limit)) throw new Error(INVALID_GRAIN_DATA)
    // Refusal audit (LD-010): grain_sale_limits_scope_unique, checked against every OTHER row. The
    // single find() this replaced stopped at the row's own id when it came first, so moving a limit
    // onto another limit's scope was accepted.
    if (workspace.grain_sale_limits.some((row) => row.id !== limit.id && sameScope(row, limit))) throw new Error('This position already has a sale limit. Reload to see it.')
    const existing = workspace.grain_sale_limits.find((row) => row.id === limit.id)
    const saved = existing ? { ...limit, created_at: existing.created_at, updated_at: now() } : { ...limit, created_at: now(), updated_at: now() }
    persist({ ...grainSlice(workspace), grain_sale_limits: existing ? workspace.grain_sale_limits.map((row) => row.id === existing.id ? saved : row) : [...workspace.grain_sale_limits, saved] })
    return saved
  }
  async saveElevatorCost(farmId: string, key: string, cost: number | null, expectedUpdatedAt: string | null) {
    const workspace = await load(this.fieldsRepository)
    if (workspace.fields.farm.id !== farmId) throw new Error('SETTINGS_CONTEXT_CHANGED')
    validateElevatorCost(key, cost)
    const current = elevatorCost(workspace, key)
    if ((current?.updated_at ?? null) !== expectedUpdatedAt) throw new Error('FARM_RX_ELEVATOR_COST_CHANGED')
    const updated_at = new Date(Math.max(Date.now(), current ? Date.parse(current.updated_at) + 1 : 0)).toISOString()
    const saved = { farm_id: farmId, elevator_key: key, cost_per_bushel: cost, updated_at }
    persist(withElevatorCost(workspace, saved))
    return saved
  }
  async saveMarketingPlanSettings(scope: PositionScope, settings: MarketingPlanSettingValues, expectedUpdatedAt: string | null): Promise<MarketingPlanSettings> {
    const workspace = await load(this.fieldsRepository)
    const bound = { ...scope, farm_id: workspace.fields.farm.id }
    if (scope.farm_id !== bound.farm_id || !knownScope(workspace, bound) || validateMarketingPlanSettings(settings, bound.crop_year).length) throw new Error(INVALID_GRAIN_DATA)
    const existing = (workspace.marketing_plan_settings ?? []).find(row => sameScope(row, bound))
    if ((existing?.updated_at ?? null) !== expectedUpdatedAt) throw new Error('MARKETING_PLAN_SETTINGS_CHANGED')
    const saved: MarketingPlanSettings = { ...bound, ...settings, id: existing?.id ?? createGrainId(), created_at: existing?.created_at ?? now(), updated_at: now() }
    persist({ ...grainSlice(workspace), marketing_plan_settings: [...(workspace.marketing_plan_settings ?? []).filter(row => !sameScope(row, bound)), saved] })
    return saved
  }
  async saveMarketingPlan(scope: PositionScope, settings: MarketingPlanSettingValues, expectedUpdatedAt: string | null, expectedTargets: MarketingPlanTarget[], newTargets: MarketingPlanTarget[]) {
    const workspace = await load(this.fieldsRepository)
    const bound = { ...scope, farm_id: workspace.fields.farm.id }
    const existingSettings = (workspace.marketing_plan_settings ?? []).find(row => sameScope(row, bound))
    const existingTargets = workspace.marketing_plan_targets.filter(row => sameScope(row, bound))
    if (scope.farm_id !== bound.farm_id || !knownScope(workspace, bound) || validateMarketingPlanSettings(settings, bound.crop_year).length) throw new Error(INVALID_GRAIN_DATA)
    if ((existingSettings?.updated_at ?? null) !== expectedUpdatedAt) throw new Error('MARKETING_PLAN_SETTINGS_CHANGED')
    if (new Set(expectedTargets.map(row => row.id)).size !== expectedTargets.length) throw new Error('MARKETING_PLAN_TARGETS_CHANGED')
    if (existingTargets.length !== expectedTargets.length || expectedTargets.some(item => !sameScope(item, bound) || !existingTargets.some(row => row.id === item.id && row.updated_at === item.updated_at && row.target_month === item.target_month && row.target_pct_of_production === item.target_pct_of_production && row.target_price === item.target_price && row.breakeven_relative_pct === item.breakeven_relative_pct && row.deadline === item.deadline && row.notes === item.notes))) throw new Error('MARKETING_PLAN_TARGETS_CHANGED')
    if (newTargets.some(row => !sameScope(row, bound)) || new Set(newTargets.map(row => row.id)).size !== newTargets.length || newTargets.some(row => existingTargets.some(current => current.id === row.id))) throw new Error(INVALID_GRAIN_DATA)
    const savedTargets = newTargets.map(row => ({ ...row, updated_at: now() }))
    const fullPlan = [...existingTargets, ...savedTargets]
    if (fullPlan.reduce((sum, row) => sum + row.target_pct_of_production, 0) > MARKETING_PLAN_PERCENT_TOLERANCE || new Set(fullPlan.map(row => row.target_month)).size !== fullPlan.length) throw new Error(INVALID_GRAIN_DATA)
    for (const row of savedTargets) validateTarget(row)
    const saved: MarketingPlanSettings = { ...bound, ...settings, id: existingSettings?.id ?? createGrainId(), created_at: existingSettings?.created_at ?? now(), updated_at: now() }
    persist({ ...grainSlice(workspace), marketing_plan_settings: [...(workspace.marketing_plan_settings ?? []).filter(row => !sameScope(row, bound)), saved], marketing_plan_targets: [...workspace.marketing_plan_targets.filter(row => !sameScope(row, bound)), ...fullPlan] })
    return { settings: saved, targets: savedTargets }
  }
  async saveGrainCarrySettings(value: GrainCarrySettings) { const settings = normalizeGrainCarrySettings(value); if (validateGrainCarrySettings(settings).length) throw new Error('Storage costs and rates must be zero or more.'); const workspace = await load(this.fieldsRepository); const saved = { ...settings, updated_at: now() }; persist({ ...grainSlice(workspace), grain_carry_settings: saved }); return saved }
  async saveGrainCarryGrid(value: GrainCarryGrid) {
    const grid = normalizeGrainCarryGrid(value)
    if (validateGrainCarryGrid(grid).length) throw new Error('Each price and basis must be a number or blank.')
    const workspace = await load(this.fieldsRepository)
    // Refusal audit (LD-010): the grid references its production estimate, and is unique per
    // estimate -- checked against every OTHER grid, for the same reason as the sale limit above.
    if (!workspace.production_estimates.some((row) => row.id === grid.production_estimate_id)) throw new Error('This production estimate is no longer available. Reload before trying again.')
    if (workspace.grain_carry_grids.some((row) => row.id !== grid.id && row.production_estimate_id === grid.production_estimate_id)) throw new Error('This crop already has a carry grid. Reload to see it.')
    const existing = workspace.grain_carry_grids.find((row) => row.id === grid.id)
    const saved = { ...grid, updated_at: now() }
    persist({ ...grainSlice(workspace), grain_carry_grids: existing ? workspace.grain_carry_grids.map((row) => row.id === existing.id ? saved : row) : [...workspace.grain_carry_grids, saved] })
    return saved
  }
  async saveGrainAlertSettings(settings: GrainAlertSettings) { const emails = settings.alert_emails.map((email) => email.trim()); if (validateAlertEmails(emails).length) throw new Error('Enter up to three complete email addresses.'); const workspace = await load(this.fieldsRepository); persist({ ...grainSlice(workspace), grain_alert_settings: { ...settings, alert_emails: emails, updated_at: now() } }); }
}
