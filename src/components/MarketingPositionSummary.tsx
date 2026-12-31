import { useEffect, useState } from 'react'
import { inputAmount } from '../data/decimal'
import { proposedSale } from '../data/proposedSale'
import type { marketingLimits } from '../data/weeklyMarketing'
import { grainBidFormat, type CashBid } from '../data/grain'
import { formatFarmDate } from '../lib/farmDate'
import { profitAtBid, type CurrentMarketingPosition } from '../data/currentMarketingPosition'
import type { manualCashBidsForDelivery } from '../data/todayMarketing'

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dollarsPerBu = (value: number | null) => value === null ? '—' : money.format(value) + '/bu'

type SaleProps = { position: CurrentMarketingPosition; limits: ReturnType<typeof marketingLimits> }

type BidOption = ReturnType<typeof manualCashBidsForDelivery>[number]
export function MarketingPositionSummary({ position, limits, bidOptions = [], preferredBidId, targetDeliveryMonth }: SaleProps & { localBid?: CashBid | null; bidOptions?: BidOption[]; preferredBidId?: string | null; targetDeliveryMonth?: string }) {
  const [trial, setTrial] = useState<string | null>(null)
  const unambiguous = bidOptions.filter(row => row.fresh && row.matchesDelivery && row.deliveryMonth && row.deliveryMonth === (row.bid.delivery_end ?? row.bid.delivery_start ?? row.bid.bid_date).slice(0, 7))
  const preferred = preferredBidId ? bidOptions.find(row => row.bid.id === preferredBidId && row.fresh && row.matchesDelivery) : null
  const matchingFreshOptions = bidOptions.filter(row => row.fresh && row.matchesDelivery)
  const initial = preferred ?? (matchingFreshOptions.length === 1 && unambiguous.length === 1 ? unambiguous[0] : null)
  const [selectedId, setSelectedId] = useState<string | null>(() => initial?.bid.id ?? null)
  const [hauling, setHauling] = useState<Record<string, string>>({})
  const selected = bidOptions.find(row => row.bid.id === selectedId && row.fresh) ?? null
  const selectedHaulText = selected ? hauling[selected.bid.id] ?? String(position.deliveryCostPerBushel) : String(position.deliveryCostPerBushel)
  const selectedHaul = inputAmount(selectedHaulText, 6, 999999.999999)
  const bidText = trial ?? (selectedHaul === null ? '' : String(selected?.bid.cash_price ?? ''))
  const bid = inputAmount(bidText, 6, 999999.999999)
  const example = bid === null || !position.unpricedBushels ? null : profitAtBid(position, bid, selected && trial === null && selectedHaul !== null ? selectedHaul : position.deliveryCostPerBushel)
  const mismatch = Math.abs(position.estimatedYieldPerAcre - position.budgetYieldPerAcre) >= 0.005
  const pending = limits.pending
  const accounted = position.committedBushels
  const remainingLimit = Math.max(0, Math.floor((limits.ceiling - accounted - pending) * 100) / 100)
  const progressPct = position.productionBushels ? Math.min(100, Math.max(0, accounted / position.productionBushels * 100)) : 0
  const capLabel = limits.ceiling === position.productionBushels ? limits.limit !== null && limits.ceiling === limits.limit ? 'sale limit' : 'crop total' : 'preharvest limit'
  const moneyPerBu = (value: number) => money.format(value) + '/bu'
  return <aside className="marketing-position-summary" aria-label="Current marketing position">
    <p className="marketing-position-summary-heading">{position.actual ? 'Actual crop' : 'Current crop estimate'} · {whole.format(position.productionBushels)} bu on {whole.format(position.acres)} acres</p>
    <dl>
      <div><dt>Breakeven on remaining grain</dt><dd>{dollarsPerBu(position.breakevenBid)}</dd></div>
      <div><dt>Price needed for {money.format(position.profitGoalPerAcre)}/ac</dt><dd>{dollarsPerBu(position.goalBid)}</dd></div>
      <div><dt>Unpriced</dt><dd>{whole.format(position.unpricedBushels)} bu</dd></div>
    </dl>
    <progress className="marketing-commitment-progress" max={position.productionBushels} value={Math.min(position.productionBushels, accounted)} aria-label={`${progressPct.toFixed(0)}% committed · ${whole.format(accounted)} of ${whole.format(position.productionBushels)} bu`} />
    <p className="marketing-position-note">{progressPct.toFixed(0)}% committed · {whole.format(accounted)} of {whole.format(position.productionBushels)} bu. {buText(remainingLimit)} left under your {capLabel}{pending > 0 ? ` after ${buText(pending)} in open offers` : ''}.</p>
    {position.committedBushels > position.pricedBushels && <p className="marketing-position-note">
      {whole.format(position.committedBushels - position.pricedBushels)} bu are committed without a final price. The bid models the average needed across all unpriced grain, including these bushels.
    </p>}
    {mismatch && <p className="marketing-position-warning">Budget yield is {whole.format(position.budgetYieldPerAcre)} bu/ac. Grain currently uses {whole.format(position.estimatedYieldPerAcre)} bu/ac. The remaining targets use current production.</p>}
    {(mismatch || position.pricedBushels > 0) && <p className="marketing-position-note">Budget goal bid at {whole.format(position.budgetYieldPerAcre)} bu/ac · {dollarsPerBu(position.budgetGoalBid)}</p>}
    {position.shortfallBushels > 0 && <p role="alert">Commitments are {whole.format(position.shortfallBushels)} bu over production. Review the sales before using these prices.</p>}
    {trial === null && selected && position.unpricedBushels > 0 && <p className="marketing-position-note">{selected.bid.elevator} · {formatFarmDate(selected.bid.bid_date)} · {selected.deliveryMonth} delivery{selectedHaul !== null && ` · ${moneyPerBu((selected.bid.cash_price ?? 0) - selectedHaul)} net`}</p>}
    {!position.shortfallBushels && position.projectedProfitPerAcre !== null && position.projectedProfitTotal !== null && <>
      {position.unpricedBushels > 0 && <label className="position-bid">Local bid for unpriced grain ($/bu)
        <input inputMode="decimal" value={bidText} placeholder={String(position.budgetBid)}
          onChange={e => setTrial(e.target.value)} />
      </label>}
      {position.unpricedBushels > 0 && bidOptions.length > 0 && <details className="marketing-bid-compare">
        <summary>Compare bids <span>{selected ? ` · ${selected.bid.elevator} selected` : ' · choose a delivery month'}</span></summary>
        <div className="marketing-bid-list">{bidOptions.map(option => {
          const haulText = hauling[option.bid.id] ?? String(position.deliveryCostPerBushel)
          const haul = inputAmount(haulText, 6, 999999.999999)
          const net = option.bid.cash_price === null || haul === null ? null : option.bid.cash_price - haul
          const deliveryText = option.bid.delivery_start
            ? `${monthName(option.bid.delivery_start.slice(0, 7))}${option.bid.delivery_end && option.bid.delivery_end.slice(0, 7) !== option.bid.delivery_start.slice(0, 7) ? `–${monthName(option.bid.delivery_end.slice(0, 7))}` : ''}`
            : `${monthName(option.bid.bid_date.slice(0, 7))} spot`
          return <section className="marketing-bid-row" key={option.bid.id}>
            <div className="marketing-bid-heading"><strong>{option.bid.elevator}</strong><span>{deliveryText} · {formatFarmDate(option.bid.bid_date)}{!option.fresh ? ' · Older quote' : targetDeliveryMonth && !option.matchesDelivery ? ` · Not for ${monthName(targetDeliveryMonth)} plan` : ''}</span></div>
            <label>Hauling and fees ($/bu)<input inputMode="decimal" aria-label={`${option.bid.elevator} hauling and fees per bushel`} value={haulText}
              onChange={event => setHauling(current => ({ ...current, [option.bid.id]: event.target.value }))} /></label>
            <p>Bid {moneyPerBu(option.bid.cash_price ?? 0)} · Net {net === null ? 'enter a valid cost' : moneyPerBu(net)}</p>
            <button type="button" className="secondary-action" disabled={!option.fresh || haul === null}
              aria-pressed={selected?.bid.id === option.bid.id} onClick={() => { setSelectedId(option.bid.id); setTrial(null) }}>
              {selected?.bid.id === option.bid.id ? 'Selected' : option.fresh ? `Use ${monthName(option.deliveryMonth)} bid` : 'Not current'}
            </button>
          </section>
        })}</div>
      </details>}
      {position.unpricedBushels > 0 && bidText && bid === null ? <p role="alert">Use up to six decimals for a bid from $0 to less than $1,000,000.</p> :
        <p className="marketing-position-note" aria-live="polite">
          {!position.unpricedBushels ? 'All grain priced' : example ? 'At your ' + grainBidFormat.format(Number(bidText) - (selected && trial === null ? selectedHaul ?? 0 : 0)) + '/bu net bid' : 'At the budget’s ' + grainBidFormat.format(position.expectedBudgetPrice) + '/bu net price'}
          {' · '}<strong>{money.format(example?.perAcre ?? position.projectedProfitPerAcre)}/ac ({money.format(example?.total ?? position.projectedProfitTotal)} total)</strong>.
          {' '}Includes priced sales, fees and settlement deductions.
        </p>}
      {position.unpricedBushels > 0 && <SalePreview position={position} limits={limits} selectedQuote={trial === null && selected && selectedHaul !== null ? { bid: selected.bid, haulingPerBushel: selectedHaul } : null}
        defaultBid={trial ?? (selectedHaul === null ? '' : String(selected?.bid.cash_price ?? ''))} />}
    </>}
  </aside>
}

function SalePreview({ position, limits, defaultBid, selectedQuote }: SaleProps & { defaultBid: string; selectedQuote: { bid: CashBid; haulingPerBushel: number } | null }) {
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
      {offer === null && selectedQuote && <p>Starting with {selectedQuote.bid.elevator} · {monthName(selectedQuote.bid.delivery_start?.slice(0, 7) ?? selectedQuote.bid.bid_date.slice(0, 7))} delivery · {formatFarmDate(selectedQuote.bid.bid_date)}. Net after entered hauling and fees: {moneyPerBu((selectedQuote.bid.cash_price ?? 0) - selectedQuote.haulingPerBushel)}.</p>}
      <div className="sale-inputs">
        <label>Bushels to sell<input inputMode="decimal" value={quantity} onChange={e => setQuantity(e.target.value)} /></label>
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
    </>}
  </details>
}

const buText = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' bu'
const monthName = (month: string) => new Date(`${month}-01T12:00:00`).toLocaleString('en-US', { month: 'long', year: 'numeric' })
