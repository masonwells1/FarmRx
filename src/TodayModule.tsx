import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { SalePayment, useSalePayments } from './components/SalePayment'
import { canAccessFarmModule, canEditFarmModule, type LoadedFarmAccessProfile } from './auth/farmContext'
import { useFarmAccess } from './auth/FarmAccessContext'
import type { EquipmentTasksRepository, EquipmentTasksWorkspace } from './data/equipmentTasks'
import { farmCalendarDate } from './data/farmDates'
import type { Field, FieldsRepository } from './data/fields'
import type { InventoryRepository, InventoryWorkspace } from './data/inventory'
import type { Notification, NotificationsRepository } from './data/notifications'
import type { PendingPassOutcome, ProgramsRepository } from './data/programs'
import { deliveryDefaultEstimate, grainBidFormat, sameScope, type GrainRepository, type GrainWorkspace } from './data/grain'
import type { ProfitabilityRepository, ProfitabilityWorkspace } from './data/profitability'
import { calculateCurrentMarketingPosition, profitAtBid } from './data/currentMarketingPosition'
import { todayMarketingChoices } from './data/todayMarketing'
import { month, netBidSummary, plannedSaleBids } from './data/weeklyMarketing'
import { elevatorPrice } from './data/cropTargets'
import { elevatorCost, elevatorKey } from './data/elevatorCosts'
import { proposedSale } from './data/proposedSale'
import { createGrainSaleReviewIntent } from './data/grainSaleReviewDraft'
import { todayGrainLine, todayNextUp, todayRecordTiles, todaySprayWindow, type TodayGrainLine, type TodayNextUpItem, type TodaySprayCard } from './data/today'
import { readCachedForecast } from './data/weatherService'
import { glyph, tileGlyphs } from './components/RecordGlyphs'
import { MyDay, useTodayPreference } from './components/MyDay'
import { WeeklyMarketing } from './components/WeeklyMarketing'
import { TodayDeliveryMonth } from './components/TodayDeliveryMonth'
import { WeatherCredit } from './components/WeatherCredit'
import { formatFarmDate } from './lib/farmDate'
import { farmerError } from './lib/farmerErrors'

// Opening Today only reads snapshots. The delivery month is saved through Grain on an explicit tap.

type Section<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'failed'; message: string }
type TodaySnapshots = { fields: Section<Field[]>; equipment: Section<EquipmentTasksWorkspace | null>; notifications: Section<Notification[] | null>; inventory: Section<InventoryWorkspace | null>; programs: Section<ReadonlyMap<string, PendingPassOutcome> | null>; grain: Section<GrainWorkspace | null> }
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const pricePerBu = (price: number | null) => price === null ? '—' : grainBidFormat.format(price) + '/bu'
const loading = { status: 'loading' } as const
const ready = <T,>(data: T): Section<T> => ({ status: 'ready', data })
const failed = <T,>(error: unknown, action: string): Section<T> => ({ status: 'failed', message: farmerError(error, action) })
const dataOf = <T,>(section: Section<T>): T | null => section.status === 'ready' ? section.data : null

async function standaloneFields(fieldsRepository: FieldsRepository, context: LoadedFarmAccessProfile['operationContext']): Promise<Section<Field[]>> {
  if (!fieldsRepository.getSnapshot) return failed(new Error('Fields does not expose a side-effect-free snapshot.'), 'load your fields')
  try { return ready((await fieldsRepository.getSnapshot(context)).data.fields) } catch (error) { return failed(error, 'load your fields') }
}

function localStorageOrNull(): Pick<Storage, 'getItem'> | null { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }

