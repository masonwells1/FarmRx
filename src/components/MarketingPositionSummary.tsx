import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { useOptionalFarmAccess } from '../auth/FarmAccessContext'
import { canEditFarmModule } from '../auth/farmContext'
import { createGrainSaleReviewIntent } from '../data/grainSaleReviewDraft'
import { inputAmount } from '../data/decimal'
import { proposedSale } from '../data/proposedSale'
import { marketingLimits, nextPlannedDeliveryMonth, netBidSummary, nextSaleComparison } from '../data/weeklyMarketing'
import { grainBidFormat, type CashBid, type ProductionEstimate, type GrainWorkspace } from '../data/grain'
import { formatFarmDate } from '../lib/farmDate'
import { profitAtBid, type CurrentMarketingPosition } from '../data/currentMarketingPosition'
import { manualCashBidsForDelivery } from '../data/todayMarketing'
import { farmCalendarDate } from '../data/farmDates'
import { elevatorPrice } from '../data/cropTargets'
import type { GrainRepository } from '../data/grain'
import { createSubmitLockMap } from '../lib/submitLock'
import { elevatorCost, elevatorKey, type ElevatorCost } from '../data/elevatorCosts'
import { farmerError } from '../lib/farmerErrors'

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const moneyPerBu = (value: number) => grainBidFormat.format(value) + '/bu'
const dollarsPerBu = (value: number | null) => value === null ? '—' : money.format(value) + '/bu'

type SaleProps = { estimate: ProductionEstimate; position: CurrentMarketingPosition; limits: ReturnType<typeof marketingLimits> }

type CostEdit = { text?: string; expected: string | null; saving?: boolean; error?: string }

