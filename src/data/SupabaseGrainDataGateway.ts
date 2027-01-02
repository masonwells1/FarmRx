import { supabase } from '../lib/supabaseClient'
import { localCalendarDay } from './marketingAlerts'
import type { GrainDataGateway, GrainRowBundle, ReplaceMarketingPlanInput } from './GrainDataGateway'
import type { BinTransaction, CashBid, FirmOffer, GrainAlertSettings, GrainBin, GrainCarryGrid, GrainCarrySettings, GrainContract, GrainContractCorrection, GrainContractDelivery, GrainLoadDraft, GrainSaleLimit, MarketingAlertRule, ProductionEstimate, GrainSettlement, GrainSettlementPayment } from './grain'
import { normalizeLoadEffects, typedAmount } from './grain'
import { DELETE_PERMISSION_MESSAGE } from './saveDurability'
import { optimisticSave } from './optimisticSave'
import { bindFarmOperationRequest, type FarmOperationContext } from './farmOperationContext'

function rows(data: unknown, error: { message: string } | null): unknown[] { if (error) throw error; if (!Array.isArray(data)) throw new Error('Farm Rx could not load the complete grain workspace.'); return data }

/** GL-2 repair: the bounded cash-bid slices, de-duplicated by id. A row appears in more than one slice
 * whenever it is both recent and the newest of its kind; it must be counted once. The two windowed
 * slices stay inside PostgREST's cap, and the per-commodity slice is at most two rows per commodity. */
export const RECENT_CASH_BID_LIMIT = 750
export const MANUAL_CASH_BID_LIMIT = 250
/** LD-2 repair: the harvest figure SUMS its rows, so a display cap would understate it silently and
 * "Use load total" would overwrite a typed harvest with a partial total. This bound is generous
 * enough for a season's tickets. The read pages (readAllPages) and stops only once it holds every ticket
 * or more than this many, so a farm that exceeds it is told the figure is incomplete rather than shown a
 * wrong number -- a single capped request could not tell those apart. */
export const HARVEST_LOAD_SUM_LIMIT = 5000
/** PostgREST caps every response (Supabase's default is 1,000 rows) and says nothing when it does, so a
 * read whose rows are summed -- contract bushels, deliveries, bin movements, harvest tickets -- would
 * quietly lose rows and show a wrong total. Such reads page by id (keyset): each page asks for the rows
 * after the last id received. Paging by position instead would let a row written or removed between
 * pages shift every later page, counting one row twice and missing another; by id, every row that
 * exists for the whole read arrives exactly once, and a row added or removed mid-read is simply read as
 * of just before or after that change. The exact count is asked for so a server capped below the page
 * size is still read to the end. That count is of the rows the page's own filter matches -- after the
 * cursor, not the whole table -- so a page is the last one exactly when it holds that many; without a
 * count (an older server, a test double) a short page is the end. `stopAfter` ends early once more rows than the caller can use have arrived. Rows come back in id
 * order; a caller that needs another order sorts them. */
export const READ_PAGE_SIZE = 1000
type PageResult = { data: unknown; error: unknown; count?: number | null }
export async function readAllPages<T extends PageResult>(page: (afterId: string | null) => PromiseLike<T>, stopAfter = Number.POSITIVE_INFINITY, cursor: 'id' | 'elevator_key' = 'id'): Promise<T> {
  const all: unknown[] = []
  let afterId: string | null = null
  for (;;) {
    const result = await page(afterId)
    if (result.error || !Array.isArray(result.data)) return result
    all.push(...result.data)
    const lastId = (result.data.at(-1) as Record<string, unknown> | undefined)?.[cursor]
    const remaining = typeof result.count === 'number' ? result.count : null
    const done = typeof lastId !== 'string' || (remaining === null ? result.data.length < READ_PAGE_SIZE : result.data.length >= remaining)
    if (done || all.length > stopAfter) return { ...result, data: all }
    afterId = lastId
  }
}
/** One keyset page: the first READ_PAGE_SIZE rows in id order, after `afterId` when there is one. */
function afterIdPage<Q extends { order: (column: string) => Q; gt: (column: string, value: string) => Q; limit: (count: number) => Q }>(query: Q, afterId: string | null): Q {
  const ordered = query.order('id').limit(READ_PAGE_SIZE)
  return afterId === null ? ordered : ordered.gt('id', afterId)
}
/** Restores a server order for rows a keyset read returned in id order. Keys are ISO dates or ids, so
 * string comparison is the server's comparison. */
function sortRows(data: unknown, keys: Array<[column: string, direction: 'asc' | 'desc']>): unknown {
  if (!Array.isArray(data)) return data
  const value = (row: unknown, column: string) => String((row as Record<string, unknown>)[column] ?? '')
  return [...data].sort((left, right) => {
    for (const [column, direction] of keys) {
      const order = value(left, column).localeCompare(value(right, column))
      if (order !== 0) return direction === 'asc' ? order : -order
    }
    return 0
  })
}
/** LD-4: a bin id no farm has, so the capability probe below asks whether the function exists
 * without reading a single row. */