export async function loadTodaySnapshots(profile: LoadedFarmAccessProfile, repositories: { fieldsRepository: FieldsRepository; equipmentTasksRepository: EquipmentTasksRepository; notificationsRepository: NotificationsRepository; inventoryRepository: InventoryRepository; programsRepository: ProgramsRepository; grainRepository: GrainRepository }): Promise<TodaySnapshots> {
  const context = profile.operationContext
  const wantsEquipment = canAccessFarmModule(profile, 'equipment') || canAccessFarmModule(profile, 'tasks')
  const wantsNotifications = canAccessFarmModule(profile, 'notifications')
  const wantsInventory = canAccessFarmModule(profile, 'inventory')
  // Pass alerts are judged against the work this device has queued for passes but not yet synced (a pure read of the queue).
  const wantsPrograms = canAccessFarmModule(profile, 'programs')
  // The grain line reads private financial rows, so only a member the same check lets into Grain loads them (FD-2).
  const wantsGrain = canAccessFarmModule(profile, 'grain')
  // The equipment workspace already carries a current Fields snapshot, so members who can open Equipment load fields once.
  const [equipment, fields, notifications, inventory, programs, grain] = await Promise.allSettled([
    wantsEquipment ? (repositories.equipmentTasksRepository.getSnapshot ? repositories.equipmentTasksRepository.getSnapshot(context).then((snapshot) => snapshot.data) : Promise.reject(new Error('Equipment and Tasks does not expose a side-effect-free snapshot.'))) : Promise.resolve(null),
    wantsEquipment ? Promise.resolve(null) : repositories.fieldsRepository.getSnapshot ? repositories.fieldsRepository.getSnapshot(context).then((snapshot) => snapshot.data.fields) : Promise.reject(new Error('Fields does not expose a side-effect-free snapshot.')),
    wantsNotifications ? (repositories.notificationsRepository.getSnapshot ? repositories.notificationsRepository.getSnapshot(context).then((snapshot) => snapshot.data.notifications) : Promise.reject(new Error('Alerts does not expose a side-effect-free snapshot.'))) : Promise.resolve(null),
    wantsInventory ? (repositories.inventoryRepository.getSnapshot ? repositories.inventoryRepository.getSnapshot(context).then((snapshot) => snapshot.data) : Promise.reject(new Error('Inventory does not expose a side-effect-free snapshot.'))) : Promise.resolve(null),
    wantsPrograms ? (repositories.programsRepository.getPendingPassOutcomes ? repositories.programsRepository.getPendingPassOutcomes(context) : Promise.reject(new Error('Programs does not expose a side-effect-free read of its queued pass outcomes.'))) : Promise.resolve(null),
    wantsGrain ? (repositories.grainRepository.getSnapshot ? repositories.grainRepository.getSnapshot(context).then((snapshot) => snapshot.data) : Promise.reject(new Error('Grain does not expose a side-effect-free snapshot.'))) : Promise.resolve(null),
  ])
  const equipmentSection: Section<EquipmentTasksWorkspace | null> = equipment.status === 'fulfilled' ? ready(equipment.value) : failed(equipment.reason, 'check equipment and tasks')
  // Fields rides along with the Equipment workspace when that loads; when Equipment fails for its own reasons, Fields is read on
  // its own so the spray card does not disappear with it.
  const fieldsSection: Section<Field[]> = wantsEquipment
    ? equipment.status === 'fulfilled' ? ready(equipment.value?.fields.fields ?? []) : await standaloneFields(repositories.fieldsRepository, context)
    : fields.status === 'fulfilled' ? ready(fields.value ?? []) : failed(fields.reason, 'load your fields')
  const notificationsSection: Section<Notification[] | null> = notifications.status === 'fulfilled' ? ready(notifications.value) : failed(notifications.reason, 'check your alerts')
  const inventorySection: Section<InventoryWorkspace | null> = inventory.status === 'fulfilled' ? ready(inventory.value) : failed(inventory.reason, 'check your inventory')
  const programsSection: Section<ReadonlyMap<string, PendingPassOutcome> | null> = programs.status === 'fulfilled' ? ready(programs.value) : failed(programs.reason, 'check your programs')
  const grainSection: Section<GrainWorkspace | null> = grain.status === 'fulfilled' ? ready(grain.value) : failed(grain.reason, 'check your grain position')
  return { fields: fieldsSection, equipment: equipmentSection, notifications: notificationsSection, inventory: inventorySection, programs: programsSection, grain: grainSection }
}

