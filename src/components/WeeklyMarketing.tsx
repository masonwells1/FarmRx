import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { CurrentMarketingPosition } from '../data/currentMarketingPosition'
import type { GrainWorkspace, ProductionEstimate } from '../data/grain'
import { weeklyMarketingActions, type WeeklyAction } from '../data/weeklyMarketing'

export function WeeklyMarketing({ workspace, estimate, position, budgetId }: {
  workspace: GrainWorkspace
  estimate: ProductionEstimate
  position: CurrentMarketingPosition
  budgetId?: string
}) {
  // Today already refreshes every minute. Age out a quote on a plan left open, too.
  const [, tick] = useState(0)
  useEffect(() => {
    if (budgetId) return
    const timer = setInterval(() => tick(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [budgetId])
  const [first, ...rest] = weeklyMarketingActions(workspace, estimate, position, new Date())
  function item({ kind, title, detail, deliveryMonth }: WeeklyAction, index: number) {
    const path = kind === 'settlements' ? 'contracts' : kind === 'bid' ? 'storage' : kind
    const link = kind === 'bid' ? 'Record bid' : kind === 'contracts' ? 'Contracts' : kind === 'settlements' ? 'Settlements' : kind === 'offers' ? 'Firm offers' : null
    return <li key={index}>
      <strong>{title}</strong>
      <span>{detail}</span>
      {link && <Link to={'/grain/' + path} state={{ kind: 'grain-view', estimateId: estimate.id, year: estimate.crop_year, section: kind, deliveryMonth }}>{link}</Link>}
    </li>
  }
  return <section className="weekly-marketing" aria-label="Marketing this week">
    <h3>Marketing this week</h3>
    {first ? <ul>{item(first, 0)}{!budgetId && rest.map((row, i) => item(row, i + 1))}</ul>
      : <span>{position.unpricedBushels === 0 ? 'All grain priced.' : 'No open targets or deadlines this week.'}</span>}
    {budgetId && rest.length > 0 && <details key={estimate.id}>
      <summary>{rest.length} more {rest.length === 1 ? 'item' : 'items'}</summary>
      <ul>{rest.map(item)}</ul>
    </details>}
    {budgetId && <Link className="secondary-action" to="/grain/plan" state={{ kind: 'budget-plan', budgetId, fromToday: true }}>Review marketing plan</Link>}
  </section>
}