const NIL_UUID = '00000000-0000-0000-0000-000000000000'
export function mergeCashBids(...slices: unknown[][]): unknown[] {
  const byId = new Map<unknown, unknown>()
  for (const row of slices.flat()) {
    const id = row && typeof row === 'object' ? (row as { id?: unknown }).id : undefined
    if (id === undefined) continue
    if (!byId.has(id)) byId.set(id, row)
  }
  return [...byId.values()]
}
function row(data: unknown, error: { message: string } | null): unknown { if (error) throw error; if (!data || typeof data !== 'object') throw new Error('Farm Rx could not confirm the grain save. Please try again.'); return data }
function productionColumns(value: ProductionEstimate) { const { id, farm_id, crop_year, commodity_id, operating_entity_id, enterprise_label, planted_acres, aph_yield, expected_bushels, actual_bushels, drives_math, notes } = value; return { id, farm_id, crop_year, commodity_id, operating_entity_id, enterprise_label, planted_acres, aph_yield, expected_bushels, actual_bushels, drives_math, notes } }
export function productionActualColumns(actualBushels: number) { return { actual_bushels: actualBushels, drives_math: 'actual' as const } }
function contractColumns(value: GrainContract, includeDetails = true) { const { id, farm_id, crop_year, commodity_id, operating_entity_id, enterprise_label, contract_type, buyer, bushels, futures_price, basis, cash_price, delivery_start, delivery_end, contract_number, premium_cents_per_bu, notes } = value; const base = { id, farm_id, crop_year, commodity_id, operating_entity_id, enterprise_label, contract_type, buyer, bushels, futures_price, basis, cash_price, delivery_start, delivery_end, contract_number, premium_cents_per_bu, notes }; return { ...base, ...(includeDetails ? { sale_date: value.sale_date ?? null, futures_month: value.futures_month ?? null, pricing_deadline: value.pricing_deadline ?? null, delivery_location: value.delivery_location?.trim() || null, fee_cents: value.fee_cents ?? 0, marketing_type: value.marketing_type ?? null, minimum_price: value.minimum_price ?? null, deferred_payment_date: value.deferred_payment_date ?? null, landlord_name: value.landlord_name?.trim() || null, landlord_share_pct: value.landlord_share_pct ?? null } : {}), ...(value.delivery_cost_per_bushel == null ? {} : { delivery_cost_per_bushel: value.delivery_cost_per_bushel }) } }
function bidColumns(value: CashBid) { const { id, farm_id, elevator, commodity_id, bid_date, basis, cash_price, delivery_start, delivery_end, notes } = value; return { id, farm_id, elevator, commodity_id, bid_date, basis, cash_price, delivery_start, delivery_end, notes } }
function alertRuleColumns(value: MarketingAlertRule) { const { id, farm_id, crop_year, commodity_id, operating_entity_id, enterprise_label, rule_type, direction, threshold, remind_on, message, active, last_triggered_at } = value; return { id, farm_id, crop_year, commodity_id, operating_entity_id, enterprise_label, rule_type, direction, threshold, remind_on, message, active, last_triggered_at } }
function offerColumns(value: FirmOffer) { const { id, farm_id, crop_year, commodity_id, operating_entity_id, enterprise_label, buyer, offer_type, bushels, price, basis, contract_month, expires_on, delivery_location, notes, status, filled_contract_id } = value; return { id, farm_id, crop_year, commodity_id, operating_entity_id, enterprise_label, buyer, offer_type, bushels, price, basis, contract_month, expires_on, delivery_location, notes, status, filled_contract_id } }
function binColumns(value: GrainBin) { const { id, farm_id, name, capacity_bu, location_type, location_name, notes, moisture_pct, moisture_checked_on } = value; return { id, farm_id, name, capacity_bu, location_type, location_name, notes, moisture_pct, moisture_checked_on } }
// LD-5: crop_year travels with a manual movement. append_bin_movement has read it since LD-2, but
// this list never carried it, so every hand-entered movement landed in the unknown-year bucket.
function binTransactionColumns(value: BinTransaction) { const { id, farm_id, grain_bin_id, direction, bushels, commodity_id, crop_year, occurred_on, note, source_kind } = value; return { id, farm_id, grain_bin_id, direction, bushels, commodity_id, crop_year, occurred_on, note, source_kind } }
function saleLimitColumns(value: GrainSaleLimit) { const { id, farm_id, crop_year, commodity_id, operating_entity_id, enterprise_label, sale_limit_bushels } = value; return { id, farm_id, crop_year, commodity_id, operating_entity_id, enterprise_label, sale_limit_bushels } }
function carrySettingsColumns(value: GrainCarrySettings) { const { farm_id, mode, monthly_rate_cents_per_bu_month, flat_rate_per_bu, interest_rate_pct, trucking_per_bu } = value; return { farm_id, mode, monthly_rate_cents_per_bu_month, flat_rate_per_bu, interest_rate_pct, trucking_per_bu } }
function carryGridColumns(value: GrainCarryGrid) { const { id, farm_id, production_estimate_id, harvest_month, default_basis, rows } = value; return { id, farm_id, production_estimate_id, harvest_month, default_basis, rows: rows.map(({ market_price, basis }) => ({ market_price, basis })) } }
/** A table that a not-yet-applied migration would add reports 42P01 (PostgreSQL) or PGRST205 (PostgREST). */
export const tableMissing = (error: { code?: string } | null | undefined) => error?.code === '42P01' || error?.code === 'PGRST205'
/** A function a not-yet-applied migration would add reports 42883 (PostgreSQL) or PGRST202 (PostgREST). */
export const functionMissing = (error: { code?: string } | null | undefined) => error?.code === '42883' || error?.code === 'PGRST202'
/** A column a not-yet-applied migration would add reports 42703 (PostgreSQL) or PGRST204 (PostgREST).
 * GL-1's feed columns and GL-2's function are approved and applied separately from the deploy that
 * references them, so a read that names one must tolerate its absence rather than fail the workspace. */
export const columnMissing = (error: { code?: string } | null | undefined) => error?.code === '42703' || error?.code === 'PGRST204'
type QueryResult = { data: unknown; error: { code?: string; message: string } | null }
/** The slice-3 settings tables ship in one migration; any one of them missing means the release is not applied yet and the screens keep their session-only behavior. */
export function settingsSlicesFromResults(saleLimits: QueryResult, carrySettings: QueryResult, carryGrids: QueryResult) {
  const persisted = !(tableMissing(saleLimits.error) || tableMissing(carrySettings.error) || tableMissing(carryGrids.error))
  if (!persisted) return { persisted, grain_sale_limits: [] as unknown[], grain_carry_settings: null as unknown, grain_carry_grids: [] as unknown[] }
  if (carrySettings.error) throw carrySettings.error
  return { persisted, grain_sale_limits: rows(saleLimits.data, saleLimits.error), grain_carry_settings: carrySettings.data, grain_carry_grids: rows(carryGrids.data, carryGrids.error) }
}
/** LD-1: what the browser sends. A blank field is omitted rather than sent as an empty string, so the
 * server's own "absent means derive it" rules stay in force -- notably the commodity and crop year,
 * which the origin decides. Numbers are sent as numbers only when the farmer actually typed one. */
