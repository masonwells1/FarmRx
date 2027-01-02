import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useFarmAccess } from '../auth/FarmAccessContext'
import { canAccessFarmModule } from '../auth/farmContext'
import { grainServices } from '../data'
import { hasBundledNonLandCosts, isIncompleteBudget, isNonLandBundle } from '../data/budgetInputCosts'
import { cropResult, elevatorPrice, productionCost, targetBid, type PricedCrop, type ProfitUnit } from '../data/cropTargets'
import { sameScope, type ProductionEstimate, type GrainWorkspace } from '../data/grain'
import { calculateCurrentMarketingPosition, type CurrentMarketingPosition } from '../data/currentMarketingPosition'
import { inputAmount } from '../data/decimal'
import { MarketingPositionSummary } from './MarketingPositionSummary'
import { withElevatorCost, type ElevatorCost } from '../data/elevatorCosts'
import { marketingBudget, missingMarketingCosts } from '../data/marketingBudget'
import type { BudgetCostLine, CropBudget, ProfitabilityWorkspace } from '../data/profitability'
import { breakevenCellKeys } from '../data/profitabilityCalculations'
import { confirmDialog } from './ConfirmDialog'

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const amount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 })
const show = (n: number) => usd.format(n)
const views = { price: 'Price × yield', cost: 'Cost × yield', goals: 'Profit targets', crops: 'Compare crops', sales: 'Including priced grain' }
type Chart = keyof typeof views

type Props = {
  workspace: ProfitabilityWorkspace
  budget: CropBudget
  lines: BudgetCostLine[]
  acres: number
  prices: number[]
  yields: number[]
  guarantee: number | null
  onSave?: (goal: number, delivery: number, activeId: string | null) => Promise<boolean>
  children: ReactNode
}

type CurrentCrop = PricedCrop & { estimate: ProductionEstimate; bushels: number; actual: boolean; summary: CurrentMarketingPosition; grain: GrainWorkspace }

function usePricedCrop(budget: CropBudget, costLines: BudgetCostLine[], enabled: boolean) {
  const { profile } = useFarmAccess()
  const [result, setResult] = useState<CurrentCrop | string>('Checking Grain…')
  useEffect(() => {
    if (!enabled || profile.farmId !== budget.farm_id || !canAccessFarmModule(profile, 'grain')) return
    let current = true
    setResult('Checking Grain…')
    async function load(): Promise<CurrentCrop | string> {
      const snapshot = await grainServices.grainRepository.getSnapshot?.(profile.operationContext)
      if (snapshot?.source !== 'live' || snapshot.data.fields.farm.id !== budget.farm_id) return 'Connect to check current grain sales.'
      const grain = snapshot.data
      const estimate = grain.production_estimates.find(e => sameScope(e, budget))
      if (!estimate?.planted_acres) return 'Enter planted acres for this crop in Grain first.'
      const contracts = grain.grain_contracts.filter(c => sameScope(c, budget))
      if (contracts.some(c => c.landlord_share_pct)) return 'Check ownership in Grain before comparing sales. This chart assumes your full share.'
      const summary = calculateCurrentMarketingPosition({ workspace: grain, scope: budget, budget, costLines })
      if (!summary) return 'Check production in Grain and your budget costs before comparing prices.'
      return {
        estimate, summary, grain, bushels: summary.productionBushels, actual: summary.actual, acres: summary.acres,
        priced: summary.pricedBushels, committed: summary.committedBushels, revenue: summary.pricedRevenue,
        deductionsCents: summary.deductionsCents, deliveryCostAdjustmentCents: summary.deliveryCostAdjustmentCents,
      }
    }
    void load().then(value => { if (current) setResult(value) }).catch(() => { if (current) setResult('Grain unavailable. Reopen this chart to retry.') })
    return () => { current = false }
  }, [enabled, profile, costLines, budget])
  const acceptElevatorCost = (saved: ElevatorCost) => setResult(current => typeof current === 'string' || current.grain.fields.farm.id !== saved.farm_id
    ? current : { ...current, grain: withElevatorCost(current.grain, saved) })
  return { result, acceptElevatorCost }
}

