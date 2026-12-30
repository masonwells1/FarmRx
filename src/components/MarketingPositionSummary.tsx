import { useState } from 'react'
import { inputAmount } from '../data/decimal'
import { proposedSale } from '../data/proposedSale'
import type { marketingLimits } from '../data/weeklyMarketing'
import { grainBidFormat, type CashBid } from '../data/grain'
import { formatFarmDate } from '../lib/farmDate'
import { profitAtBid, type CurrentMarketingPosition } from '../data/currentMarketingPosition'

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dollarsPerBu = (value: number | null) => value === null ? '—' : money.format(value) + '/bu'

type SaleProps = { position: CurrentMarketingPosition; limits: ReturnType<typeof marketingLimits> }

export function MarketingPositionSummary({ position, localBid, limits }: SaleProps & { localBid?: CashBid | null }) {
  const [trial, setTrial] = useState<string | null>(null)
  const bidText = trial ?? String(localBid?.cash_price ?? '')
  const bid = inputAmount(bidText, 6, 999999.999999)
  const example = bid === null || !position.unpricedBushels ? null : profitAtBid(position, bid)
  const mismatch = Math.abs(position.estimatedYieldPerAcre - position.budgetYieldPerAcre) >= 0.005
  return <aside className="marketing-position-summary" aria-label="Current marketing position">
    <p className="marketing-position-summary-heading">{position.actual ? 'Actual crop' : 'Current crop estimate'} · {whole.format(position.productionBushels)} bu on {whole.format(position.acres)} acres</p>
    <dl>
      <div><dt>Breakeven on remaining grain</dt><dd>{dollarsPerBu(position.breakevenBid)}</dd></div>
      <div><dt>Price needed for {money.format(position.profitGoalPerAcre)}/ac</dt><dd>{dollarsPerBu(position.goalBid)}</dd></div>
      <div><dt>Unpriced</dt><dd>{whole.format(position.unpricedBushels)} bu</dd></div>
    </dl>
    {position.committedBushels > position.pricedBushels && <p className="marketing-position-note">
      {whole.format(position.committedBushels - position.pricedBushels)} bu are committed without a final price. The bid models the average needed across all unpriced grain, including these bushels.
    </p>}
    {mismatch && <p className="marketing-position-warning">Budget yield is {whole.format(position.budgetYieldPerAcre)} bu/ac. Grain currently uses {whole.format(position.estimatedYieldPerAcre)} bu/ac. The remaining targets use current production.</p>}
    {(mismatch || position.pricedBushels > 0) && <p className="marketing-position-note">Budget goal bid at {whole.format(position.budgetYieldPerAcre)} bu/ac · {dollarsPerBu(position.budgetGoalBid)}</p>}
    {position.shortfallBushels > 0 && <p role="alert">Commitments are {whole.format(position.shortfallBushels)} bu over production. Review the sales before using these prices.</p>}
    {trial === null && localBid && position.unpricedBushels > 0 && <p className="marketing-position-note">{localBid.elevator} · {formatFarmDate(localBid.bid_date)}</p>}
    {!position.shortfallBushels && position.projectedProfitPerAcre !== null && position.projectedProfitTotal !== null && <>
      {position.unpricedBushels > 0 && <label className="position-bid">Local bid for unpriced grain ($/bu)
        <input inputMode="decimal" value={bidText} placeholder={String(position.budgetBid)}
          onChange={e => setTrial(e.target.value)} />
      </label>}
      {position.unpricedBushels > 0 && bidText && bid === null ? <p role="alert">Use up to six decimals for a bid from $0 to less than $1,000,000.</p> :
        <p className="marketing-position-note" aria-live="polite">
          {!position.unpricedBushels ? 'All grain priced' : example ? 'At your ' + grainBidFormat.format(Number(bidText)) + '/bu bid' : 'At the budget’s ' + grainBidFormat.format(position.expectedBudgetPrice) + '/bu net price'}
          {' · '}<strong>{money.format(example?.perAcre ?? position.projectedProfitPerAcre)}/ac ({money.format(example?.total ?? position.projectedProfitTotal)} total)</strong>.
          {' '}Includes priced sales, fees and settlement deductions.
        </p>}
      {position.unpricedBushels > 0 && <SalePreview position={position} limits={limits}
        defaultBid={trial ?? String(limits.freshBid?.cash_price ?? '')} />}
    </>}
  </aside>
}

function SalePreview({ position, limits, defaultBid }: SaleProps & { defaultBid: string }) {
  const [quantity, setQuantity] = useState('')
  const [offer, setOffer] = useState<string | null>(null)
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
  const sale = !error && amount && bid !== null && rest !== null ? proposedSale(position, amount, bid, rest, pending) : null
  const waiting = sale && rest !== null && sale.unpricedBushels > 0 ? profitAtBid(position, rest) : null
  const change = waiting && sale ? Math.round(sale.profitTotal * 100) - Math.round(waiting.total * 100) : 0

  return <details className="sale-preview">
    <summary>What if I sell?</summary>
    <p>{bu(available)} available for a new sale.{pending > 0 && ' ' + bu(pending) + ' reserved for open offers.'} This estimate records no sale.</p>
    {available > 0 && <>
      {offer === null && limits.freshBid && defaultBid === String(limits.freshBid.cash_price) &&
        <p>Starting bid from {limits.freshBid.elevator} · {formatFarmDate(limits.freshBid.bid_date)}</p>}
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