export function grainLoadPayload(id: string, draft: GrainLoadDraft): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    id,
    load_date: draft.load_date,
    origin_kind: draft.origin_kind,
    destination_kind: draft.destination_kind,
    // Read by the same rule as the screen, so a draft holding "1,200" is never sent as null.
    net_bushels: typedAmount(draft.net_bushels),
  }
  if (draft.origin_kind === 'bin') {
    payload.origin_grain_bin_id = draft.origin_grain_bin_id
    // LD-4: the lot the farmer named, sent only when they named one. An absent crop year is the
    // server's cue to default, which it does only for a bin holding a single lot -- so sending a
    // guess here instead would be the one thing the amendment forbids. A field origin sends
    // nothing: its crop assignment already names the lot, and the server refuses any disagreement.
    if (draft.origin_crop_year.trim()) {
      payload.crop_year = Number(draft.origin_crop_year)
      // Both halves of the lot, because a crop year alone does not identify one: a bin can have a
      // record of 2025 soybeans and 2025 corn, and the server refuses rather than picking.
      if (draft.origin_commodity_id) payload.commodity_id = draft.origin_commodity_id
    }
  } else {
    payload.origin_crop_assignment_id = draft.origin_crop_assignment_id
  }
  if (draft.sale_kind) payload.sale_kind = draft.sale_kind
  if (draft.destination_kind === 'buyer') payload.destination_buyer = draft.destination_buyer.trim()
  if (draft.destination_kind === 'contract') payload.destination_grain_contract_id = draft.destination_grain_contract_id
  if (draft.destination_kind === 'bin') payload.destination_grain_bin_id = draft.destination_grain_bin_id
  // LD-2: each effect the farmer confirmed, narrowed to the ones this load's shape can reach. This
  // is the one place the narrowing happens, so a preference the farmer expressed for a different
  // shape can never be sent. All four are sent explicitly, false included, so the server never has
  // to guess what an absent effect meant.
  const effective = normalizeLoadEffects(draft)
  payload.effect_bin_out = effective.effect_bin_out
  payload.effect_bin_in = effective.effect_bin_in
  payload.effect_contract_delivery = effective.effect_contract_delivery
  payload.effect_harvest = effective.effect_harvest
  // Sent only for a delivery that will actually happen, and only once the farmer confirmed going
  // past what is left on the contract. The replay check does not compare it, so a retry stays safe.
  if (effective.effect_contract_delivery && draft.allow_overdelivery === true) payload.allow_overdelivery = true
  if (draft.truck_equipment_id) payload.truck_equipment_id = draft.truck_equipment_id
  if (draft.truck_name.trim()) payload.truck_name = draft.truck_name.trim()
  if (draft.gross_lbs.trim()) payload.gross_lbs = typedAmount(draft.gross_lbs)
  if (draft.tare_lbs.trim()) payload.tare_lbs = typedAmount(draft.tare_lbs)
  if (draft.moisture_pct.trim()) payload.moisture_pct = Number(draft.moisture_pct)
  if (draft.ticket_number.trim()) payload.ticket_number = draft.ticket_number.trim()
  if (draft.notes.trim()) payload.notes = draft.notes.trim()
  return payload
}
function contractDeliveryColumns(value: GrainContractDelivery) { const { id, farm_id, grain_contract_id, bushels, delivered_on, note } = value; return { id, farm_id, grain_contract_id, bushels, delivered_on, note } }
async function confirmDelete(table: 'marketing_alert_rules' | 'firm_offers', farmId: string, id: string, context: FarmOperationContext) { const deleted = await bindFarmOperationRequest(supabase.from(table).delete().eq('farm_id', farmId).eq('id', id).select('id'), context); if (deleted.error) throw deleted.error; if (Array.isArray(deleted.data) && deleted.data.some((row) => row.id === id)) return; throw new Error(DELETE_PERMISSION_MESSAGE) }

export async function readBidVersion(context: FarmOperationContext) {
  const query = supabase.from('cash_bids').select('id,updated_at', { count: 'exact' }).eq('farm_id', context.farmId)
    .order('updated_at', { ascending: false }).order('id', { ascending: false }).limit(1)
    .abortSignal(AbortSignal.timeout(15_000))
  const { data, error, count } = await bindFarmOperationRequest(query, context)
  if (error) throw error
  return { latest: data?.[0] ?? null, count }
}

