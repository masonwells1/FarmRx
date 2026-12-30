import { farmCalendarDate } from '../data/farmDates'
import { grainBidFormat, sameScope, type GrainWorkspace, type ProductionEstimate } from '../data/grain'
import { planShare } from '../data/cropTargets'
import type { CurrentMarketingPosition } from '../data/currentMarketingPosition'
import { settlementSummary } from '../data/settlementSummary'
import './SeasonMarketingSummary.css'

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 })
const monthName = (date: string) => new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
const dateName = (date: string) => new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

export function SeasonMarketingSummary({ workspace, estimate, position, budgetName }: {
  workspace: GrainWorkspace
  estimate: ProductionEstimate
  position: CurrentMarketingPosition
  budgetName: string
}) {
  const targets = workspace.marketing_plan_targets.filter(row => sameScope(row, estimate)).sort((a, b) => a.target_month.localeCompare(b.target_month))
  const settings = workspace.marketing_plan_settings?.find(row => sameScope(row, estimate))
  const today = farmCalendarDate(new Date(), workspace.fields.farm.time_zone)
  const ledger = settlementSummary(workspace, estimate, today)
  const actual = new Map<string, number>()
  for (const row of workspace.grain_contracts.filter(row => sameScope(row, estimate))) {
    if (row.sale_date) actual.set(row.sale_date, (actual.get(row.sale_date) ?? 0) + row.bushels)
  }
  for (const row of ledger.direct) actual.set(row.sale_date, (actual.get(row.sale_date) ?? 0) + row.bushels)
  const undated = workspace.grain_contracts.filter(row => sameScope(row, estimate) && !row.sale_date).reduce((sum, row) => sum + row.bushels, 0)
  const targetMonths = new Map(targets.map(row => [row.target_month.slice(0, 7), row]))
  const outsidePlan = [...actual].filter(([date]) => !targetMonths.has(date.slice(0, 7)))
  const receipts = targets.flatMap(row => {
    const timing = settings?.timing_by_month[row.target_month]
    if (!timing?.payment_date || row.target_price === null) return []
    const amount = planShare(position.productionBushels, 1, 0, position.deliveryCostPerBushel,
      [{ percent: row.target_pct_of_production, price: row.target_price }])?.netProceeds
    return amount === null || amount === undefined ? [] : [{ month: row.target_month, date: timing.payment_date, amount }]
  })
  const totalPlanned = targets.reduce((sum, row) => sum + row.target_pct_of_production, 0)
  return <details className="season-marketing-summary">
    <summary>Season summary</summary>
    <div className="season-marketing-summary-content">
      <div className="season-marketing-summary-heading"><div>
        <h3>{budgetName.includes(String(estimate.crop_year)) ? budgetName : `${estimate.crop_year} ${budgetName}`}</h3>
        <p>{whole.format(position.unpricedBushels)} bu remaining unpriced · {whole.format(position.committedBushels)} committed · {whole.format(position.pricedBushels)} priced</p>
      </div><button type="button" className="secondary-action season-print" onClick={() => window.print()}>Print summary</button></div>
      <dl className="season-marketing-summary-totals">
        <div><dt>Planned</dt><dd>{totalPlanned.toFixed(1)}% · {whole.format(position.productionBushels * totalPlanned / 100)} bu</dd></div>
        <div><dt>Paid and recorded</dt><dd>{workspace.capabilities?.grain_settlements ? dollars.format(ledger.paidCents / 100) : 'Not available'}</dd></div>
        <div><dt>Projected profit at {grainBidFormat.format(position.budgetBid)}/bu budget bid</dt><dd>{position.projectedProfitTotal === null ? '—' : dollars.format(position.projectedProfitTotal)}</dd></div>
      </dl>
      <table>
        <caption>Monthly plan and recorded sales by sale date</caption>
        <thead><tr><th scope="col">Month</th><th scope="col">Plan</th><th scope="col">Sales</th><th scope="col">Cash target</th></tr></thead>
        <tbody>{targets.map(row => {
          const prefix = row.target_month.slice(0, 7)
          const dates = [...actual].filter(([date]) => date.slice(0, 7) === prefix)
          const actualBushels = dates.reduce((sum, [, bushels]) => sum + bushels, 0)
          return <tr key={row.id}>
            <th scope="row">{monthName(row.target_month)}</th>
            <td>{row.target_pct_of_production.toFixed(1)}% · {whole.format(position.productionBushels * row.target_pct_of_production / 100)} bu</td>
            <td>{actualBushels ? <>{whole.format(actualBushels)} bu<small>{dates.map(([date]) => dateName(date)).join(', ')}</small></> : '—'}</td>
            <td>{row.target_price === null ? 'Not set' : grainBidFormat.format(row.target_price) + '/bu'}</td>
          </tr>
        })}</tbody>
      </table>
      {(outsidePlan.length > 0 || undated > 0) && <section className="season-marketing-unplanned" aria-label="Sales outside monthly targets or without dates">
        {outsidePlan.length > 0 && <><h4>Recorded sales outside monthly targets</h4>
          <ul>{outsidePlan.map(([date, bushels]) => <li key={date}>{dateName(date)} · {whole.format(bushels)} bu sold</li>)}</ul></>}
        {undated > 0 && <p>{whole.format(undated)} bu in signed contracts have no sale date.</p>}
      </section>}
      <section className="season-marketing-receipts" aria-label="Potential proceeds from scheduled deliveries">
        <h4>Potential proceeds from scheduled deliveries</h4>
        {receipts.length ? <ul>{receipts.map(row => <li key={row.month}>{monthName(row.month)} target · payment {dateName(row.date)} · {dollars.format(row.amount)} at saved target price</li>)}</ul>
          : <p>No saved payment dates and prices to estimate. A price target alone is not a payment.</p>}
      </section>
    </div>
  </details>
}