export async function loadTodayMarketingSnapshot(profile: LoadedFarmAccessProfile, repository: ProfitabilityRepository): Promise<Section<ProfitabilityWorkspace | null>> {
  if (!canAccessFarmModule(profile, 'grain') || !canAccessFarmModule(profile, 'profitability')) return ready(null)
  if (!repository.getSnapshot) return failed(new Error('Profitability does not expose a side-effect-free snapshot.'), 'check the marketing budget')
  try {
    const snapshot = await repository.getSnapshot(profile.operationContext)
    if (snapshot.source !== 'live' || snapshot.data.fields.farm.id !== profile.farmId) throw new Error('The selected crop budget is unavailable.')
    return ready(snapshot.data)
  } catch (error) { return failed(error, 'check the marketing budget') }
}

export function TodayPage({ fieldsRepository, equipmentTasksRepository, notificationsRepository, inventoryRepository, programsRepository, grainRepository, profitabilityRepository }: { fieldsRepository: FieldsRepository; equipmentTasksRepository: EquipmentTasksRepository; notificationsRepository: NotificationsRepository; inventoryRepository: InventoryRepository; programsRepository: ProgramsRepository; grainRepository: GrainRepository; profitabilityRepository?: ProfitabilityRepository }) {
  const navigate = useNavigate()
  const { profile, activeFarm } = useFarmAccess()
  const [snapshots, setSnapshots] = useState<TodaySnapshots>({ fields: loading, equipment: loading, notifications: loading, inventory: loading, programs: loading, grain: loading })
  const [marketingSnapshot, setMarketingSnapshot] = useState<Section<ProfitabilityWorkspace | null>>(loading)
  const [nowMs, setNowMs] = useState(() => Date.now())
  // The spray card's freshness gate is judged against the clock, not the load time: a phone left open on Today past the two-hour
  // ceiling must drop a stale verdict on its own, so the clock ticks every minute and whenever the app comes back into view.
  // Snapshots are re-read (still pure reads) when the app comes back into view and when the farm's day turns over, so a service
  // interval or task that becomes due on the new day appears without a reload.
  const [reloadKey, setReloadKey] = useState(0)
  useEffect(() => {
    const tick = () => setNowMs(Date.now())
    const onVisibility = () => { tick(); if (document.visibilityState === 'visible') setReloadKey((key) => key + 1) }
    const timer = setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', onVisibility)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility) }
  }, [])
  // "Today" is the farm's calendar day in its stored time zone (the database's own due-generation authority), re-read on every tick.
  const today = farmCalendarDate(new Date(nowMs), activeFarm.time_zone)
  const loadedDay = useRef(today)
  useEffect(() => { if (loadedDay.current !== today) { loadedDay.current = today; setReloadKey((key) => key + 1) } }, [today])
  useEffect(() => {
    let cancelled = false
    setSnapshots({ fields: loading, equipment: loading, notifications: loading, inventory: loading, programs: loading, grain: loading })
    setMarketingSnapshot(loading)
    void loadTodaySnapshots(profile, { fieldsRepository, equipmentTasksRepository, notificationsRepository, inventoryRepository, programsRepository, grainRepository }).then((next) => {
      if (cancelled) return
      setSnapshots(next); setNowMs(Date.now())
      if (next.grain.status !== 'ready' || !next.grain.data?.production_estimates.length) { setMarketingSnapshot(ready(null)); return }
      if (!canAccessFarmModule(profile, 'profitability') || !profitabilityRepository) { setMarketingSnapshot(ready(null)); return }
      void loadTodayMarketingSnapshot(profile, profitabilityRepository).then(result => { if (!cancelled) setMarketingSnapshot(result) })
    })
    return () => { cancelled = true }
  }, [profile, fieldsRepository, equipmentTasksRepository, notificationsRepository, inventoryRepository, programsRepository, grainRepository, profitabilityRepository, reloadKey])

  const canEdit = profile.capabilities.canEditOperational
  const showWeather = canAccessFarmModule(profile, 'weather')
  const storage = localStorageOrNull()
  const fields = dataOf(snapshots.fields)
  const sprayCard = showWeather && fields && storage ? todaySprayWindow(fields, (latitude, longitude) => readCachedForecast(storage, latitude, longitude), nowMs) : null
  const nextUp = todayNextUp({ profile, today, equipment: dataOf(snapshots.equipment), notifications: dataOf(snapshots.notifications), inventory: dataOf(snapshots.inventory), pendingPasses: dataOf(snapshots.programs) })
  const [priority, changePriority] = useTodayPreference('priority', '')
  if (priority) nextUp.sort((a, b) => Number(b.kind === priority) - Number(a.kind === priority))
  const grain = dataOf(snapshots.grain)
  const budgetWorkspace = dataOf(marketingSnapshot)
  const canShowMarketing = canAccessFarmModule(profile, 'grain') && canAccessFarmModule(profile, 'profitability') && !!profitabilityRepository
  const current = grain && deliveryDefaultEstimate(grain.production_estimates)
  const marketingChoices = canShowMarketing && grain && budgetWorkspace && current ? todayMarketingChoices(grain, budgetWorkspace, current.id) : []
  const [marketingBudgetId, setMarketingBudgetId] = useState('')
  const marketingChoice = marketingChoices.find(choice => choice.budget.id === marketingBudgetId) ?? marketingChoices[0] ?? null
  const marketingPosition = grain && budgetWorkspace && marketingChoice ? calculateCurrentMarketingPosition({ workspace: grain, scope: marketingChoice.scope, budget: marketingChoice.budget, costLines: budgetWorkspace.cost_lines }) : null
  const quotes = grain && marketingChoice && marketingPosition
    ? plannedSaleBids(grain, marketingChoice.scope, marketingPosition, new Date()) : null
  const comparison = quotes?.comparison
  const localBid = comparison ? comparison.best.bid : quotes?.matching[0]?.bid ?? null
  const trialBid = localBid?.cash_price ?? marketingPosition?.budgetBid ?? null
  const buyerCost = grain && localBid ? elevatorCost(grain, localBid.elevator)?.cost_per_bushel : null
  const saleCost = comparison?.best.cost ?? buyerCost ?? marketingPosition?.deliveryCostPerBushel ?? 0
  const bidProfit = trialBid !== null && marketingPosition ? profitAtBid(marketingPosition, trialBid, saleCost) : null
  const nextSaleBushels = quotes?.nextSaleBushels ?? 0
  const paymentFor = useSalePayments(grain, marketingChoice?.estimate, quotes)
  const payment = paymentFor(localBid, quotes?.deliveryMonth)
  // Multiple elevators without a comparison can have non-overlapping delivery windows.
  const clearSaleChoice = comparison ? comparison.advantagePerBushel > 0
    : quotes?.matching.every(row => elevatorKey(row.bid.elevator) === elevatorKey(localBid?.elevator ?? ''))
  const nextSale = quotes?.deliveryMonth && quotes.deliveryMonth >= quotes.today.slice(0, 7) && clearSaleChoice &&
    localBid?.cash_price != null && marketingPosition && nextSaleBushels > 0
    ? proposedSale(marketingPosition, nextSaleBushels, localBid.cash_price, marketingPosition.budgetBid, quotes.limits.pending, saleCost)
    : null
  const saleImprovement = nextSale && marketingPosition?.projectedProfitTotal != null
    ? Math.round(nextSale.profitTotal * 100) - Math.round(marketingPosition.projectedProfitTotal * 100) : null
  const grainLine = todayGrainLine({ profile, grain, today, estimateId: marketingChoice?.estimate.id })
  const tiles = todayRecordTiles(profile, nextUp)
  const stillLoading = snapshots.equipment.status === 'loading' || snapshots.notifications.status === 'loading' || snapshots.fields.status === 'loading' || snapshots.inventory.status === 'loading'
  const sectionErrors = [snapshots.fields, snapshots.equipment, snapshots.notifications, snapshots.inventory, snapshots.programs, snapshots.grain].flatMap((section) => section.status === 'failed' ? [section.message] : [])

  return <section className="page today-page" aria-labelledby="today-title">
    <div className="today-overview">
      <header className="today-heading">
        <time dateTime={today}>Today · {formatFarmDate(today)}</time>
        <h1 id="today-title">{canEdit ? <>What are you <span>recording?</span></> : 'Your farm today'}</h1>
        <MyDay today={today} equipment={dataOf(snapshots.equipment)} inventory={dataOf(snapshots.inventory)}
          grain={dataOf(snapshots.grain)} nextUp={nextUp} priority={priority} changePriority={changePriority} />
        {!canEdit && <p>You can view records. Ask the farm owner if you need to add them.</p>}
      </header>
      {canEdit && tiles.length > 0 && <RecordTiles tiles={tiles} label="Record" />}
      {(showWeather || grainLine || (canShowMarketing && snapshots.grain.status === 'ready' && !grainLine)) && <div className="today-brief">
        {showWeather && <SprayCard card={sprayCard} fieldsLoaded={fields !== null} />}
        {grainLine && <GrainLine line={grainLine} />}
        {canShowMarketing && snapshots.grain.status === 'ready' && !grainLine && <Link className="today-marketing-start" to="/profitability">Start a crop budget</Link>}
        {marketingChoice && <div className="today-marketing-summary">
          {marketingChoices.length > 1 && <label>Marketing crop
            <select value={marketingChoice.budget.id} onChange={event => setMarketingBudgetId(event.target.value)}>
              {marketingChoices.map(choice => <option key={choice.budget.id} value={choice.budget.id}>{choice.label}</option>)}
            </select>
          </label>}
          {marketingPosition && trialBid !== null ? <>
            <strong>{marketingChoice.label} · {marketingPosition.acres.toLocaleString()} ac · {marketingPosition.productionBushels.toLocaleString()} bu</strong>
            <dl className="today-marketing-numbers">
              <div><dt>Breakeven</dt><dd>{pricePerBu(marketingPosition.breakevenBid)}</dd></div>
              <div><dt>Goal bid</dt><dd>{pricePerBu(marketingPosition.goalBid)}</dd></div>
              <div><dt>{localBid ? 'Fresh bid' : 'Budget bid'}</dt><dd>{pricePerBu(trialBid)}</dd></div>
            </dl>
            {comparison && <p className="best-net-bid">
              <strong>Best net bid · {pricePerBu(comparison.best.net)}</strong>
              {netBidSummary(comparison)}
            </p>}
            {localBid && <p>{localBid.elevator} · {formatFarmDate(localBid.bid_date)}
              {localBid.delivery_start && quotes && ' · ' + month(quotes.deliveryMonth ?? localBid.delivery_start) + ' delivery'}
              {comparison ? <> · {pricePerBu(comparison.best.cost)} {buyerCost != null ? 'saved hauling and fees' : 'budget hauling'}</>
                : buyerCost != null && localBid.cash_price !== null && <> · Net {pricePerBu(elevatorPrice(localBid.cash_price, -buyerCost))} after {pricePerBu(buyerCost)} saved hauling and fees</>}</p>}
            {quotes && grain && canEditFarmModule(profile, 'grain') && grain.capabilities?.marketing_plan_settings
              ? <TodayDeliveryMonth key={quotes.remaining[0]?.target.id} quotes={quotes} repository={grainRepository}
                  onReload={() => setReloadKey(key => key + 1)}
                  onSaved={saved => setSnapshots(current => {
                    const loaded = dataOf(current.grain)
                    if (!loaded || loaded.fields.farm.id !== saved.farm_id) return current
                    const rows = loaded.marketing_plan_settings ?? []
                    if (rows.find(row => sameScope(row, saved))?.updated_at !== quotes.limits.settings?.updated_at) return current
                    return { ...current, grain: ready({ ...loaded, marketing_plan_settings: [...rows.filter(row => !sameScope(row, saved)), saved] }) }
                  })} />
              : quotes?.needsDeliveryMonth && <p>Set a delivery month in your plan to compare net bids for the next sale.</p>}
            {!localBid && quotes && quotes.bidOptions.length > 0 && <p>{quotes.bidOptions.some(row => row.matchesDelivery)
              ? 'Older quote. Check a fresh bid for this delivery.'
              : 'No current bid for the planned delivery month.'}</p>}
            <p>{marketingPosition.unpricedBushels.toLocaleString()} bu unpriced · Goal {money.format(marketingPosition.profitGoalPerAcre)}/ac</p>
            {localBid && quotes?.deliveryMonth && nextSale && saleImprovement !== null && canEditFarmModule(profile, 'grain') && <section className="today-next-sale" aria-label="Next planned sale">
              <strong>{nextSaleBushels.toLocaleString()} bu at {localBid.elevator} · {month(quotes.deliveryMonth)} delivery</strong>
              <dl className="today-sale-numbers">
                <div><dt>Net bid</dt><dd>{pricePerBu(elevatorPrice(trialBid, -saleCost))}</dd></div>
                <div><dt>Estimated proceeds</dt><dd>{money.format(nextSale.netProceeds)}</dd></div>
                <div><dt>Breakeven after sale</dt><dd>{pricePerBu(nextSale.breakevenBid)}</dd></div>
                <div><dt>Goal after sale</dt><dd>{pricePerBu(nextSale.goalBid)}</dd></div>
              </dl>
              <p><strong>{saleImprovement === 0 ? 'Same as waiting' : `${money.format(Math.abs(saleImprovement) / 100)} ${saleImprovement > 0 ? 'more' : 'less'} than waiting`}</strong>Assumes {pricePerBu(marketingPosition.budgetBid)} later.</p>
              <p>{money.format(nextSale.profitTotal)} projected crop profit</p>
              <p>{quotes.remainingLimit.toLocaleString()} bu left {quotes.limits.ceiling === quotes.limits.preHarvestLimit ? 'under your preharvest limit' : quotes.limits.ceiling === quotes.limits.limit ? 'under your sale limit' : 'to sell'} before this sale.</p>
              <SalePayment trial={payment} bushels={nextSaleBushels} netPerBushel={elevatorPrice(trialBid, -saleCost)} />
              <button type="button" className="primary-action" onClick={() => {
                const draft = { userId: profile.userId, farmId: profile.farmId, estimateId: marketingChoice.estimate.id,
                  bushels: nextSaleBushels, cashPrice: trialBid, cashBidId: localBid.id,
                  expectedPaymentDate: payment?.date || undefined,
                  haulingPerBushel: saleCost, deliveryMonth: quotes.deliveryMonth }
                const intent = createGrainSaleReviewIntent(draft, marketingChoice.scope)
                if (intent) void navigate('/grain/contracts', { state: intent })
              }}>Review {nextSaleBushels.toLocaleString()} bu sale</button>
              <Link to="/grain/plan" state={{ kind: 'budget-plan', budgetId: marketingChoice.budget.id, fromToday: true, compareBids: true }}>Compare bids and fees</Link>
            </section>}
            {bidProfit && nextSale ? <details className="today-all-grain-profit">
              <summary>Profit if all unpriced grain sells at this bid · {money.format(bidProfit.total)} total</summary>
              <p>{money.format(bidProfit.perAcre)}/ac after already priced sales and recorded fees.</p>
            </details> : bidProfit ? <p>{comparison ? 'Profit if all unpriced grain sells at this bid' : localBid ? 'Profit at fresh bid' : 'Projected profit'} <strong>{money.format(bidProfit.perAcre)}/ac · {money.format(bidProfit.total)} total</strong></p> : <p>Sales exceed production. Review your commitments.</p>}
            {grain && canEditFarmModule(profile, 'grain')
              ? <WeeklyMarketing workspace={grain} estimate={marketingChoice.estimate} position={marketingPosition} budgetId={marketingChoice.budget.id} />
              : <Link className="secondary-action" to="/grain/plan" state={{ kind: 'budget-plan', budgetId: marketingChoice.budget.id, fromToday: true }}>Review marketing plan</Link>}
          </> : <Link to="/profitability">Check crop costs and production for {marketingChoice.label}</Link>}
        </div>}
      </div>}
    </div>
    <section className="today-next-up" aria-labelledby="today-next-up-title">
      <h2 id="today-next-up-title">Next up{nextUp.length > 0 && <span aria-hidden="true">{nextUp.length}</span>}</h2>
      {[...new Set(sectionErrors)].map((message) => <p className="form-error" key={message}>{message}</p>)}
      {sectionErrors.length > 0 && <button type="button" className="secondary-action" onClick={() => setReloadKey((key) => key + 1)}>Check again</button>}
      {stillLoading && nextUp.length === 0 ? <p className="loading-state today-loading">Checking today…</p> : nextUp.length ? <ul className="today-next-up-list">{nextUp.map((item) => <NextUpRow key={item.id} item={item} />)}</ul> : !sectionErrors.length && <p className="today-all-clear">Nothing is overdue or due today.</p>}
    </section>
    {canShowMarketing && grainLine && marketingSnapshot.status !== 'loading' && !marketingChoice &&
      <Link className="today-marketing-start" to="/profitability">
        {marketingSnapshot.status === 'failed' ? 'Budget unavailable · Check crop budgets' : 'Review crop budgets and set your marketing prices'}
      </Link>}
  </section>
}