export class SupabaseGrainDataGateway implements GrainDataGateway {
  async loadWorkspace(farmId: string): Promise<GrainRowBundle> {
    const [permission, production_estimates, grain_contracts, grain_contract_deliveries, marketing_plan_targets, insurance_units, grain_bins, bin_inventory, bin_transactions, cash_bids, manual_cash_bids, per_commodity_cash_bids, usda_report_dates, usda_market_reports, marketing_alert_rules, firm_offers, grain_alert_settings, grainEmailOwner, grain_sale_limits, grain_carry_settings, grain_carry_grids, contract_audit_probe, load_effects_probe, bin_lots_probe, grain_loads, grain_settlements, grain_settlement_payments, contract_details_probe, contract_delivery_cost_probe, grain_contract_attachments, marketing_plan_settings, elevatorCosts] = await Promise.all([
      supabase.rpc('can_read_private_financials', { target_farm_id: farmId }),
      supabase.from('production_estimates').select('*').eq('farm_id', farmId).order('crop_year').order('commodity_id').order('id'),
      readAllPages((afterId) => afterIdPage(supabase.from('grain_contracts').select('*', { count: 'exact' }).eq('farm_id', farmId), afterId)),
      readAllPages((afterId) => afterIdPage(supabase.from('grain_contract_deliveries').select('*', { count: 'exact' }).eq('farm_id', farmId), afterId)).then((result) => ({ ...result, data: sortRows(result.data, [['delivered_on', 'asc'], ['id', 'asc']]) })),
      supabase.from('marketing_plan_targets').select('*').eq('farm_id', farmId).order('crop_year').order('commodity_id').order('target_month').order('id'),
      supabase.from('insurance_units').select('*').eq('farm_id', farmId).order('crop_year').order('commodity_id').order('unit_name').order('id'),
      supabase.from('grain_bins').select('*').eq('farm_id', farmId).order('name').order('id'),
      supabase.from('bin_inventory').select('*').eq('farm_id', farmId).order('crop_year').order('commodity_id').order('id'),
      readAllPages((afterId) => afterIdPage(supabase.from('bin_transactions').select('*', { count: 'exact' }).eq('farm_id', farmId), afterId)),
      // GL-2 repair (Codex P1 on 64cf24c): newest first, and bounded. GL-1 turned cash_bids from a
      // handful of typed rows into a table the USDA feed writes to every market day, so it will cross
      // PostgREST's row cap. Ascending and unbounded, the browser would then receive the OLDEST rows,
      // find no fresh eligible bid, and record the rule condition false while the server still sees a
      // current one -- which the next sweep reads as a new transition and notifies on, again and again.
      // The second slice keeps the farm's own bids reachable however much feed history sits in front of
      // them, so valuation never loses a manual bid to feed volume. The repository re-sorts ascending.
      // It names feed_source, which GL-1's migration adds and which is applied separately from this
      // deploy, so its absence is tolerated: before GL-1 there are no feed rows at all and the recent
      // window above already holds every bid the farm has.
      supabase.from('cash_bids').select('*').eq('farm_id', farmId).order('bid_date', { ascending: false }).order('id', { ascending: false }).limit(RECENT_CASH_BID_LIMIT),
      // A row written before GL-1 added feed_source carries its provenance in the note, and isMarsBid
      // honours both. Excluding only by column would let legacy feed rows fill this slice and crowd out
      // the farm's real manual bids, which is what the slice exists to protect.
      // The null branch is not optional. A manual bid normally stores no note at all, and in SQL
      // `not (null like '...')` is null, not true -- so a bare not.like would have dropped every
      // ordinary manual bid from the slice built to keep them, which is worse than the legacy rows it
      // was added to exclude. Null notes are admitted explicitly.
      supabase.from('cash_bids').select('*').eq('farm_id', farmId).is('feed_source', null).or('notes.is.null,notes.not.like."[USDA MARS %"').order('bid_date', { ascending: false }).order('id', { ascending: false }).limit(MANUAL_CASH_BID_LIMIT),
      // A cap keeps the newest rows; it cannot promise the newest row FOR EACH COMMODITY, which is what
      // latestBasis, the counterparty suggestions and the Today grain line actually read. Those rows are
      // few and knowable, so they are fetched exactly. Tolerated as absent before the GL-2 migration is
      // applied, exactly as the other not-yet-applied reads are.
      supabase.rpc('latest_cash_bids_per_commodity', { p_farm_id: farmId }),
      supabase.from('usda_report_dates').select('*').order('report_date').order('id'),
      supabase.from('usda_market_reports').select('*').order('report_id'),
      supabase.from('marketing_alert_rules').select('*').eq('farm_id', farmId).order('crop_year').order('commodity_id').order('created_at').order('id'),
      readAllPages((afterId) => afterIdPage(supabase.from('firm_offers').select('*', { count: 'exact' }).eq('farm_id', farmId), afterId)),
      supabase.from('grain_alert_settings').select('farm_id,alert_emails,updated_at,recipient_owner_id,recipient_access_epoch').eq('farm_id', farmId).maybeSingle(),
      // Match the single owner selected by the scheduled alert sweep.
      supabase.from('farm_memberships').select('user_id').eq('farm_id', farmId).eq('role', 'owner').eq('status', 'active').order('user_id').limit(1).maybeSingle(),
      supabase.from('grain_sale_limits').select('*').eq('farm_id', farmId).order('crop_year').order('commodity_id').order('id'),
      supabase.from('grain_carry_settings').select('*').eq('farm_id', farmId).maybeSingle(),
      supabase.from('grain_carry_grids').select('*').eq('farm_id', farmId).order('production_estimate_id'),
      // GL-3b capability probe. The audit table and the two contract-repair RPCs are one release, so
      // the table's absence is the one truthful signal that the Correct and Delete controls would fail.
      // One indexed read of at most one row; its contents are not used.
      supabase.from('grain_contract_audit').select('id').eq('farm_id', farmId).limit(1),
      // LD-2 probe: naming a column the migration adds is the only way to tell an LD-1 database
      // from an LD-2 one. `select('*')` on the same table succeeds either way and tells us nothing.
      supabase.from('grain_loads').select('id,effect_harvest').eq('farm_id', farmId).limit(1),
      // LD-4: whether public.bin_lots is installed, which is whether save_grain_load will accept a
      // crop year that is not the bin's baseline. Asked as a function call because that is the only
      // honest question: the columns it reads have existed since LD-2. The nil bin id returns no
      // rows on any farm, so this costs one round trip and reads nothing.
      supabase.rpc('bin_lots', { p_farm_id: farmId, p_grain_bin_id: NIL_UUID }),
      // LD-1 capability comes from the table itself; settlement summaries also need every buyer and contract load,
      // so this read pages the full history instead of quietly dropping rows at PostgREST's response cap.
      readAllPages((afterId) => afterIdPage(supabase.from('grain_loads').select('*', { count: 'exact' }).eq('farm_id', farmId), afterId)).then((result) => ({ ...result, data: sortRows(result.data, [['load_date', 'desc'], ['created_at', 'desc'], ['id', 'desc']]) })),
      readAllPages((afterId) => afterIdPage(supabase.from('grain_settlements').select('*', { count: 'exact' }).eq('farm_id', farmId), afterId)),
      readAllPages((afterId) => afterIdPage(supabase.from('grain_settlement_payments').select('*', { count: 'exact' }).eq('farm_id', farmId), afterId)),
      supabase.from('grain_contracts').select('sale_date,futures_month,pricing_deadline,delivery_location,fee_cents,marketing_type,minimum_price,deferred_payment_date,landlord_name,landlord_share_pct').eq('farm_id', farmId).limit(1),
      supabase.from('grain_contracts').select('delivery_cost_per_bushel').eq('farm_id', farmId).limit(1),
      supabase.from('grain_contract_attachments').select('*').eq('farm_id', farmId),
      supabase.from('marketing_plan_settings').select('*').eq('farm_id', farmId).order('crop_year').order('commodity_id').order('id'),
      readAllPages(afterKey => {
        const page = supabase.from('grain_elevator_costs').select('*', { count: 'exact' }).eq('farm_id', farmId).order('elevator_key').limit(READ_PAGE_SIZE)
        return afterKey === null ? page : page.gt('elevator_key', afterKey)
      }, Infinity, 'elevator_key'),
    ])
    if (permission.error) throw permission.error
    if (permission.data !== true) throw new Error('GRAIN_PRIVATE_ACCESS_DENIED')
    const hasEmailReceipts = !columnMissing(grain_alert_settings.error)
    const emailSettings = hasEmailReceipts ? grain_alert_settings
      : await supabase.from('grain_alert_settings').select('*').eq('farm_id', farmId).maybeSingle()
    if (emailSettings.error) throw emailSettings.error
    const deliveriesUnavailable = grain_contract_deliveries.error?.code === '42P01' || grain_contract_deliveries.error?.code === 'PGRST205'
    if (grain_contract_deliveries.error && !deliveriesUnavailable) throw grain_contract_deliveries.error
    // 0033 introduces this table and both dependent RPCs as one release. Its
    // absence is the one truthful compatibility signal for all three controls.
    const post0033 = !deliveriesUnavailable
    // GL-1 introduces the report mapping; before that migration is applied live the Grain page simply has no reports to name.
    const marketReportsUnavailable = usda_market_reports.error?.code === '42P01' || usda_market_reports.error?.code === 'PGRST205'
    // LD-1 is applied separately from the deploy that reads it, like every migration before it.
    const loadsUnavailable = tableMissing(grain_loads.error)
    const settlementsUnavailable = tableMissing(grain_settlements.error) || tableMissing(grain_settlement_payments.error)
    if (!settlementsUnavailable && (grain_settlements.error || grain_settlement_payments.error)) throw grain_settlements.error || grain_settlement_payments.error
    const contractAttachmentsUnavailable = tableMissing(grain_contract_attachments.error)
    if (grain_contract_attachments.error && !contractAttachmentsUnavailable) throw grain_contract_attachments.error
    const costsUnavailable = tableMissing(elevatorCosts.error)
    const marketingPlanSettingsUnavailable = tableMissing(marketing_plan_settings.error)
    if (marketing_plan_settings.error && !marketingPlanSettingsUnavailable) throw marketing_plan_settings.error
    if (contract_details_probe.error && !columnMissing(contract_details_probe.error)) throw contract_details_probe.error
    if (contract_delivery_cost_probe.error && !columnMissing(contract_delivery_cost_probe.error)) throw contract_delivery_cost_probe.error
    const settingsSlices = settingsSlicesFromResults(grain_sale_limits, grain_carry_settings, grain_carry_grids)
    return { grain_elevator_costs: costsUnavailable ? undefined : rows(elevatorCosts.data, elevatorCosts.error),
      production_estimates: rows(production_estimates.data, production_estimates.error), grain_contracts: rows(grain_contracts.data, grain_contracts.error), grain_contract_deliveries: deliveriesUnavailable ? [] : rows(grain_contract_deliveries.data, grain_contract_deliveries.error), grain_settlements: settlementsUnavailable ? [] : rows(grain_settlements.data, grain_settlements.error), grain_settlement_payments: settlementsUnavailable ? [] : rows(grain_settlement_payments.data, grain_settlement_payments.error), grain_contract_attachments: contractAttachmentsUnavailable ? [] : rows(grain_contract_attachments.data, grain_contract_attachments.error), marketing_plan_targets: rows(marketing_plan_targets.data, marketing_plan_targets.error), marketing_plan_settings: marketingPlanSettingsUnavailable ? undefined : rows(marketing_plan_settings.data, marketing_plan_settings.error), insurance_units: rows(insurance_units.data, insurance_units.error), grain_bins: rows(grain_bins.data, grain_bins.error), bin_inventory: rows(bin_inventory.data, bin_inventory.error), bin_transactions: rows(bin_transactions.data, bin_transactions.error), cash_bids: mergeCashBids(rows(cash_bids.data, cash_bids.error), columnMissing(manual_cash_bids.error) ? [] : rows(manual_cash_bids.data, manual_cash_bids.error), functionMissing(per_commodity_cash_bids.error) ? [] : rows(per_commodity_cash_bids.data, per_commodity_cash_bids.error)), usda_report_dates: rows(usda_report_dates.data, usda_report_dates.error), usda_market_reports: marketReportsUnavailable ? [] : rows(usda_market_reports.data, usda_market_reports.error), marketing_alert_rules: rows(marketing_alert_rules.data, marketing_alert_rules.error), firm_offers: rows(firm_offers.data, firm_offers.error), grain_alert_settings: emailSettings.data, grain_sale_limits: settingsSlices.grain_sale_limits, grain_carry_settings: settingsSlices.grain_carry_settings, grain_carry_grids: settingsSlices.grain_carry_grids, grain_loads: loadsUnavailable ? [] : rows(grain_loads.data, grain_loads.error), capabilities: { elevator_costs: !costsUnavailable, contract_delivery_cost: !columnMissing(contract_delivery_cost_probe.error), grain_email: hasEmailReceipts, grain_email_owner_id: grainEmailOwner.data?.user_id ?? null, bin_movements: post0033, contract_price_finalization: post0033, contract_deliveries: post0033, persisted_settings: settingsSlices.persisted, marketing_plan_settings: !marketingPlanSettingsUnavailable, gl2_alert_eligibility: !functionMissing(per_commodity_cash_bids.error), contract_edit_delete: !tableMissing(contract_audit_probe.error), grain_settlements: !settlementsUnavailable, contract_details: !columnMissing(contract_details_probe.error), contract_documents: !contractAttachmentsUnavailable && !columnMissing(contract_details_probe.error), grain_loads: !loadsUnavailable, grain_load_effects: !(tableMissing(load_effects_probe.error) || columnMissing(load_effects_probe.error)), grain_load_bin_lot: !functionMissing(bin_lots_probe.error) } }
  }
  async upsertProductionEstimate(farmId: string, value: ProductionEstimate, context: FarmOperationContext) { return optimisticSave('production_estimates', farmId, value.id, { ...productionColumns(value), farm_id: farmId }, value.updated_at, context) }
  async updateProductionActual(farmId: string, id: string, actualBushels: number, expectedUpdatedAt: string, context: FarmOperationContext) { return optimisticSave('production_estimates', farmId, id, productionActualColumns(actualBushels), expectedUpdatedAt, context) }
  async upsertContract(farmId: string, value: GrainContract, context: FarmOperationContext) {
    try { return await optimisticSave('grain_contracts', farmId, value.id, { ...contractColumns(value), farm_id: farmId }, value.updated_at, context) }
    catch (error) {
      const hasDetails = value.sale_date != null || value.futures_month != null || value.pricing_deadline != null || value.delivery_location != null || (value.fee_cents ?? 0) !== 0 || value.marketing_type != null || value.minimum_price != null || value.deferred_payment_date != null || value.landlord_name != null || value.landlord_share_pct != null
      const candidate = error as { code?: string }
      if (columnMissing(candidate) && value.delivery_cost_per_bushel != null) throw new Error('Update the farm database before saving hauling on a sale.')
      if (!columnMissing(candidate) || hasDetails) throw error
      return optimisticSave('grain_contracts', farmId, value.id, { ...contractColumns(value, false), farm_id: farmId }, value.updated_at, context)
    }
  }
  // Supabase Storage uses the shared fetch in src/lib/supabaseClient.ts. It sets the
  // farm access epochs and expected user on /storage/v1/ for upload, signing and removal.
  // These are checked on actual browser requests in the purchase contract journey.
  async uploadContractAttachment(farmId: string, contractId: string, file: File, context: FarmOperationContext) {
    const allowed = new Set(['application/pdf', 'image/jpeg', 'image/png'])
    if (!allowed.has(file.type) || file.size < 1 || file.size > 15 * 1024 * 1024) throw new Error('Choose a PDF, JPEG, or PNG file no larger than 15 MB.')
    if (!file.name.trim()) throw new Error('Choose a file with a name.')
    const extension = file.type === 'application/pdf' ? 'pdf' : file.type === 'image/jpeg' ? 'jpg' : 'png'
    const bucket = supabase.storage.from('farm-rx-grain-contracts')
    const input = { file_name: file.name.slice(0, 255), content_type: file.type, size_bytes: file.size }
    const current = await bindFarmOperationRequest(supabase.from('grain_contract_attachments').select('*').eq('farm_id', farmId).eq('grain_contract_id', contractId).maybeSingle(), context)
    if (current.error) throw current.error
    let reservation = current.data as Record<string, unknown> | null
    if (reservation?.upload_state === 'ready') throw new Error('This contract already has a document. Remove it before adding another.')
    if (reservation?.upload_state === 'removing') throw new Error('Document removal is still in progress. Finish removing it before adding another.')
    if (reservation && (reservation.upload_state !== 'uploading' || reservation.file_name !== input.file_name || reservation.content_type !== input.content_type || reservation.size_bytes !== input.size_bytes)) {
      throw new Error('An upload is unfinished. Choose that same file to retry it, or cancel the unfinished upload first.')
    }
    if (!reservation) {
      const attachmentId = crypto.randomUUID()
      const path = `${farmId}/${contractId}/${attachmentId}.${extension}`
      const reserved = await bindFarmOperationRequest(supabase.from('grain_contract_attachments').insert({ id: attachmentId, farm_id: farmId, grain_contract_id: contractId, object_path: path, ...input, upload_state: 'uploading' }).select('*').single(), context)
      if (reserved.error) {
        // Another client may have reserved the one document while this request was in flight.
        if (reserved.error.code !== '23505') throw reserved.error
        const raced = await bindFarmOperationRequest(supabase.from('grain_contract_attachments').select('*').eq('farm_id', farmId).eq('grain_contract_id', contractId).maybeSingle(), context)
        if (raced.error) throw raced.error
        reservation = raced.data as Record<string, unknown> | null
        if (!reservation || reservation.upload_state !== 'uploading' || reservation.file_name !== input.file_name || reservation.content_type !== input.content_type || reservation.size_bytes !== input.size_bytes) throw new Error('A document upload is already in progress for this contract. Reload to see its status.')
      } else reservation = reserved.data as Record<string, unknown>
    } else {
      // The prior response may have been lost after Storage committed. Remove this exact reserved
      // object first so a retry starts cleanly and cannot silently keep different bytes.
      const cleared = await bucket.remove([String(reservation.object_path)])
      if (cleared.error) throw cleared.error
    }
    const path = String(reservation.object_path)
    const uploaded = await bucket.upload(path, file, { contentType: file.type, upsert: false })
    if (uploaded.error) throw uploaded.error
    const finalized = await bindFarmOperationRequest(supabase.from('grain_contract_attachments').update({ upload_state: 'ready' }).eq('farm_id', farmId).eq('grain_contract_id', contractId).eq('id', reservation.id).eq('upload_state', 'uploading').select('*').maybeSingle(), context)
    if (finalized.error || !finalized.data) {
      // The state update can commit while its response is lost. Confirm it before reporting failure;
      // never delete the object here because the ready metadata may already point to it.
      const confirmed = await bindFarmOperationRequest(supabase.from('grain_contract_attachments').select('*').eq('farm_id', farmId).eq('grain_contract_id', contractId).eq('id', reservation.id).maybeSingle(), context)
      if (!confirmed.error && confirmed.data?.upload_state === 'ready') return row(confirmed.data, null)
      throw finalized.error ?? confirmed.error ?? new Error('Farm Rx could not confirm the document upload.')
    }
    return row(finalized.data, null)
  }
  async getContractAttachmentUrl(farmId: string, contractId: string, context: FarmOperationContext) {
    const result = await bindFarmOperationRequest(supabase.from('grain_contract_attachments').select('object_path').eq('farm_id', farmId).eq('grain_contract_id', contractId).eq('upload_state', 'ready').maybeSingle(), context)
    if (result.error) throw result.error
    if (!result.data || typeof result.data.object_path !== 'string') throw new Error('There is no document saved for this contract.')
    const signed = await supabase.storage.from('farm-rx-grain-contracts').createSignedUrl(result.data.object_path, 60)
    if (signed.error) throw signed.error
    return signed.data.signedUrl
  }
  async deleteContractAttachment(farmId: string, contractId: string, context: FarmOperationContext) {
    const found = await bindFarmOperationRequest(supabase.from('grain_contract_attachments').select('id,object_path,upload_state').eq('farm_id', farmId).eq('grain_contract_id', contractId).maybeSingle(), context)
    if (found.error) throw found.error
    if (!found.data) return
    if (found.data.upload_state === 'uploading') { await this.cancelContractAttachmentUpload(farmId, contractId, context); return }
    let attachment = found.data as { id: string; object_path: string; upload_state: string }
    if (attachment.upload_state === 'ready') {
      const marked = await bindFarmOperationRequest(supabase.from('grain_contract_attachments').update({ upload_state: 'removing' }).eq('farm_id', farmId).eq('grain_contract_id', contractId).eq('id', attachment.id).eq('upload_state', 'ready').select('id,object_path,upload_state').maybeSingle(), context)
      if (marked.error || !marked.data) {
        const confirmed = await bindFarmOperationRequest(supabase.from('grain_contract_attachments').select('id,object_path,upload_state').eq('farm_id', farmId).eq('grain_contract_id', contractId).eq('id', attachment.id).maybeSingle(), context)
        if (confirmed.error) throw marked.error ?? confirmed.error
        if (!confirmed.data || confirmed.data.upload_state !== 'removing') throw marked.error ?? new Error('Farm Rx could not mark this document for removal.')
        attachment = confirmed.data
      } else attachment = marked.data
    }
    if (attachment.upload_state !== 'removing') throw new Error('This document is not ready to remove. Reload its status and try again.')
    const removed = await supabase.storage.from('farm-rx-grain-contracts').remove([attachment.object_path])
    if (removed.error) throw removed.error
    const deleted = await bindFarmOperationRequest(supabase.from('grain_contract_attachments').delete().eq('farm_id', farmId).eq('grain_contract_id', contractId).eq('id', attachment.id).eq('upload_state', 'removing').select('id'), context)
    if (deleted.error || !Array.isArray(deleted.data) || !deleted.data.length) {
      const confirmed = await bindFarmOperationRequest(supabase.from('grain_contract_attachments').select('id').eq('farm_id', farmId).eq('grain_contract_id', contractId).eq('id', attachment.id).maybeSingle(), context)
      if (confirmed.error || confirmed.data) throw deleted.error ?? confirmed.error ?? new Error('Farm Rx could not confirm the contract document was removed.')
    }
  }
  async cancelContractAttachmentUpload(farmId: string, contractId: string, context: FarmOperationContext) {
    const found = await bindFarmOperationRequest(supabase.from('grain_contract_attachments').select('id,object_path,upload_state').eq('farm_id', farmId).eq('grain_contract_id', contractId).maybeSingle(), context)
    if (found.error) throw found.error
    if (!found.data) return
    if (found.data.upload_state !== 'uploading') throw new Error('Only an unfinished upload can be canceled. Finish removing a saved document from the contract first.')
    const removed = await supabase.storage.from('farm-rx-grain-contracts').remove([found.data.object_path])
    if (removed.error) throw removed.error
    const deleted = await bindFarmOperationRequest(supabase.from('grain_contract_attachments').delete().eq('farm_id', farmId).eq('grain_contract_id', contractId).eq('id', found.data.id).eq('upload_state', 'uploading').select('id'), context)
    if (deleted.error || !Array.isArray(deleted.data) || !deleted.data.length) {
      const confirmed = await bindFarmOperationRequest(supabase.from('grain_contract_attachments').select('id').eq('farm_id', farmId).eq('grain_contract_id', contractId).eq('id', found.data.id).maybeSingle(), context)
      if (confirmed.error || confirmed.data) throw deleted.error ?? confirmed.error ?? new Error('Farm Rx could not confirm the unfinished upload was canceled.')
    }
  }
  async replaceMarketingPlan(input: ReplaceMarketingPlanInput) {
    const { scope, targets, farmId, context } = input
    const { data, error } = await bindFarmOperationRequest(supabase.rpc('replace_marketing_plan_targets', { p_farm_id: farmId, p_crop_year: scope.crop_year, p_commodity_id: scope.commodity_id, p_operating_entity_id: scope.operating_entity_id, p_enterprise_label: scope.enterprise_label, p_targets: targets.map(({ created_at: _created, updated_at: _updated, ...target }) => target) }), context)
    return rows(data, error)
  }
  async saveElevatorCost(farmId: string, key: string, cost: number | null, expectedUpdatedAt: string | null, context: FarmOperationContext) {
    const { data, error, status } = await bindFarmOperationRequest(supabase.rpc('save_grain_elevator_cost', {
      p_farm_id: farmId, p_elevator_key: key, p_cost_per_bushel: cost, p_expected_updated_at: expectedUpdatedAt,
    }), context)
    if (error) throw Object.assign(error, { status })
    return data
  }
  async saveMarketingPlanSettings(input: Parameters<GrainDataGateway['saveMarketingPlanSettings']>[0]) {
    const { scope, settings, farmId, context, expectedUpdatedAt } = input
    const { data, error } = await bindFarmOperationRequest(supabase.rpc('save_marketing_plan_settings', {
      p_farm_id: farmId, p_crop_year: scope.crop_year, p_commodity_id: scope.commodity_id,
      p_operating_entity_id: scope.operating_entity_id, p_enterprise_label: scope.enterprise_label,
      p_harvest_month: settings.harvest_month, p_pre_harvest_limit_pct: settings.pre_harvest_limit_pct,
      p_storage_capacity_bushels: settings.storage_capacity_bushels, p_cash_needed_by: settings.cash_needed_by,
      p_cash_need_amount: settings.cash_need_amount, p_timing_by_month: settings.timing_by_month,
      p_expected_updated_at: expectedUpdatedAt,
    }), context)
    if (error) throw error
    return row(data, null)
  }
  async saveMarketingPlanAndTargets(input: Parameters<GrainDataGateway['saveMarketingPlanAndTargets']>[0]) {
    const { scope, settings, farmId, context, expectedUpdatedAt, expectedTargets, newTargets } = input
    const { data, error, status } = await bindFarmOperationRequest(supabase.rpc('save_marketing_plan_and_targets', {
      p_farm_id: farmId, p_crop_year: scope.crop_year, p_commodity_id: scope.commodity_id,
      p_operating_entity_id: scope.operating_entity_id, p_enterprise_label: scope.enterprise_label,
      p_harvest_month: settings.harvest_month, p_pre_harvest_limit_pct: settings.pre_harvest_limit_pct,
      p_storage_capacity_bushels: settings.storage_capacity_bushels, p_cash_needed_by: settings.cash_needed_by,
      p_cash_need_amount: settings.cash_need_amount, p_timing_by_month: settings.timing_by_month,
      p_expected_settings_updated_at: expectedUpdatedAt, p_expected_targets: expectedTargets.map(({ id, updated_at }) => ({ id, updated_at })),
      p_new_targets: newTargets.map(({ created_at: _created, updated_at: _updated, ...target }) => target),
    }), context)
    if (error) throw Object.assign(error, { status })
    return row(data, null)
  }
  async appendMarketingPlan(input: ReplaceMarketingPlanInput) {
    const { scope, targets, farmId, context } = input
    const { data, error } = await bindFarmOperationRequest(supabase.rpc('append_marketing_plan_targets', { p_farm_id: farmId, p_crop_year: scope.crop_year, p_commodity_id: scope.commodity_id, p_operating_entity_id: scope.operating_entity_id, p_enterprise_label: scope.enterprise_label, p_targets: targets.map(({ created_at: _created, updated_at: _updated, ...target }) => target) }), context)
    return rows(data, error)
  }
  async upsertCashBid(farmId: string, value: CashBid, context: FarmOperationContext) { return optimisticSave('cash_bids', farmId, value.id, { ...bidColumns(value), farm_id: farmId }, value.updated_at, context) }
  async upsertMarketingAlertRule(farmId: string, value: MarketingAlertRule, context: FarmOperationContext) { return optimisticSave('marketing_alert_rules', farmId, value.id, { ...alertRuleColumns(value), farm_id: farmId }, value.updated_at, context) }
  async deleteMarketingAlertRule(farmId: string, id: string, context: FarmOperationContext) { return confirmDelete('marketing_alert_rules', farmId, id, context) }
  async upsertFirmOffer(farmId: string, value: FirmOffer, context: FarmOperationContext) { return optimisticSave('firm_offers', farmId, value.id, { ...offerColumns(value), farm_id: farmId }, value.updated_at, context) }
  async fillFirmOffer(_farmId: string, offerId: string, value: GrainContract, context: FarmOperationContext, localDate = localCalendarDay(new Date()), offered?: Pick<FirmOffer, 'bushels' | 'updated_at'>) { const { data, error } = await bindFarmOperationRequest(supabase.rpc('fill_firm_offer', { p_offer_id: offerId, p_contract: { ...contractColumns(value), ...(offered && { offered_bushels: offered.bushels, expected_offer_updated_at: offered.updated_at }) }, p_local_date: localDate }), context); if (error) throw error; return row(data, null) }
  async deleteFirmOffer(farmId: string, id: string, context: FarmOperationContext) { return confirmDelete('firm_offers', farmId, id, context) }
  async upsertGrainBin(farmId: string, value: GrainBin, context: FarmOperationContext) { return optimisticSave('grain_bins', farmId, value.id, { ...binColumns(value), farm_id: farmId }, value.updated_at, context) }
  async appendBinTransactionRpc(farmId: string, value: BinTransaction, context: FarmOperationContext) { const { data, error } = await bindFarmOperationRequest(supabase.rpc('append_bin_movement', { p_farm_id: farmId, p_transaction: binTransactionColumns(value) }), context); if (error) throw error; return row(data, null) }
  async appendContractDeliveryRpc(farmId: string, value: GrainContractDelivery, allowOverdelivery: boolean, context: FarmOperationContext) { const { data, error } = await bindFarmOperationRequest(supabase.rpc('record_grain_contract_delivery', { p_farm_id: farmId, p_delivery: { ...contractDeliveryColumns(value), allow_overdelivery: allowOverdelivery } }), context); if (error) throw error; return row(data, null) }
  async finalizeContractPriceLegRpc(farmId: string, contractId: string, leg: 'futures_price' | 'basis', value: number, context: FarmOperationContext) { const { data, error } = await bindFarmOperationRequest(supabase.rpc('finalize_contract_price_leg', { p_farm_id: farmId, p_contract_id: contractId, p_leg: leg, p_value: value }), context); if (error) throw error; return row(data, null) }
  // GL-3b: the correction and the delete are server-owned. "This contract has no deliveries" has to be
  // decided under a row lock, the reason is not optional, and the audit row and the change are one
  // transaction -- none of which a direct table write from the browser can promise.
  async editContractRpc(farmId: string, contractId: string, reason: string, changes: GrainContractCorrection, expectedUpdatedAt: string, operationId: string, context: FarmOperationContext) { const { data, error } = await bindFarmOperationRequest(supabase.rpc('edit_grain_contract', { p_farm_id: farmId, p_contract_id: contractId, p_reason: reason, p_changes: changes, p_expected_updated_at: expectedUpdatedAt, p_operation_id: operationId }), context); if (error) throw error; return row(data, null) }
  async deleteContractRpc(farmId: string, contractId: string, reason: string, expectedUpdatedAt: string, operationId: string, context: FarmOperationContext) { const { data, error } = await bindFarmOperationRequest(supabase.rpc('delete_grain_contract', { p_farm_id: farmId, p_contract_id: contractId, p_reason: reason, p_expected_updated_at: expectedUpdatedAt, p_operation_id: operationId }), context); if (error) throw error; return data }
  // LD-1: both load writes are server-owned. The commodity and crop year are derived from the origin
  // under a row lock, the idempotency key is checked there, and the void is one transaction -- none of
  // which a direct table write from the browser can promise. The table grants SELECT and nothing else.
  // LD-1: read only when the Loads form is open. Today serves its front door from loadWorkspace
  // above, and a named rep's Today must make no equipment read at all, so this cannot live there.
  /** LD-4 repair (Codex P1 on ba64007): the lots one bin holds, from the database rather than from
   * the workspace's movement array. loadWorkspace reads bin_transactions unbounded, so PostgREST's
   * row cap can drop the OLDEST movements -- and an older still-active crop year with them. The
   * browser would then see one lot where the server sees two, offer no choice, send no crop year,
   * and the save would be refused with "pick which one this load came from" while the form shows
   * no picker to answer with. That is a load a farmer cannot record at all.
   *
   * This asks public.bin_lots for one bin, which is at most a handful of rows and is the same
   * function save_grain_load itself reads -- so the picker and the save can no longer disagree. */
  async listBinLots(farmId: string, binId: string, context: FarmOperationContext) { const { data, error } = await bindFarmOperationRequest(supabase.rpc('bin_lots', { p_farm_id: farmId, p_grain_bin_id: binId }), context); if (error) throw error; return rows(data, null) }
  async listLoadTrucks(farmId: string, context: FarmOperationContext) { const { data, error } = await bindFarmOperationRequest(supabase.from('equipment').select('id,name').eq('farm_id', farmId).eq('category', 'truck').eq('status', 'active').order('name').order('id'), context); return rows(data, error) }
  /** LD-2: only the tickets that actually contribute -- confirmed for harvest and not voided. A row
   * the migration has not reached reports 42703/PGRST204 on effect_harvest, and an LD-1 database has
   * no effect column at all, so an absent column reads as no contributing loads rather than an error
   * on a screen that has nothing to do with grain. */
  async listHarvestLoads(farmId: string, context: FarmOperationContext) { const { data, error } = await readAllPages((afterId) => bindFarmOperationRequest(afterIdPage(supabase.from('grain_loads').select('*', { count: 'exact' }).eq('farm_id', farmId).eq('effect_harvest', true).is('voided_at', null), afterId), context), HARVEST_LOAD_SUM_LIMIT); if (error && (columnMissing(error) || tableMissing(error))) return []; return rows(sortRows(data, [['load_date', 'desc'], ['id', 'desc']]), error) }
  async amendContractRpc(farmId: string, contractId: string, expected: string, request: import('./grainAmendments').Amendment, context: FarmOperationContext) {
    const { data, error } = await bindFarmOperationRequest(supabase.rpc('amend_grain_contract', {
      p_farm_id: farmId, p_contract_id: contractId, p_expected: expected, p_request: request,
    }), context)
    return row(data, error)
  }
  async assignBinMovementCropYearRpc(farmId: string, transactionId: string, cropYear: number, context: FarmOperationContext) { const { data, error } = await bindFarmOperationRequest(supabase.rpc('assign_bin_movement_crop_year', { p_farm_id: farmId, p_transaction_id: transactionId, p_crop_year: cropYear }), context); if (error) throw error; return row(data, null) }
  async saveGrainLoadRpc(farmId: string, id: string, draft: GrainLoadDraft, context: FarmOperationContext) { const { data, error } = await bindFarmOperationRequest(supabase.rpc('save_grain_load', { p_farm_id: farmId, p_load: grainLoadPayload(id, draft) }), context); if (error) throw error; return row(data, null) }
  async voidGrainLoadRpc(farmId: string, loadId: string, reason: string, context: FarmOperationContext) { const { data, error } = await bindFarmOperationRequest(supabase.rpc('void_grain_load', { p_farm_id: farmId, p_load_id: loadId, p_reason: reason }), context); if (error) throw error; return row(data, null) }
  async saveGrainSettlementRpc(farmId: string, value: GrainSettlement, context: FarmOperationContext) { const { id: _id, farm_id: _farm, gross_cents: _gross, shrink_bushels: _shrink, net_cents: _net, created_at: _created, ...settlement } = value; const { data, error } = await bindFarmOperationRequest(supabase.rpc('save_grain_settlement', { p_farm_id: farmId, p_settlement: { ...settlement, id: value.id } }), context); if (error) throw error; return row(data, null) }
  async saveGrainSettlementPaymentRpc(farmId: string, value: GrainSettlementPayment, context: FarmOperationContext) { const { id: _id, farm_id: _farm, created_at: _created, ...payment } = value; const { data, error } = await bindFarmOperationRequest(supabase.rpc('save_grain_settlement_payment', { p_farm_id: farmId, p_payment: { ...payment, id: value.id } }), context); if (error) throw error; return row(data, null) }
  async upsertGrainAlertSettings(farmId: string, value: GrainAlertSettings, context: FarmOperationContext) {
    // A saved list with the same addresses may still need the current owner's approval.
    // The database independently stamps both fields from the signed-in membership.
    return optimisticSave('grain_alert_settings', farmId, farmId, {
      farm_id: farmId, alert_emails: value.alert_emails,
      recipient_owner_id: context.userId, recipient_access_epoch: context.serverEpoch,
    }, value.updated_at, context, 'farm_id')
  }
  async upsertGrainSaleLimit(farmId: string, value: GrainSaleLimit, context: FarmOperationContext) { return optimisticSave('grain_sale_limits', farmId, value.id, { ...saleLimitColumns(value), farm_id: farmId }, value.updated_at, context) }
  async upsertGrainCarrySettings(farmId: string, value: GrainCarrySettings, context: FarmOperationContext) { return optimisticSave('grain_carry_settings', farmId, farmId, { ...carrySettingsColumns(value), farm_id: farmId }, value.updated_at, context, 'farm_id') }
  async upsertGrainCarryGrid(farmId: string, value: GrainCarryGrid, context: FarmOperationContext) { return optimisticSave('grain_carry_grids', farmId, value.id, { ...carryGridColumns(value), farm_id: farmId }, value.updated_at, context) }
}