export function MarketingPositionSummary({ estimate, position, workspace, preferredBidId, repository, onCostSaved }: {
  repository: GrainRepository
  estimate: ProductionEstimate; position: CurrentMarketingPosition; workspace: GrainWorkspace; preferredBidId?: string
  onCostSaved: (cost: ElevatorCost) => void
}) {
  // Keep quote age and preharvest limits current on a screen left open.
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  const now = new Date()
  const limits = marketingLimits(workspace, estimate, position.productionBushels, now)
  const targetDeliveryMonth = nextPlannedDeliveryMonth(workspace, estimate, position)
  const bidOptions = manualCashBidsForDelivery(workspace, estimate, farmCalendarDate(now, workspace.fields.farm.time_zone), now, targetDeliveryMonth)
  const profile = useOptionalFarmAccess()?.profile
  const canRemember = workspace.capabilities?.elevator_costs === true && profile?.farmId === estimate.farm_id && canEditFarmModule(profile, 'grain')
  const netGoal = position.goalBid === null ? null : elevatorPrice(position.goalBid, -position.deliveryCostPerBushel)
  const [trial, setTrial] = useState<string | null>(null)
  const matching = bidOptions.filter(row => row.fresh && row.matchesDelivery)
  const [edits, setEdits] = useState<Map<string, CostEdit>>(() => new Map())
  const [locks] = useState(createSubmitLockMap)
  const scopedKey = (name: string) => `${estimate.farm_id}\u0000${elevatorKey(name)}`
  const costOverride = (name: string) => {
    const text = edits.get(scopedKey(name))?.text
    return text === undefined ? undefined : inputAmount(text, 6, 999999.999999)
  }
  const comparison = nextSaleComparison(workspace, estimate, position, now, bidOptions, costOverride)
  const [selectedId, setSelectedId] = useState<string | null>(() => preferredBidId ?? null)
  const defaultBidId = matching.find(row => row.bid.id === preferredBidId)?.bid.id ?? comparison?.best.bid.id ?? matching[0]?.bid.id
  const selected = bidOptions.find(row => row.bid.id === (selectedId ?? defaultBidId) && row.fresh) ?? null
  const recommendationIsSelected = trial === null && selected?.bid.id === comparison?.best.bid.id
  const comparisonHasTemporaryCost = comparison && [comparison.best, comparison.runnerUp].some(({ bid: row }) => {
    const text = edits.get(scopedKey(row.elevator))?.text
    if (text === undefined) return false
    const entered = inputAmount(text, 6, 999999.999999)
    const saved = elevatorCost(workspace, row.elevator)?.cost_per_bushel
    return entered === null || (saved == null ? entered !== position.deliveryCostPerBushel : entered !== saved)
  })
  const savedCost = selected ? elevatorCost(workspace, selected.bid.elevator)?.cost_per_bushel : null
  const typedCost = selected ? edits.get(scopedKey(selected.bid.elevator))?.text : undefined
  const selectedHaulText = typedCost ?? String(savedCost ?? position.deliveryCostPerBushel)
  const costSource = typedCost !== undefined ? 'entered hauling and fees' : savedCost != null ? 'saved hauling and fees' : 'budget hauling'
  const selectedHaul = inputAmount(selectedHaulText, 6, 999999.999999)
  const bidText = trial ?? (selectedHaul === null ? '' : String(selected?.bid.cash_price ?? ''))
  const bid = inputAmount(bidText, 6, 999999.999999)
  const example = bid === null || !position.unpricedBushels ? null : profitAtBid(position, bid, selected && trial === null && selectedHaul !== null ? selectedHaul : position.deliveryCostPerBushel)
  const mismatch = Math.abs(position.estimatedYieldPerAcre - position.budgetYieldPerAcre) >= 0.005
  const pending = limits.pending
  const accounted = position.committedBushels
  const remainingLimit = Math.max(0, Math.floor((limits.ceiling - accounted - pending) * 100) / 100)
  const progressPct = position.productionBushels ? accounted / position.productionBushels * 100 : 0
  const capLabel = limits.ceiling === limits.limit ? 'sale limit' : limits.ceiling < position.productionBushels ? 'preharvest limit' : 'crop total'
  function updateEdit(key: string, edit?: CostEdit) {
    setEdits(current => {
      const next = new Map(current)
      if (edit) next.set(key, edit)
      else next.delete(key)
      return next
    })
  }
  async function saveCost(name: string, value: number | null, version: string | null) {
    const key = scopedKey(name)
    const lock = locks.get(key)
    if (!canRemember || !lock.acquire()) return
    const edit = edits.get(key) ?? { expected: version }
    updateEdit(key, { ...edit, saving: true, error: undefined })
    try {
      const saved = await repository.saveElevatorCost(estimate.farm_id, elevatorKey(name), value, edit.expected)
      onCostSaved(saved)
      updateEdit(key)
    } catch (error) {
      updateEdit(key, { ...edit, error: farmerError(error, 'save this elevator cost') })
    } finally { lock.release() }
  }
  return <aside className="marketing-position-summary" aria-label="Current marketing position">
    <p className="marketing-position-summary-heading">{position.actual ? 'Actual crop' : 'Current crop estimate'} · {whole.format(position.productionBushels)} bu on {whole.format(position.acres)} acres</p>
    <dl>
      <div><dt>Breakeven on remaining grain</dt><dd>{dollarsPerBu(position.breakevenBid)}</dd></div>
      <div><dt>Price needed for {money.format(position.profitGoalPerAcre)}/ac</dt><dd>{dollarsPerBu(position.goalBid)}</dd></div>
      <div><dt>Unpriced</dt><dd>{whole.format(position.unpricedBushels)} bu</dd></div>
    </dl>
    <progress className="marketing-commitment-progress" max={position.productionBushels} value={Math.min(position.productionBushels, accounted)} aria-label={`${Number(progressPct.toFixed(1))}% committed · ${whole.format(accounted)} of ${whole.format(position.productionBushels)} bu`} />
    <p className="marketing-position-note">{Number(progressPct.toFixed(1))}% committed · {whole.format(accounted)} of {whole.format(position.productionBushels)} bu. {buText(remainingLimit)} left{capLabel !== 'crop total' && ' under your ' + capLabel}{pending > 0 ? ` after ${buText(pending)} in open offers` : ''}.</p>
    {position.committedBushels > position.pricedBushels && <p className="marketing-position-note">
      {whole.format(position.committedBushels - position.pricedBushels)} bu are committed without a final price. The bid models the average needed across all unpriced grain, including these bushels.
    </p>}
    {mismatch && <p className="marketing-position-warning">Budget yield is {whole.format(position.budgetYieldPerAcre)} bu/ac. Grain currently uses {whole.format(position.estimatedYieldPerAcre)} bu/ac. The remaining targets use current production.</p>}
    {(mismatch || position.pricedBushels > 0) && <p className="marketing-position-note">Budget goal bid at {whole.format(position.budgetYieldPerAcre)} bu/ac · {dollarsPerBu(position.budgetGoalBid)}</p>}
    {position.shortfallBushels > 0 && <p role="alert">Commitments are {whole.format(position.shortfallBushels)} bu over production. Review the sales before using these prices.</p>}
    {trial === null && selected && position.unpricedBushels > 0 && <p className="marketing-position-note">{selected.bid.elevator} · {formatFarmDate(selected.bid.bid_date)} · {monthName(selected.deliveryMonth)} delivery{selectedHaul !== null && ` · Net after ${costSource} ${moneyPerBu(elevatorPrice(selected.bid.cash_price ?? 0, -selectedHaul))}`}</p>}
    {comparison && <section className="best-net-bid" role="status" aria-label="Best net bid">
      <p><strong>Best net bid</strong> · {comparison.best.bid.elevator} · Net {moneyPerBu(comparison.best.net)} · {monthName(targetDeliveryMonth ?? comparison.best.bid.delivery_start?.slice(0, 7) ?? comparison.best.bid.bid_date.slice(0, 7))} delivery</p>
      <p>{netBidSummary(comparison)}</p>
      {comparisonHasTemporaryCost && <p className="marketing-position-note">Includes temporary cost edits. Remember cost to save them for later.</p>}
    </section>}
    {!position.shortfallBushels && position.projectedProfitPerAcre !== null && position.projectedProfitTotal !== null && <>
      {position.unpricedBushels > 0 && <label className="position-bid">Local bid for unpriced grain ($/bu)
        <input inputMode="decimal" value={bidText} placeholder={String(position.budgetBid)}
          onChange={e => setTrial(e.target.value)} />
      </label>}
      {position.unpricedBushels > 0 && bidOptions.length > 0 && <details className="marketing-bid-compare">
        <summary>Compare bids <span>{trial === null && selected ? ` · ${selected.bid.elevator} selected` : ' · choose a delivery month'}</span></summary>
        <p>Compare bids after hauling and fees.{netGoal !== null && <> Net goal <strong>{moneyPerBu(netGoal)}</strong>.</>} {canRemember ? 'Remember a cost to reuse it for this elevator across crops and devices.' : 'Changes here apply to this comparison only.'}</p>
        <div className="marketing-bid-list">{bidOptions.map(option => {
          const key = scopedKey(option.bid.elevator)
          const existingCost = elevatorCost(workspace, option.bid.elevator)
          const stored = existingCost?.cost_per_bushel
          const version = existingCost?.updated_at ?? null
          const edit = edits.get(key)
          const haulText = edit?.text ?? String(stored ?? position.deliveryCostPerBushel)
          const haul = inputAmount(haulText, 6, 999999.999999)
          const dirty = edit?.text !== undefined && (stored == null || stored !== haul)
          const net = option.bid.cash_price === null || haul === null ? null : elevatorPrice(option.bid.cash_price, -haul)
          const difference = net === null || netGoal === null ? null : elevatorPrice(net, -netGoal)
          const deliveryText = option.bid.delivery_start
            ? `${monthName(option.bid.delivery_start.slice(0, 7))}${option.bid.delivery_end && option.bid.delivery_end.slice(0, 7) !== option.bid.delivery_start.slice(0, 7) ? `–${monthName(option.bid.delivery_end.slice(0, 7))}` : ''}`
            : `${monthName(option.bid.bid_date.slice(0, 7))} spot`
          return <section className="marketing-bid-row" key={option.bid.id}>
            <div className="marketing-bid-heading"><strong>{option.bid.elevator}</strong>{comparison?.best.bid.id === option.bid.id && <span className="best-net-bid-mark">Best net</span>}<span>{deliveryText} · {formatFarmDate(option.bid.bid_date)}{!option.fresh ? ' · Older quote' : targetDeliveryMonth && !option.matchesDelivery ? ` · Not for ${monthName(targetDeliveryMonth)} plan` : ''}</span></div>
            <label>Hauling and fees ($/bu)<input inputMode="decimal" aria-label={`${option.bid.elevator} hauling and fees per bushel`} value={haulText}
              disabled={edit?.saving} aria-invalid={haul === null}
              onChange={event => updateEdit(key, { text: event.target.value, expected: edit ? edit.expected : version })} /></label>
            <div className="elevator-cost-actions">
              <span role="status">{edit?.saving ? 'Saving cost…' : dirty ? 'This comparison only'
                : stored != null ? 'Saved for this farm' : 'Using budget cost'}</span>
              {canRemember && dirty && <button type="button" className="secondary-action" disabled={edit?.saving || haul === null}
                onClick={() => { if (haul !== null) void saveCost(option.bid.elevator, haul, version) }}>Remember cost</button>}
              {dirty ? <button type="button" className="secondary-action" disabled={edit?.saving} onClick={() => updateEdit(key)}>Undo edit</button>
                : canRemember && stored != null && <button type="button" className="secondary-action" disabled={edit?.saving}
                  onClick={() => { void saveCost(option.bid.elevator, null, version) }}>Use budget cost</button>}
            </div>
            {haul === null && <p className="form-error" role="alert">Enter a cost of zero or more under $1,000,000 with up to six decimals.</p>}
            {edit?.error && <p className="form-error" role="alert">{edit.error}</p>}
            <p>Bid {moneyPerBu(option.bid.cash_price ?? 0)} · <strong>Net {net === null ? 'enter a valid cost' : moneyPerBu(net)}</strong>
              {option.fresh && difference !== null && (difference === 0 ? ' · At goal' : ' · ' + moneyPerBu(Math.abs(difference)) + (difference > 0 ? ' above goal' : ' below goal'))}</p>
            <button type="button" className="secondary-action" disabled={!option.fresh || haul === null || edit?.saving}
              aria-pressed={trial === null && selected?.bid.id === option.bid.id} onClick={() => { setSelectedId(option.bid.id); setTrial(null) }}>
              {trial === null && selected?.bid.id === option.bid.id ? 'Selected' : option.fresh ? `Use ${monthName(option.deliveryMonth)} bid` : 'Not current'}
            </button>
          </section>
        })}</div>
      </details>}
      {position.unpricedBushels > 0 && bidText && bid === null ? <p role="alert">Use up to six decimals for a bid from $0 to less than $1,000,000.</p> :
        <p className="marketing-position-note" aria-live="polite">
          {!position.unpricedBushels ? 'All grain priced' : example ? 'At your ' + grainBidFormat.format(Number(bidText)) + '/bu bid' : 'At the budget’s ' + grainBidFormat.format(position.expectedBudgetPrice) + '/bu net price'}
          {' · '}<strong>{money.format(example?.perAcre ?? position.projectedProfitPerAcre)}/ac ({money.format(example?.total ?? position.projectedProfitTotal)} total)</strong>.
          {' '}Includes priced sales, fees and settlement deductions.
        </p>}
      {position.unpricedBushels > 0 && <SalePreview estimate={estimate} position={position} limits={limits} selectedQuote={trial === null && selected && selectedHaul !== null ? { bid: selected.bid, haulingPerBushel: selectedHaul, costSource, deliveryMonth: selected.deliveryMonth } : null}
        defaultBid={trial ?? (selectedHaul === null ? '' : String(selected?.bid.cash_price ?? ''))}
        recommendedBushels={recommendationIsSelected ? comparison?.bushels : undefined} />}
    </>}
  </aside>
}