/** FD-2: the phone bar's Record button. The sheet shows the tiles Today shows, from the same pure reads: the six record tiles
 * appear at once from the member's access, and the "Pass due today" tile joins them when the reads find a pass due. Nothing is
 * fetched, replayed, generated, or written by opening it; a read that fails simply leaves the tiles that need no data. */
export function RecordSheet({ repositories, onClose }: { repositories: { fieldsRepository: FieldsRepository; equipmentTasksRepository: EquipmentTasksRepository; notificationsRepository: NotificationsRepository; inventoryRepository: InventoryRepository; programsRepository: ProgramsRepository; grainRepository: GrainRepository }; onClose: () => void }) {
  const { profile, activeFarm } = useFarmAccess()
  const [nextUp, setNextUp] = useState<TodayNextUpItem[]>([])
  const today = farmCalendarDate(new Date(), activeFarm.time_zone)
  useEffect(() => {
    let cancelled = false
    void loadTodaySnapshots(profile, repositories).then((snapshots) => { if (!cancelled) setNextUp(todayNextUp({ profile, today, equipment: dataOf(snapshots.equipment), notifications: dataOf(snapshots.notifications), inventory: dataOf(snapshots.inventory), pendingPasses: dataOf(snapshots.programs) })) })
    return () => { cancelled = true }
  }, [profile, repositories, today])
  const tiles = todayRecordTiles(profile, nextUp)
  return <section className="mobile-more-menu mobile-record-menu" id="mobile-record-menu" aria-label="Record">
    <header><strong>What are you recording?</strong><button type="button" autoFocus onClick={onClose} aria-label="Close record options">Close</button></header>
    <RecordTiles tiles={tiles} label="Record options" onClose={onClose} />
  </section>
}

