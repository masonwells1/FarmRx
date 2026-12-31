import { farmCalendarDate } from '../data/farmDates'
import { grainBidFormat, sameScope, type GrainWorkspace, type ProductionEstimate } from '../data/grain'
import { scopeLabel } from '../data/grainScopeLabel'
import { planShare } from '../data/cropTargets'
import { marketingCashForecast, planChecks, receivedBy } from '../data/planTiming'
import type { CurrentMarketingPosition } from '../data/currentMarketingPosition'
import { settlementSummary } from '../data/settlementSummary'
import { formatFarmDate } from '../lib/farmDate'
import { pendingFirmOfferBushels } from '../data/firmOffers'

const quantity = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const monthName = (date: string) => new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })

export function SeasonMarketingSummary({ workspace, estimate, position, budgetName }: {
  workspace: GrainWorkspace
  estimate: ProductionEstimate
  position: CurrentMarketingPosition
  budgetName: string
}) {
  const targets = workspace.marketing_plan_targets.filter(row => sameScope(row, estimate))
  const checks = planChecks(workspace.marketing_plan_settings?.find(row => sameScope(row, estimate)))
  const today = farmCalendarDate(new Date(), workspace.fields.farm.time_zone)
  const paid = receivedBy(workspace, estimate, today)
  const cashForecast = checks.cash_needed_by
    ? marketingCashForecast(workspace, estimate, checks.cash_need_amount === null ? null : Math.round(checks.cash_need_amount * 100), checks.cash_needed_by, today) : null
  const ledger = settlementSummary(workspace, estimate, today)
  const contracts = workspace.grain_contracts.filter(row => sameScope(row, estimate))
  const actual = new Map<string, number>()
  let undated = 0
  for (const row of [...contracts, ...ledger.direct]) {
    if (!row.sale_date) { undated += row.bushels; continue }
    const month = row.sale_date.slice(0, 7) + '-01'
    actual.set(month, (actual.get(month) ?? 0) + row.bushels)
  }
  const byMonth = new Map(targets.map(row => [row.target_month, row]))
  const months = [...new Set([...byMonth.keys(), ...actual.keys()])].sort()
  const totalPlanned = targets.reduce((sum, row) => sum + row.target_pct_of_production, 0)
  const planned = (pct: number) => quantity.format(position.productionBushels * pct / 100) + ' bu'
  const scheduled = targets.flatMap(row => {
    const date = checks.timing_by_month[row.target_month]?.payment_date
    return date ? [{ date, percent: row.target_pct_of_production, price: row.target_price }] : []
  })
  const dates = [...new Set(scheduled.map(row => row.date))].sort()
  return (
    <div className="season-marketing-summary-content">
      <div className="season-marketing-summary-heading"><div>
        <h3>{scopeLabel(workspace, estimate)}</h3>
        <p>{budgetName} · {formatFarmDate(today)}</p>
      </div><button type="button" className="secondary-action season-print" onClick={() => window.print()}>Print summary</button></div>
      <p>{quantity.format(position.productionBushels)} bu on {quantity.format(position.acres)} acres · {quantity.format(position.committedBushels)} committed · {quantity.format(position.pricedBushels)} priced · {quantity.format(position.unpricedBushels)} unpriced</p>
      {position.shortfallBushels > 0 && <strong>Commitments exceed production by {quantity.format(position.shortfallBushels)} bu.</strong>}
      <dl className="season-marketing-summary-totals">
        <div><dt>Planned</dt><dd>{quantity.format(totalPlanned)}% · {planned(totalPlanned)}</dd></div>
        <div><dt>Paid and recorded</dt><dd>{paid === null ? 'Not available' : dollars.format(paid / 100)}</dd></div>
        <div><dt>Projected profit at {grainBidFormat.format(position.budgetBid)}/bu budget bid</dt><dd>{position.projectedProfitTotal === null ? '—' : dollars.format(position.projectedProfitTotal)}</dd></div>
      </dl>
      {position.goalBid !== null && position.breakevenBid !== null && <p>On unpriced grain · {grainBidFormat.format(position.breakevenBid)}/bu to break even · {grainBidFormat.format(position.goalBid)}/bu for {dollars.format(position.profitGoalPerAcre)}/ac</p>}
      {months.length ? <table>
        <caption>Saved targets and sales by sale month</caption>
        <thead><tr><th scope="col">Month</th><th scope="col">Plan</th><th scope="col">Sales</th><th scope="col">Target</th></tr></thead>
        <tbody>{months.map(month => {
          const row = byMonth.get(month)
          const sold = actual.get(month)
          return <tr key={month}>
            <th scope="row">{monthName(month)}</th>
            <td>{row ? <>{planned(row.target_pct_of_production)}<small>{quantity.format(row.target_pct_of_production)}%</small></> : '—'}</td>
            <td>{sold ? quantity.format(sold) + ' bu' : '—'}</td>
            <td>{row?.target_price != null ? grainBidFormat.format(row.target_price) + '/bu' : '—'}</td>
          </tr>
        })}</tbody>
      </table> : <p>No monthly targets or dated sales recorded.</p>}
      {undated > 0 && <p>{quantity.format(undated)} bu in signed contracts have no sale date.</p>}
      <section className="season-marketing-receipts">
        <h4>Cash plan</h4>
        {checks.cash_needed_by &&
          <>
            <p>Deadline {formatFarmDate(checks.cash_needed_by)}{checks.cash_need_amount === null ? ' · No amount set' : ' · Goal ' + dollars.format(checks.cash_need_amount)}</p>
            <p>Received by deadline: {cashForecast?.receivedCents === null || !cashForecast ? 'unavailable' : dollars.format(cashForecast.receivedCents / 100)}</p>
            <p>Confirmed settlement due by deadline: {cashForecast?.confirmedDueCents === null || !cashForecast ? 'unavailable' : dollars.format(cashForecast.confirmedDueCents / 100)}.</p>
            {cashForecast?.overdueCents != null && cashForecast.overdueCents > 0 && <p>Past due, not counted: {dollars.format(cashForecast.overdueCents / 100)}.</p>}
            {cashForecast?.uncoveredCents !== null && cashForecast && <>
              <p>Still uncovered: {dollars.format(cashForecast.uncoveredCents / 100)}.</p>
              {cashForecast.uncoveredCents > 0 && position.expectedBudgetPrice > 0 && <p>
                At the {dollars.format(position.expectedBudgetPrice)}/bu budget net price, about {quantity.format(Math.ceil(cashForecast.uncoveredCents / 100 / position.expectedBudgetPrice))} more bu are needed.
                {Math.max(0, position.productionBushels - position.committedBushels - pendingFirmOfferBushels(workspace, estimate)) < Math.ceil(cashForecast.uncoveredCents / 100 / position.expectedBudgetPrice) && ' That exceeds bushels left after contracts and open offers.'}
              </p>}
            </>}
          </>}
        <h4>Hypothetical proceeds at saved targets</h4>
        {dates.map(date => {
          const proceeds = planShare(position.productionBushels, position.acres, position.costPerAcre,
            position.deliveryCostPerBushel, scheduled.filter(row => row.date === date))
          return <p key={date}>{formatFarmDate(date)} · {proceeds ? dollars.format(proceeds.netProceeds) + ' after hauling' : 'Check target prices'}</p>
        })}
        <p>{dates.length ? 'Target sales and delivery estimates, separate from confirmed settlements.'
          : 'Add delivery and payment dates to estimate cash receipts.'}</p>
      </section>
    </div>
  )
}