function SalePreview({ estimate, position, limits, defaultBid, selectedQuote, recommendedBushels }: SaleProps & { defaultBid: string; selectedQuote: { bid: CashBid; haulingPerBushel: number; costSource: string; deliveryMonth: string } | null; recommendedBushels?: number }) {
  const navigate = useNavigate()
  const profile = useOptionalFarmAccess()?.profile
  const [quantity, setQuantity] = useState('')
  const [offer, setOffer] = useState<string | null>(null)
  useEffect(() => { setOffer(null) }, [selectedQuote?.bid.id])
  const [later, setLater] = useState(String(position.budgetBid))
  const { committedBushels, productionBushels } = position
  const unpricedBushels = Math.round(position.unpricedBushels * 100) / 100
  const { pending, ceiling, limit } = limits
  const available = Math.max(0, Math.round((productionBushels - committedBushels - pending) * 100) / 100)
  const bu = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' bu'
  const amount = inputAmount(quantity, 2, 9999999999.99)
  const bid = inputAmount(offer ?? defaultBid, 6, 999999.999999)
  const rest = amount === unpricedBushels ? 0 : inputAmount(later, 6, 999999.999999)
  const error = !amount ? 'Enter bushels above zero with up to two decimals.'
    : amount > available ? 'Only ' + bu(available) + ' available after commitments and open offers.'
    : bid === null ? 'Enter an elevator bid of zero or more with up to six decimals.'
    : rest === null ? 'Enter a later bid of zero or more with up to six decimals.' : null
  const appliedQuote = offer === null ? selectedQuote : null
  const sale = !error && amount && bid !== null && rest !== null ? proposedSale(position, amount, bid, rest, pending, appliedQuote?.haulingPerBushel) : null
  const waiting = sale && rest !== null && sale.unpricedBushels > 0 ? profitAtBid(position, rest) : null
  const change = waiting && sale ? Math.round(sale.profitTotal * 100) - Math.round(waiting.total * 100) : 0

  return <details className="sale-preview">
    <summary>What if I sell?</summary>
    <p>{bu(available)} available for a new sale.{pending > 0 && ' ' + bu(pending) + ' reserved for open offers.'} This estimate records no sale.</p>
    {available > 0 && <>
      {offer === null && selectedQuote && <p>Starting with {selectedQuote.bid.elevator} · {monthName(selectedQuote.deliveryMonth)} delivery · {formatFarmDate(selectedQuote.bid.bid_date)}. Net after {selectedQuote.costSource} is {moneyPerBu(elevatorPrice(selectedQuote.bid.cash_price ?? 0, -selectedQuote.haulingPerBushel))}.</p>}
      {appliedQuote && appliedQuote.haulingPerBushel !== position.deliveryCostPerBushel && <p>The estimate uses this elevator’s cost. Recorded sales use budget hauling and any fees you record.</p>}
      <div className="sale-inputs">
        <label>Bushels to sell<input inputMode="decimal" value={quantity} onChange={e => setQuantity(e.target.value)} /></label>
        {!quantity && offer === null && recommendedBushels && <button type="button" className="secondary-action" onClick={() => setQuantity(String(recommendedBushels))}>Use {whole.format(recommendedBushels)} bu</button>}
        <label>Sale bid ($/bu)<input inputMode="decimal" value={offer ?? defaultBid} onChange={e => setOffer(e.target.value)} /></label>
        {amount !== unpricedBushels && <label>Later bid ($/bu)<input inputMode="decimal" value={later} onChange={e => setLater(e.target.value)} /></label>}
      </div>
      {amount !== unpricedBushels && <p>Use elevator bids before hauling. The later bid applies to all grain still unpriced.</p>}
      <div className="sale-result" role="status">
        {sale ? <>
          {sale.committedBushels + pending > ceiling && <strong>This would exceed your {bu(ceiling)} {limit === ceiling ? 'sale' : 'preharvest'} limit{pending > 0 && ' including open offers'}.</strong>}
          <p>{money.format(sale.gross)} gross on this sale · {bu(sale.committedBushels)} committed ({(100 * sale.committedBushels / productionBushels).toFixed(1)}% of the crop).</p>
          <strong>Projected crop profit {money.format(sale.profitPerAcre)}/ac · {money.format(sale.profitTotal)} total</strong>
          {waiting && <p>{change === 0 ? 'Same profit as' : money.format(Math.abs(change) / 100) + (change > 0 ? ' more than' : ' less than')} pricing all unpriced grain at the later bid.</p>}
          {sale.unpricedBushels === 0 ? <p>All grain would be priced.</p> : <dl>
            <div><dt>Still unpriced</dt><dd>{bu(sale.unpricedBushels)}</dd></div>
            <div><dt>Breakeven</dt><dd>{dollarsPerBu(sale.breakevenBid)}</dd></div>
            <div><dt>Bid for goal</dt><dd>{dollarsPerBu(sale.goalBid)}</dd></div>
          </dl>}
        </> : quantity && <p>{error ?? 'Check your proposed bushels and bid.'}</p>}
      </div>
      {sale && amount && bid !== null && profile?.farmId === estimate.farm_id && canEditFarmModule(profile, 'grain') ? <>
        {appliedQuote && appliedQuote.haulingPerBushel !== position.deliveryCostPerBushel &&
          <p>Hauling is a comparison estimate. Saved sales use the budget’s {dollarsPerBu(position.deliveryCostPerBushel)} plus any fees you record.</p>}
        <button type="button" className="primary-action" onClick={() => {
          const state = createGrainSaleReviewIntent({ userId: profile.userId, farmId: profile.farmId, estimateId: estimate.id,
            bushels: amount, cashPrice: bid, cashBidId: appliedQuote?.bid.id }, estimate)
          if (state) void navigate('/grain/contracts', { state })
        }}>Review sale</button>
        <p>Check the details before you add the contract. Nothing has been saved.</p>
      </> : null}
    </>}
  </details>
}

const buText = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' bu'
const monthName = (month: string) => new Date(`${month}-01T12:00:00`).toLocaleString('en-US', { month: 'long', year: 'numeric' })