function RecordTiles({ tiles, label, onClose }: { tiles: ReturnType<typeof todayRecordTiles>; label: string; onClose?: () => void }) {
  const navigate = useNavigate()
  return <ul className="today-record-grid" aria-label={label}>
    {tiles.map((tile) => <li key={tile.kind}>
      <button type="button" className="today-record-tile" data-record={tile.kind} onClick={() => {
        onClose?.()
        // A new Inventory route clears the form, so return to an open spray record in place.
        const draft = tile.kind === 'spray' && document.getElementById('spray-record')
        if (draft) {
          draft.focus({ preventScroll: true })
          draft.scrollIntoView({ block: 'start' })
          return
        }
        navigate(tile.to, { state: tile.state })
      }}>
        <span className="today-record-icon" aria-hidden="true">{glyph(tileGlyphs[tile.kind])}</span>
        <span className="today-record-label">{tile.label}</span>
      </button>
    </li>)}
  </ul>
}

/** FD-2: one plain-English grain line, a read-only pointer into the Grain Overview on the same estimate. */
function GrainLine({ line }: { line: TodayGrainLine }) {
  return <Link className="today-grain-line" to={line.to} state={line.state} aria-label={`Grain: ${line.headline}. ${line.detail}`}><span className="today-spray-icon" aria-hidden="true">{glyph('M3 20h18M6 20V8l6-4 6 4v12M6 10h12M10 20v-5h4v5')}</span><span className="today-spray-body"><strong>{line.headline}</strong><span>{line.detail}</span></span><span className="today-chevron" aria-hidden="true">›</span></Link>
}
function SprayCard({ card, fieldsLoaded }: { card: TodaySprayCard | null; fieldsLoaded: boolean }) {
  if (!card) return <Link className="today-spray-card is-unknown" to="/weather"><span className="today-spray-icon" aria-hidden="true">{glyph('M6 16a4 4 0 0 1 .5-8 6 6 0 0 1 11.5 1.5A3.5 3.5 0 0 1 17.5 16z')}</span><span className="today-spray-body"><strong>{fieldsLoaded ? 'Check the spray window' : 'Weather & Spray'}</strong><span>{fieldsLoaded ? 'Open Weather for a current forecast on your fields.' : 'Open Weather to see field conditions.'}</span></span><span className="today-chevron" aria-hidden="true">›</span></Link>
  return <><Link className={`today-spray-card is-${card.level}`} to="/weather"><span className="today-spray-icon" aria-hidden="true">{glyph('M6 16a4 4 0 0 1 .5-8 6 6 0 0 1 11.5 1.5A3.5 3.5 0 0 1 17.5 16z')}</span><span className="today-spray-body"><strong>{card.headline}</strong><span>{card.conditions} · {card.details.join(' · ')} · {card.fieldName}</span></span><span className="today-chevron" aria-hidden="true">›</span></Link><WeatherCredit /></>
}

function NextUpRow({ item }: { item: TodayNextUpItem }) {
  return <li><Link className={`today-next-up-row is-${item.urgency}${item.badge ? ' has-badge' : ''}`} to={item.to}><span className="today-next-up-icon" aria-hidden="true">{nextUpGlyph(item)}</span><span className="today-next-up-body"><strong>{item.title}</strong><span>{item.detail}</span></span>{item.badge && <span className="today-badge">{item.badge}</span>}<span className="today-chevron" aria-hidden="true">›</span></Link></li>
}


function nextUpGlyph(item: TodayNextUpItem): ReactNode {
  if (item.kind === 'service') return glyph('M21 6l-5 5-3-3 5-5a6 6 0 0 0-8 7L3 17a2.8 2.8 0 0 0 4 4l7-7a6 6 0 0 0 7-8z')
  if (item.kind === 'task') return glyph('M5 5h14v14H5zM8 12l3 3 5-6')
  if (item.kind === 'program') return glyph('M4 4h16v16H4zM4 10h16M9 4v6')
  if (item.kind === 'low_inventory') return glyph('M9 3h6v4H9zM7 7h10l1 14H6zM8 15h8')
  return glyph('M3 20h18M6 20V8l6-4 6 4v12')
}
