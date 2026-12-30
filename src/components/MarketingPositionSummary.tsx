import { useState } from 'react'
import { grainBidFormat, type CashBid } from '../data/grain'
import { formatFarmDate } from '../lib/farmDate'
import { profitAtBid, type CurrentMarketingPosition } from '../data/currentMarketingPosition'

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dollarsPerBu = (value: number | null) => value === null ? '—' : money.format(value) + '/bu'

export function MarketingPositionSummary({ position, localBid }: { position: CurrentMarketingPosition; localBid?: CashBid | null }) {
  const [trial, setTrial] = useState<string | null>(null)
  const bidText = trial ?? String(localBid?.cash_price ?? '')
  const bid = /^(?:\d+\.?\d*|\.\d+)$/.test(bidText) && (bidText.split('.')[1]?.length ?? 0) <= 6 && Number(bidText) < 1_000_000 ? Number(bidText) : null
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
    </>}
  </aside>
}