export function CropTargets({ workspace, budget, lines, acres, prices, yields, guarantee, onSave, children }: Props) {
  const { profile } = useFarmAccess()
  const [goalText, setGoal] = useState(String(budget.marketing_active ? budget.profit_goal_per_acre ?? 0 : 50))
  const [deliveryText, setDelivery] = useState(String(budget.delivery_cost_per_bushel ?? 0))
  const [cashText, setCash] = useState('')
  const [chosenView, setView] = useState<Chart | null>(null)
  const [display, setDisplay] = useState<ProfitUnit>('ac')
  const [picked, pick] = useState<{ price: number; yield: number; cost: number } | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const active = workspace.budgets.find(b => b.marketing_active && sameScope(b, budget))
  const selected = marketingBudget(workspace, budget)?.id === budget.id
  const canSeeGrain = profile.farmId === budget.farm_id && canAccessFarmModule(profile,'grain')
  const { result: position, acceptElevatorCost } = usePricedCrop(budget, workspace.cost_lines, selected && canSeeGrain && (budget.marketing_active === true || chosenView === 'sales'))
  const includeSales = selected && canSeeGrain && typeof position !== 'string' && (position.committed > 0 || position.actual || position.bushels !== position.acres * budget.expected_yield_per_acre)
  const view = chosenView ?? (includeSales ? 'sales' : 'price')
  const cost = productionCost(lines)
  const missingCosts = missingMarketingCosts(lines)
  const expected = budget.expected_yield_per_acre
  const goal = inputAmount(goalText, 2, 999999)
  const delivery = inputAmount(deliveryText, 4, 1000)
  const price = elevatorPrice(budget.expected_price_per_bushel, delivery ?? 0)
  const cash = inputAmount(cashText, 2, 999999)
  const cropName = (b: CropBudget) => workspace.fields.commodities.find(c => c.id === b.commodity_id)?.name ?? b.commodity_id
  const entity = budget.enterprise_label ?? workspace.fields.entities.find(e => e.id === budget.operating_entity_id)?.name ?? 'Whole farm'
  let sales = view === 'sales' && selected && canSeeGrain && typeof position !== 'string' ? position : undefined
  if (sales && delivery !== null && delivery !== sales.summary.deliveryCostPerBushel) {
    // Rebase recorded costs once for the whole matrix, using the same grain and settlements as the saved budget.
    const preview = calculateCurrentMarketingPosition({ workspace: sales.grain, scope: budget,
      budget: { ...budget, delivery_cost_per_bushel: delivery }, costLines: workspace.cost_lines })
    sales = preview ? { ...sales, deliveryCostAdjustmentCents: preview.deliveryCostAdjustmentCents } : undefined
  }
  const area = sales?.acres ?? acres
  const unit = display === 'total' && !area ? 'ac' : display
  const saved = active?.id === budget.id && goal === budget.profit_goal_per_acre && delivery === budget.delivery_cost_per_bushel
  const current = view === 'price' || view === 'sales'
  const [operatingSelection, setOperatingSelection] = useState<string[] | null>(null)
  const variable = lines.filter(l => operatingSelection ? operatingSelection.includes(l.id)
    : !['land','equipment_depreciation','labor'].includes(l.category) && !/depreciation/i.test(l.name) && !isNonLandBundle(l))
  const compared = workspace.budgets.filter(b => !isIncompleteBudget(b) && b.crop_year === budget.crop_year && b.farm_id === budget.farm_id
    && b.operating_entity_id === budget.operating_entity_id && b.enterprise_label === budget.enterprise_label)
  const edit = <Link to={'/profitability/budgets?budget=' + budget.id} className="text-action">Edit budget</Link>
  if (!cost) return <section className="profitability-card crop-targets" id="targets"><h2>{budget.name} · Add your costs</h2>
    <p>Enter production costs before calculating a price target.</p>{edit}</section>

  const valid = goal !== null && delivery !== null
  const bid = (y: number, g: number) => targetBid(cost, y, g, delivery ?? 0)
  const costSteps = [-50,-25,0,25,50].map(d => (Math.round(cost * 10000) + d * 10000) / 10000).filter(c => c >= 0)
  const columns = view === 'cost' ? costSteps : prices.map(net => elevatorPrice(net, delivery ?? 0))
  const activeYield = sales ? sales.bushels / sales.acres : expected
  const measure = (y: number) => sales && y === activeYield ? { bushels: sales.bushels } : y
  const scenarioYields = sales ? [...new Set([...yields, activeYield])].sort((a,b) => b-a) : yields.slice().reverse()
  const rows = scenarioYields.map(y => ({
    y, cells: columns.map(n => {
      const c = view === 'cost' ? n : cost
      const p = view === 'cost' ? price : n
      return { p, c, result: valid ? cropResult(c, measure(y), p, delivery, goal, area, unit, sales) : null }
    }),
  }))
  const matrix = rows.flatMap(({ y, cells }) => cells.flatMap(({ p, result }) =>
    result ? [{ price: p, yield: y, profit: result.value }] : []))
  const zeroes = matrix.some(c => c.profit <= 0) && matrix.some(c => c.profit >= 0) ? breakevenCellKeys(matrix) : new Set()
  const point = picked ?? { price, yield: activeYield, cost }
  const detail = valid ? cropResult(point.cost, measure(point.yield), point.price, delivery, goal, area, unit, sales) : null
  const label = unit === 'total' ? 'total' : 'per ' + (unit === 'ac' ? 'acre' : 'bushel')
  const save = async () => {
    if (!valid || saving || !onSave) return
    if (missingCosts.length && !await confirmDialog({
      title: 'Review your costs before setting a price target',
      body: `${hasBundledNonLandCosts(lines) ? 'This budget includes a published non-land cost bundle. Do not add typical cost lines on top of it. ' : ''}I don’t see ${missingCosts.map(category => category.replaceAll('_', ' ')).join(', ')} in this budget. If ${show(cost)}/ac is your complete cost, use it as your all-in total. Otherwise, return and add your costs first.`,
      confirmLabel: `Use ${show(cost)}/ac total`,
      cancelLabel: 'Review costs',
      destructive: false,
    })) return
    setSaving(true)
    setSaveFailed(false)
    try {
      setSaveFailed(!await onSave(goal, delivery, active?.id ?? null))
    } finally { setSaving(false) }
  }
  return <section id="targets" className="profitability-card crop-targets" aria-labelledby="target-title">
    <div className="section-heading">
      <div><span className="eyebrow">{budget.crop_year} · {cropName(budget)} · {entity}</span>
        <h2 id="target-title">{budget.name} · Price targets</h2>
        <p>{show(cost)}/ac at {amount.format(expected)} bu/ac · {edit}</p></div>
    </div>
    {saved && selected && canSeeGrain && (typeof position === 'string'
      ? <p role="status">{position}</p> : <MarketingPositionSummary repository={grainServices.grainRepository} key={position.estimate.id} estimate={position.estimate} position={position.summary} workspace={position.grain} onCostSaved={acceptElevatorCost} />)}
    <div className="target-inputs">
      <label>Profit goal ($/ac)<input inputMode="decimal" value={goalText} disabled={saving} onChange={e => setGoal(e.target.value)} /></label>
      <label>Extra hauling &amp; fees ($/bu)<input inputMode="decimal" value={deliveryText} disabled={saving} onChange={e => { setDelivery(e.target.value); pick(null) }} /></label>
    </div>
    <p>Only add costs missing from the budget. Targets round up to the next cent when needed.</p>
    {saved && missingCosts.length > 0 ? <strong>Check that {show(cost)}/ac covers all costs. Some categories have no separate entry.</strong>
      : !lines.some(l => l.category === 'land') && <strong>No separate land cost. Check that your total covers land.</strong>}
    {!valid ? <p role="alert">Enter a goal from $0 to $999,999 with up to two decimals and fees from $0 to $1,000 with up to four decimals.</p> : <>
      {saved && canSeeGrain && <strong>Original budget at {amount.format(expected)} bu/ac, before sales</strong>}
      <dl className="target-prices" aria-live="polite">
        <div><dt>Net breakeven</dt><dd>{show(targetBid(cost, expected, 0, 0))}/bu</dd></div>
        <div><dt>Net price for goal</dt><dd>{show(targetBid(cost, expected, goal, 0))}/bu</dd></div>
        <div><dt>Elevator bid for goal</dt><dd>{show(bid(expected, goal))}/bu</dd></div>
      </dl>
      <div className="target-actions">
        {saved ? <strong>Marketing budget · Saved</strong> : <>
          {active && active.id !== budget.id ? <span>Switching from {active.name} leaves existing targets unchanged.</span>
            : <span>{selected ? 'Preview · Save to use this goal in Grain.' : 'Choose one budget for this crop and year.'}</span>}
          {workspace.capabilities?.marketing_budget_settings === false
            ? <p>Marketing settings are unavailable. You can still preview prices.</p>
            : onSave && <button className="primary-action" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : active?.id === budget.id ? 'Save changes' : 'Use for marketing'}</button>}
        </>}
        {saveFailed && <p role="alert">Couldn’t confirm this marketing budget. Check your connection and refresh before trying again.</p>}
        {saved && canSeeGrain && <Link className="primary-action" to="/grain/plan" state={{ kind: 'budget-plan', budgetId: budget.id }}>Build my marketing plan</Link>}
      </div>
      <div className="target-inputs">
        <label>Explore<select value={view} onChange={e => {setView(e.target.value as Chart); pick(null)}}>
          {Object.entries(views).filter(([id]) => id !== 'sales' || canSeeGrain).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>Profit shown<select value={unit} onChange={e => setDisplay(e.target.value as ProfitUnit)}>
          <option value="ac">Per acre</option><option value="bu">Per bushel</option>
          <option value="total" disabled={!area}>{area ? 'Total on ' + amount.format(area) + ' acres' : 'Total · add acres first'}</option>
        </select></label>
      </div>
      {includeSales && current && <button type="button" className="secondary-action" onClick={() => { setView(view === 'sales' ? 'price' : 'sales'); pick(null) }}>
        {view === 'sales' ? 'Compare original budget' : 'Include current grain'}
      </button>}
      {view === 'goals' ? <>
        <div className="table-scroll"><table><thead><tr><th>Profit {label}</th><th>Net $/bu</th><th>Elevator $/bu</th></tr></thead>
          <tbody>{Array.from(new Set([0,25,50,100,150,goal])).sort((a,b) => a-b).map(g => <tr key={g}>
            <th>{!g ? 'Break even' : unit === 'bu' ? <>≈${amount.format(g / expected)}/bu · {show(g)}/ac</> : show(unit === 'total' ? g * area : g)}{g === goal && ' · Goal'}</th>
            <td>{show(targetBid(cost,expected,g,0))}</td><td>{show(bid(expected,g))}</td></tr>)}</tbody></table></div>
        <details>
          <summary>Operating breakeven · {variable.length ? show(targetBid(productionCost(variable),expected,0,0)) + '/bu net' : 'Choose expenses'}</summary>
          <p>Check which expenses vary with this crop. This preview leaves the full budget unchanged. Split out grouped costs before including them.</p>
          {lines.map(line => <label key={line.id} className="operating-line">
            <input type="checkbox" checked={variable.includes(line)} onChange={e => {
              const ids = variable.map(l => l.id)
              setOperatingSelection(e.target.checked ? [...ids, line.id] : ids.filter(id => id !== line.id))
            }} />
            {line.name} · {show(line.amount_per_acre)}/ac
          </label>)}
        </details>
        <label>Cash obligations after other income ($/ac, preview only)<input inputMode="decimal" value={cashText} onChange={e => setCash(e.target.value)}/></label>
        {cashText && <p role="status">{cash === null ? 'Enter a non-negative amount in dollars and cents.' : 'Cash needed at the elevator · ' + show(targetBid(cash,expected,0,delivery)) + '/bu'}</p>}
      </> : view === 'crops' ? <>
        <p>Compare {budget.crop_year} budgets on {unit === 'total' ? amount.format(area) + ' acres' : 'their own expected yields'}. Each uses its own expected price and land cost.</p>
        <div className="table-scroll"><table><thead><tr><th>Crop and budget</th><th>Yield</th><th>Bid</th><th>Profit {label}</th><th>Bid for {show(goal)}/ac</th></tr></thead>
          <tbody>{compared.map(b => {
            const c = productionCost(workspace.cost_lines.filter(l => l.budget_id === b.id))
            const extra = b.id === budget.id ? delivery : b.delivery_cost_per_bushel ?? 0
            const marketPrice = elevatorPrice(b.expected_price_per_bushel, extra)
            const result = c ? cropResult(c,b.expected_yield_per_acre,marketPrice,extra,goal,area,unit) : null
            return <tr key={b.id}><th>{cropName(b)} · {b.name}</th><td>{amount.format(b.expected_yield_per_acre)}</td>
              <td>{show(marketPrice)}</td><td>{result ? show(result.value) : 'Add costs'}</td>
              <td>{result?.goalBid == null ? '—' : show(result.goalBid)}</td></tr>
          })}</tbody></table></div>
      </> : view === 'sales' && !sales ? <p role="status">{!selected ? 'Use this budget for marketing to include sales.' : typeof position === 'string' ? position : 'Grain unavailable.'}</p> : <>
        {sales && <p><strong>{sales.actual ? 'Actual harvest' : 'Expected crop'} · {amount.format(sales.bushels)} bu. </strong>{amount.format(sales.priced)} bu priced · {amount.format(sales.committed)} bu committed on {amount.format(area)} Grain acres. Each bid models the average on all bushels without a final price, including open contracts. Includes recorded fees and deductions. Priced sales keep their recorded hauling costs. Other bushels use the budget rate.</p>}
        {sales && sales.committed - sales.bushels > 0.000001 && <p role="alert">Short crop · {amount.format(sales.committed - sales.bushels)} bu short of commitments. Other yields are scenarios only.</p>}
        <h3>{view === 'cost' ? 'Profit at ' + show(price) + '/bu by production cost' : 'Profit at each price and yield'}</h3>
        <p>Fixed costs per acre · {view === 'cost' ? 'Costs in $/ac' : 'Elevator bids in $/bu, including extra hauling and fees'} · Tap a square to check your spending limit. {current && zeroes.size > 0 && 'Underlines show where profit crosses zero.'}</p>
        <div className="target-key"><span>Loss</span><span>Below goal</span><span>Goal met</span></div>
        <div className="matrix-scroll" role="region" aria-label="Profit scenarios" tabIndex={0}>
          <table className="profit-matrix"><thead><tr><th>bu/ac</th>
            {columns.map(n => <th key={n}>{n === Number(n.toFixed(2)) ? show(n) : '$' + amount.format(n)}</th>)}
            {current && <th>Goal bid</th>}</tr></thead>
            <tbody>{rows.map(({y,cells}) => <tr key={y}><th scope="row">{amount.format(y)}{sales && y === activeYield && (sales.actual ? ' actual' : ' est.')}</th>
              {cells.map(({p,c,result}) => {
                const below = !sales && guarantee !== null && (p - delivery) * y < guarantee
                const chosen = point.price === p && point.yield === y && point.cost === c
                return <td key={view === 'cost' ? c : p} className={below ? 'below-insurance-floor' : ''}>
                  {result ? <button type="button" aria-pressed={chosen}
                    className={[chosen ? 'active-cell' : '',current && zeroes.has(p + '|' + y) ? 'breakeven-cell' : ''].join(' ')}
                    data-status={result.status}
                    onClick={() => pick({price:p,yield:y,cost:c})}
                    aria-label={amount.format(y) + ' bu/ac, ' + show(p) + '/bu, ' + show(c) + '/ac cost. ' + result.status + ', ' + show(result.value) + ' ' + label + (below ? ', below insurance estimate' : '')}>
                    {show(result.value)}
                  </button> : 'Short crop'}
                </td>
              })}
              {current && <td>{cells[0]?.result?.goalBid == null ? '—' : show(cells[0].result.goalBid)}</td>}
            </tr>)}</tbody></table>
        </div>
        <p className="matrix-answer" aria-live="polite">{detail
          ? <>{amount.format(point.yield)} bu/ac at {show(point.price)}/bu · {detail.status} · {show(detail.value)} {label}. {detail.maxCost !== null ? 'Spend up to ' + show(detail.maxCost) + '/ac for this goal.' : 'Revenue falls short of your goal before expenses.'}</>
          : 'Short crop · Commitments exceed production. Check delivery obligations before pricing more.'}</p>
        {!sales && guarantee !== null && <p className="matrix-insurance-legend">Inset outlines flag revenue below your insurance estimate before costs. Your actual policy minimum may differ.</p>}
        <details><summary>Adjust price and yield ranges</summary>{children}</details>
      </>}
    </>}
  </section>
}
