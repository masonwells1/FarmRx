import type { CurrentMarketingPosition } from '../data/currentMarketingPosition'
import '../currentMarketingPosition.css'

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dollarsPerBu = (value: number | null) => value === null ? '—' : money.format(value) + '/bu'

/** A compact position summary shared by the saved marketing budget and plan builder. */
export function MarketingPositionSummary({ position, compact = false }: { position: CurrentMarketingPosition | null; compact?: boolean }) {
  if (!position) return <aside className="marketing-position-summary" aria-label="Current marketing position"><p>Choose a costed budget and add the current production estimate in Grain to see the remaining price targets.</p></aside>

  const mismatch = Math.abs(position.estimatedYieldPerAcre - position.budgetYieldPerAcre) >= 0.005
  return <aside className="marketing-position-summary" aria-label="Current marketing position">
    <p className="marketing-position-summary-heading">{position.actual ? 'Actual crop' : 'Current crop estimate'} · {whole.format(position.productionBushels)} bu on {whole.format(position.acres)} acres</p>
    <dl>
      <div><dt>Breakeven on remaining grain</dt><dd>{dollarsPerBu(position.breakevenBid)}</dd></div>
      <div><dt>Price needed for {money.format(position.profitGoalPerAcre)}/ac</dt><dd>{dollarsPerBu(position.goalBid)}</dd></div>
      <div><dt>Unpriced</dt><dd>{whole.format(position.unpricedBushels)} bu</dd></div>
    </dl>
    {mismatch && <p className="marketing-position-warning">Budget yield is {whole.format(position.budgetYieldPerAcre)} bu/ac. Grain currently uses {whole.format(position.estimatedYieldPerAcre)} bu/ac. The remaining targets use current production.</p>}
    {!mismatch && <p className="marketing-position-note">Budget goal bid at {whole.format(position.budgetYieldPerAcre)} bu/ac · {dollarsPerBu(position.budgetGoalBid)}</p>}
    {position.shortfallBushels > 0 && <p role="alert">Commitments are {whole.format(position.shortfallBushels)} bu over production. Review the sales before using these prices.</p>}
    {!compact && !position.shortfallBushels && position.projectedProfitPerAcre !== null && <p className="marketing-position-note">At the budget's {money.format(position.expectedBudgetPrice)}/bu net price, estimated profit is {money.format(position.projectedProfitPerAcre)}/ac ({money.format(position.projectedProfitTotal ?? 0)} total). Includes priced sales, recorded fees and settlement deductions.</p>}
  </aside>
}
