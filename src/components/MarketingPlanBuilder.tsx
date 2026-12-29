import { useEffect, useState, useRef } from 'react'
import type { CropBudget, BudgetCostLine } from '../data/profitability'
import type { GrainServices, GrainWorkspace, PositionScope } from '../data/grain'
import { sameScope } from '../data/grain'
import type { MarketingPlanTarget } from '../data/grain'
import { directSaleBushels } from '../data/settlementSummary'
import { marketingBudget } from '../data/marketingBudget'
import { productionCost, targetBid } from '../data/cropTargets'
import { Link } from 'react-router'
import { createSubmitLock } from '../lib/submitLock'
import { marketingPercentFromBushels, marketingTargetDate, plannedBeforeHarvest } from '../data/grainMarketingPlan'
import { farmerError } from '../lib/farmerErrors'
import { confirmDialog } from './ConfirmDialog'

type Strategy = 'balanced' | 'harvest' | 'storage'
type PlanMonth = { month: number; yearOffset: number; percent: number }
const strategies: Record<Strategy, { name: string; total: number; months: PlanMonth[] }> = {
  balanced: { name: 'Spread sales', total: 60, months: [{ month: 3, yearOffset: 0, percent: 10 }, { month: 5, yearOffset: 0, percent: 10 }, { month: 7, yearOffset: 0, percent: 10 }, { month: 9, yearOffset: 0, percent: 15 }, { month: 11, yearOffset: 0, percent: 15 }] },
  harvest: { name: 'More at harvest', total: 65, months: [{ month: 6, yearOffset: 0, percent: 8 }, { month: 8, yearOffset: 0, percent: 12 }, { month: 9, yearOffset: 0, percent: 25 }, { month: 10, yearOffset: 0, percent: 20 }] },
  storage: { name: 'More after harvest', total: 70, months: [{ month: 5, yearOffset: 0, percent: 10 }, { month: 8, yearOffset: 0, percent: 10 }, { month: 11, yearOffset: 0, percent: 10 }, { month: 1, yearOffset: 1, percent: 20 }, { month: 3, yearOffset: 1, percent: 20 }] },
}

type BudgetData = { budget: CropBudget; costLines: BudgetCostLine[] } | null

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

export function MarketingPlanBuilder({
  workspace,
  services,
  scope,
  budgetId,
  saleLimit,
  onSaved,
}: {
  workspace: GrainWorkspace
  services: GrainServices
  scope: PositionScope
  budgetId?: string | null
  saleLimit: number | null
  onSaved: () => Promise<void>
}) {
  const [budgetData, setBudgetData] = useState<BudgetData>(null)
  const lock = useRef(createSubmitLock())
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [strategy, setStrategy] = useState<Strategy>('balanced')
  const [harvestMonth, setHarvestMonth] = useState('')
  const [preHarvestLimit, setPreHarvestLimit] = useState('')
  const [deliveryLocation, setDeliveryLocation] = useState('')
  const [expiry, setExpiry] = useState('')
  const [futuresInput, setFuturesInput] = useState('')
  const [basisInput, setBasisInput] = useState('')
  const [amountMode, setAmountMode] = useState<'percent' | 'bushels'>('percent')
  const [editedMonths, setEditedMonths] = useState<Record<string, { amount?: string; price?: string }>>({})
  const [storageCapacity, setStorageCapacity] = useState('')
  const [cashNeededBy, setCashNeededBy] = useState('')
  const [cashNeedAmount, setCashNeedAmount] = useState('')
  const [formError, setFormError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadError('')
    void services.profitabilityRepository.getWorkspace().then((data) => {
      if (!active) return
      const selected = marketingBudget(data, scope)
      if (!selected?.marketing_active) setLoadError('Choose one active crop budget for this crop before setting marketing targets.')
      else if (budgetId && selected.id !== budgetId) setLoadError('The linked budget is no longer the active marketing budget for this crop. Review the active budget first.')
      else setBudgetData({ budget: selected, costLines: data.cost_lines.filter(line => line.budget_id === selected.id) })
      setLoading(false)
    }).catch(() => {
      if (!active) return
      setLoadError('Farm Rx could not load this crop budget. Check your connection and try again.')
      setLoading(false)
    })
    return () => { active = false }
  }, [budgetId, scope.farm_id, scope.crop_year, scope.commodity_id, scope.operating_entity_id, scope.enterprise_label, services])

  if (loading) return <section className="grain-section marketing-plan-builder"><h2>Plan from budget</h2><p>Loading your crop budget…</p></section>
  if (loadError || !budgetData) return <section className="grain-section marketing-plan-builder"><h2>Plan from budget</h2><p>{loadError} <Link to="/profitability">Open Profitability</Link></p></section>

  const { budget, costLines } = budgetData
  const total = productionCost(costLines)
  const goal = budget.profit_goal_per_acre ?? 0
  const delivery = budget.delivery_cost_per_bushel ?? 0
  let budgetPrice: number | null = null
  let priceError = ''
  if (total <= 0) priceError = 'Add production costs to this budget before setting a marketing price.'
  else {
    try { budgetPrice = targetBid(total, budget.expected_yield_per_acre, goal, delivery) }
    catch (error) { priceError = error instanceof Error ? error.message : 'The budget price could not be calculated.' }
  }
  const futures = futuresInput.trim() === '' ? null : Number(futuresInput)
  const basis = basisInput.trim() === '' ? null : Number(basisInput)
  const invalidComponents = (futures !== null && (!Number.isFinite(futures) || futures < 0)) || (basis !== null && !Number.isFinite(basis))
  const cashEquivalent = futures !== null && basis !== null ? Number((futures + basis).toFixed(6)) : budgetPrice
  const price = budgetPrice === null || invalidComponents || cashEquivalent === null || cashEquivalent < 0 ? null : cashEquivalent
  if (!priceError && cashEquivalent !== null && cashEquivalent < 0) priceError = 'The futures and basis values result in a negative cash target.'
  const plan = strategies[strategy]
  const estimate = workspace.production_estimates.find(row => sameScope(row, scope))
  const selectedTargets = workspace.marketing_plan_targets.filter(row => sameScope(row, scope))
  const selectedByMonth = new Map(selectedTargets.map(row => [row.target_month, row]))
  const activeBushels = estimate?.drives_math === 'actual' && estimate.actual_bushels !== null ? estimate.actual_bushels : estimate?.expected_bushels ?? 0
  const expectedBushels = activeBushels > 0 ? activeBushels : null
  const amountInBushels = (percent: number) => expectedBushels ? String(Number((percent * expectedBushels / 100).toFixed(6))) : ''
  const changeUnit = (unit: 'percent' | 'bushels') => {
    if (!expectedBushels || unit === amountMode) return
    setEditedMonths(Object.fromEntries(Object.entries(editedMonths).map(([date, edit]) => {
      if (!edit.amount) return [date, edit]
      const amount = unit === 'bushels' ? amountInBushels(Number(edit.amount)) : String(marketingPercentFromBushels(Number(edit.amount), expectedBushels) ?? '')
      return [date, { ...edit, amount }]
    })))
    setAmountMode(unit)
    setFormError('')
  }
  const targetMonthDate = (month: PlanMonth) => marketingTargetDate(scope.crop_year, month.month, month.yearOffset)
  const scheduled = plan.months.map(month => {
    const targetMonth = targetMonthDate(month)
    const saved = selectedByMonth.get(targetMonth)
    const edited = editedMonths[targetMonth]
    const typedAmount = edited?.amount ?? (amountMode === 'percent' ? String(month.percent) : amountInBushels(month.percent))
    const rawAmount = Number(typedAmount)
    const percent = amountMode === 'percent' ? rawAmount : marketingPercentFromBushels(rawAmount, expectedBushels) ?? NaN
    const typedPrice = edited?.price ?? (price === null ? '' : String(price))
    const stagePrice = typedPrice.trim() === '' ? NaN : Number(typedPrice)
    return { month, targetMonth, saved, typedAmount, percent, typedPrice, stagePrice }
  })
  const additions = scheduled.filter(item => !item.saved)
  const planTargets = [...selectedTargets.map(row => ({ targetMonth: row.target_month, percent: row.target_pct_of_production })), ...additions.filter(item => Number.isFinite(item.percent) && item.percent > 0).map(item => ({ targetMonth: item.targetMonth, percent: item.percent }))]
  const plannedTotal = planTargets.reduce((sum, row) => sum + row.percent, 0)
  const harvestDate = harvestMonth ? `${scope.crop_year}-${String(Number(harvestMonth)).padStart(2, '0')}-01` : ''
  const preHarvestPct = harvestDate ? plannedBeforeHarvest(planTargets, harvestDate) : 0
  const invalidAmount = (item: typeof additions[number]) => !Number.isFinite(item.percent) || item.percent <= 0 || item.percent !== Number(item.percent.toFixed(4))
  const invalidPrice = (item: typeof additions[number]) => !Number.isFinite(item.stagePrice) || item.stagePrice <= 0 || item.stagePrice > 999999 || item.stagePrice !== Number(item.stagePrice.toFixed(6))
  const invalidAmounts = additions.some(invalidAmount)
  const invalidPrices = additions.some(invalidPrice)
  const storageCapacityValue = storageCapacity.trim() === '' ? null : Number(storageCapacity)
  const invalidStorage = storageCapacityValue !== null && (!Number.isFinite(storageCapacityValue) || storageCapacityValue < 0)
  const limit = preHarvestLimit.trim() === '' ? null : Number(preHarvestLimit)
  const badLimit = limit !== null && (!Number.isFinite(limit) || limit < 0 || limit > 100 || !harvestMonth)
  const exceedsLimit = limit !== null && preHarvestPct > limit + 0.00001
  const exceedsTotal = plannedTotal > 100.00001
  const marketedBushels = workspace.grain_contracts.filter(row => sameScope(row, scope)).reduce((sum, row) => sum + row.bushels, 0) + directSaleBushels(workspace, scope)
  const marketedPct = expectedBushels ? marketedBushels / expectedBushels * 100 : null
  const newPct = additions.reduce((sum, item) => sum + (Number.isFinite(item.percent) ? item.percent : 0), 0)
  const addedCashPerAcre = budget.expected_yield_per_acre * additions.reduce((sum, item) => sum + (Number.isFinite(item.percent) && Number.isFinite(item.stagePrice) ? item.percent / 100 * (item.stagePrice - delivery) : 0), 0)
  const allocatedCostsPerAcre = total * newPct / 100
  const estimatedContributionPerAcre = addedCashPerAcre - allocatedCostsPerAcre
  const cashDate = cashNeededBy
  const cashRowsByDate = planTargets.filter(row => cashDate && row.targetMonth <= cashDate)
  const unpricedCashRows = cashRowsByDate.filter(row => {
    if (selectedByMonth.has(row.targetMonth)) return selectedByMonth.get(row.targetMonth)?.target_price == null
    const stage = scheduled.find(item => item.targetMonth === row.targetMonth)
    return (stage?.stagePrice ?? selectedByMonth.get(row.targetMonth)?.target_price ?? null) === null
  })
  const incompleteByDate = additions.some(item => item.targetMonth <= cashDate && (invalidAmount(item) || invalidPrice(item)))
  const cashByDate = expectedBushels && cashDate && !incompleteByDate ? cashRowsByDate.reduce((sum, row) => {
    const stagePrice = scheduled.find(item => item.targetMonth === row.targetMonth)?.stagePrice
    const targetPrice = selectedByMonth.has(row.targetMonth) ? selectedByMonth.get(row.targetMonth)?.target_price ?? null : stagePrice ?? null
    return sum + (targetPrice === null ? 0 : expectedBushels * row.percent / 100 * (targetPrice - delivery))
  }, 0) : null
  const cashNeed = cashNeedAmount.trim() === '' ? null : Number(cashNeedAmount)
  const invalidCashNeed = cashNeed !== null && (!Number.isFinite(cashNeed) || cashNeed < 0)
  const missesCashNeed = !!cashDate && cashNeed !== null && cashByDate !== null && cashByDate < cashNeed
  const scheduledByHarvest = expectedBushels && harvestDate ? planTargets.filter(row => row.targetMonth <= harvestDate).reduce((sum, row) => sum + expectedBushels * row.percent / 100, 0) : 0
  const estimatedStorageNeed = expectedBushels === null || !harvestDate ? null : Math.max(0, expectedBushels - scheduledByHarvest)
  const exceedsStorage = storageCapacityValue !== null && estimatedStorageNeed !== null && estimatedStorageNeed > storageCapacityValue

  const currentInputSnapshot = async () => {
    const [latestGrain, latestBudgetData] = await Promise.all([services.grainRepository.getData(), services.profitabilityRepository.getWorkspace()])
    if (latestGrain.fields.farm.id !== scope.farm_id || latestBudgetData.fields.farm.id !== scope.farm_id) throw new Error('The selected farm changed. Reopen Grain and try again.')
    const freshBudget = marketingBudget(latestBudgetData, scope)
    const budgetSignature = (row: CropBudget | null) => row ? [row.id, row.updated_at, row.expected_yield_per_acre, row.profit_goal_per_acre ?? 0, row.delivery_cost_per_bushel ?? 0, row.marketing_active ?? false].join('|') : 'missing'
    if (!freshBudget || (budgetId && freshBudget.id !== budgetId) || budgetSignature(freshBudget) !== budgetSignature(budget)) throw new Error('The active crop budget changed. Review the budget, then reopen this plan.')
    const lineSignature = (rows: BudgetCostLine[]) => rows.filter(row => row.budget_id === budget.id).map(row => [row.id, row.updated_at, row.amount_per_acre].join(':')).sort().join('|')
    if (lineSignature(latestBudgetData.cost_lines) !== lineSignature(costLines)) throw new Error('Budget costs changed. Review the new break-even before saving targets.')
    const freshEstimate = latestGrain.production_estimates.find(row => sameScope(row, scope))
    const estimateSignature = (row: typeof estimate) => row ? [row.id, row.updated_at, row.drives_math, row.expected_bushels, row.actual_bushels, row.planted_acres].join('|') : 'missing'
    if (estimateSignature(freshEstimate) !== estimateSignature(estimate)) throw new Error('Production changed. Review the new bushels before saving targets.')
    const freshTargets = latestGrain.marketing_plan_targets.filter(row => sameScope(row, scope))
    const targetSignature = (rows: MarketingPlanTarget[]) => rows.map(row => [row.id, row.updated_at, row.target_month, row.target_pct_of_production, row.target_price, row.deadline, row.notes].join(':')).sort().join('|')
    if (targetSignature(freshTargets) !== targetSignature(selectedTargets)) {
      await onSaved()
      throw new Error('These marketing targets changed. Review the current plan before saving.')
    }
    return { budget: budgetSignature(freshBudget), costs: lineSignature(latestBudgetData.cost_lines), estimate: estimateSignature(freshEstimate), targets: targetSignature(freshTargets) }
  }

  const apply = async () => {
    if (!lock.current.acquire()) return
    setSaving(true)
    try { await confirmAndSave() } finally { setSaving(false); lock.current.release() }
  }

  const confirmAndSave = async () => {
    setNotice('')
    if (price === null || badLimit || exceedsLimit || exceedsTotal || invalidAmounts || invalidPrices || invalidStorage || invalidCashNeed || (amountMode === 'bushels' && !expectedBushels)) {
      setFormError(priceError || (invalidComponents ? 'Enter a valid futures price and basis per bushel.' : invalidAmounts ? 'Enter a positive amount for every new month, in the selected unit.' : invalidPrices ? 'Enter a positive cash price for every new month.' : invalidStorage ? 'Enter storage capacity as a non-negative number of bushels.' : invalidCashNeed ? 'Enter the cash need as a non-negative amount.' : amountMode === 'bushels' && !expectedBushels ? 'Create or update a production estimate before entering target amounts in bushels.' : badLimit ? 'Enter a pre-harvest limit from 0 to 100 and choose your planned harvest month.' : exceedsLimit ? 'This plan exceeds your pre-harvest limit. Choose another pattern or adjust the limit.' : 'This plan would exceed 100% of production. Choose another pattern or adjust existing targets.'))
      return
    }
    let confirmedSnapshot: Awaited<ReturnType<typeof currentInputSnapshot>>
    try { confirmedSnapshot = await currentInputSnapshot() }
    catch (error) { setFormError(farmerError(error, 'check the current budget and marketing plan')); return }
    if (!(await confirmDialog({
      title: 'Add monthly targets for ' + scope.crop_year + '?',
      body: 'This adds ' + additions.length + ' new month ' + (additions.length === 1 ? 'target' : 'targets') + ' from the ' + plan.name.toLowerCase() + ' pattern. Your ' + selectedTargets.length + ' existing targets and their details are kept. The resulting plan totals ' + plannedTotal.toFixed(1) + '%. Prices and amounts are the values shown in the preview. Cash targets start from ' + budget.name + '.',
      confirmLabel: 'Add new targets',
      destructive: false,
    }))) return
    try {
      const latestSnapshot = await currentInputSnapshot()
      if (JSON.stringify(latestSnapshot) !== JSON.stringify(confirmedSnapshot)) throw new Error('The budget or plan changed while the confirmation was open. Review the current information and save again.')
      const timestamp = new Date().toISOString()
      const targets: MarketingPlanTarget[] = additions.map(item => ({
        id: services.createGrainId(),
        ...scope,
        target_month: item.targetMonth,
        target_pct_of_production: item.percent,
        target_price: item.stagePrice,
        breakeven_relative_pct: null,
        deadline: expiry || null,
        notes: [deliveryLocation.trim() ? 'Planned delivery location: ' + deliveryLocation.trim() + '.' : '', item.stagePrice !== price ? 'Custom cash target.' : futures !== null || basis !== null ? 'Cash equivalent planning target ' + money.format(item.stagePrice) + '/bu from ' + (futures !== null ? 'futures ' + money.format(futures) + '/bu' : '') + (futures !== null && basis !== null ? ' plus ' : '') + (basis !== null ? 'basis ' + money.format(basis) + '/bu' : '') + (futures === null || basis === null ? '; missing leg assumed from budget cash goal.' : '.') : ''].filter(Boolean).join(' ') || null,
        created_at: timestamp,
        updated_at: timestamp,
      }))
      await services.grainRepository.appendMarketingPlanTargets(scope, targets)
      setFormError('')
      setNotice('Marketing plan saved.')
      await onSaved()
    } catch (error) {
      setFormError(farmerError(error, 'save this marketing plan'))
    }
  }

  return (
    <fieldset disabled={saving} className="grain-section marketing-plan-builder" aria-labelledby="marketing-plan-builder-title">
      <div className="section-heading"><div><h2 id="marketing-plan-builder-title">Build plan from budget</h2><p>{budget.name} · {money.format(total)}/ac production costs · {whole.format(budget.expected_yield_per_acre)} bu/ac expected</p></div></div>
      <p className="marketing-plan-builder-price">Cash price for your saved goal <strong>{budgetPrice === null ? 'Unavailable' : money.format(budgetPrice) + '/bu'}</strong><small>Includes {money.format(delivery)}/bu delivery costs. Uses the budget yield and total per-acre costs. Budget goal is {money.format(goal)}/ac.</small></p>
      <div className="marketing-plan-builder-fields">
        <label>Monthly pattern
          <select value={strategy} onChange={event => { setStrategy(event.target.value as Strategy); setFormError(''); setNotice('') }}>
            {Object.entries(strategies).map(([key, value]) => <option key={key} value={key}>{value.name} · {value.total}% planned</option>)}
          </select>
        </label>
        <label>Expected harvest month for pre-harvest check
          <select value={harvestMonth} onChange={event => { setHarvestMonth(event.target.value); setFormError('') }}>
            <option value="">Choose month</option>
            {Array.from({ length: 12 }, (_, index) => index + 1).map(month => <option key={month} value={month}>{new Date(2000, month - 1, 1).toLocaleString('en-US', { month: 'long' })}</option>)}
          </select>
        </label>
        <label>Maximum sold before harvest (%)
          <input type="number" min="0" max="100" step="1" inputMode="numeric" placeholder="No limit" value={preHarvestLimit} onChange={event => { setPreHarvestLimit(event.target.value); setFormError('') }} />
        </label>
      </div>
      <label className="marketing-plan-builder-mode">Edit amounts as
        <select value={amountMode} disabled={!expectedBushels} onChange={event => changeUnit(event.target.value as 'percent' | 'bushels')}>
          <option value="percent">Percent of crop</option><option value="bushels">Bushels</option>
        </select>
      </label>
      {!expectedBushels && <p className="panel-note">Add a production estimate before entering bushels.</p>}
      <p className="marketing-plan-builder-context">Already marketed: {marketedPct === null ? 'production estimate needed to show percent' : whole.format(marketedBushels) + ' bu (' + marketedPct.toFixed(1) + '% of estimate)'}. Added targets cover {Number.isFinite(newPct) ? newPct.toFixed(1) : '—'}% of production, with estimated contribution of {invalidPrices || invalidAmounts ? '—' : money.format(estimatedContributionPerAcre) + '/ac'} after allocated costs and delivery. Fees, settlement deductions, and existing sale prices are not included in this estimate.</p>
      {plan.months.length > 0 && (
        <div className="table-scroll"><table><thead><tr><th>Sale / delivery month</th><th className="align-right">Target amount</th><th className="align-right">Cumulative plan</th><th className="align-right">Cash target</th></tr></thead><tbody>{scheduled.map(item => { const amount = item.saved?.target_pct_of_production ?? item.percent; const bushels = expectedBushels && Number.isFinite(amount) ? expectedBushels * amount / 100 : null; const cumulative = planTargets.filter(row => row.targetMonth <= item.targetMonth).reduce((sum, row) => sum + row.percent, 0); return <tr key={item.targetMonth}><td>{new Date(item.targetMonth + 'T12:00:00').toLocaleString('en-US', { month: 'long', year: 'numeric' })}{item.saved ? ' · kept' : ''}</td><td className="align-right numeric">{item.saved ? <>{item.saved.target_pct_of_production}%{bushels !== null && ' · ' + whole.format(bushels) + ' bu'}</> : <label className="marketing-plan-inline">Amount<input type="number" min="0" step="any" aria-label={'Target amount for ' + item.targetMonth} value={item.typedAmount} onChange={event => setEditedMonths(current => ({ ...current, [item.targetMonth]: { ...current[item.targetMonth], amount: event.target.value } }))} />{amountMode === 'percent' ? '%' : 'bu'}{bushels !== null && <small>{amountMode === 'percent' ? whole.format(bushels) + ' bu' : amount + '%'}</small>}</label>}</td><td className="align-right numeric">{cumulative.toFixed(1)}%</td><td className="align-right numeric">{item.saved ? item.saved.target_price === null ? 'No price set' : money.format(item.saved.target_price) + '/bu' : <label className="marketing-plan-inline">$/bu<input type="number" min="0" step="0.01" inputMode="decimal" aria-label={'Cash target for ' + item.targetMonth} value={item.typedPrice} onChange={event => setEditedMonths(current => ({ ...current, [item.targetMonth]: { ...current[item.targetMonth], price: event.target.value } }))} /></label>}</td></tr> })}</tbody></table></div>
      )}
      {harvestMonth && <p className="panel-note">This pattern puts {preHarvestPct}% before your expected harvest. {limit === null ? 'Set a limit above if you want Farm Rx to check it.' : 'Your limit is ' + limit + '%.'}</p>}
      <details className="marketing-plan-details"><summary>More checks and optional details</summary><div className="marketing-plan-builder-fields">
        <label>Maximum storage capacity (bu, optional)<input type="number" min="0" step="any" value={storageCapacity} onChange={event => setStorageCapacity(event.target.value)} /></label>
        <label>Cash needed by (optional)<input type="date" value={cashNeededBy} onChange={event => setCashNeededBy(event.target.value)} /></label>
        <label>Cash amount needed ($, optional)<input type="number" min="0" step="0.01" value={cashNeedAmount} onChange={event => setCashNeedAmount(event.target.value)} /></label>
        <label>Planned delivery location<input type="text" maxLength={160} value={deliveryLocation} onChange={event => setDeliveryLocation(event.target.value)} placeholder="Elevator or delivery point" /></label>
        <label>Target expiry<input type="date" value={expiry} onChange={event => setExpiry(event.target.value)} /></label>
        <label>Futures target ($/bu, optional)<input type="number" min="0" step="0.01" inputMode="decimal" value={futuresInput} onChange={event => setFuturesInput(event.target.value)} placeholder="Budget cash equivalent" /></label>
        <label>Basis target ($/bu, optional)<input type="number" step="0.01" inputMode="decimal" value={basisInput} onChange={event => setBasisInput(event.target.value)} placeholder="Budget cash equivalent" /></label>
      </div><p className="panel-note">Storage check estimate: {estimatedStorageNeed === null ? 'choose a harvest month and enter production' : whole.format(estimatedStorageNeed) + ' bu after the planned sales through harvest'}. It assumes those planned sales are delivered by harvest and does not subtract already marketed bushels or account for future contract delivery timing. {cashByDate === null ? '' : 'Cash through ' + cashDate + ': ' + (unpricedCashRows.length ? 'at least ' : '') + money.format(cashByDate) + (cashNeed !== null ? ' against ' + money.format(cashNeed) + ' needed' : '') + '.'} {unpricedCashRows.length ? 'Some saved months have no price and are excluded from the cash estimate.' : ''}</p>{missesCashNeed && !unpricedCashRows.length && <p className="form-error" role="status">The planned targets are below the cash amount entered for that date.</p>}{exceedsStorage && <p className="form-error" role="status">Planned storage need may exceed the entered capacity.</p>}{(futures !== null || basis !== null) && budgetPrice !== null && <p className="panel-note">Cash equivalent: {money.format(price ?? budgetPrice)}/bu. {futures !== null && basis !== null ? 'Uses both values you entered.' : futures !== null ? 'Assumed basis is ' + money.format(budgetPrice - futures) + '/bu to reach the budget cash target.' : 'Assumed futures are ' + money.format(budgetPrice - (basis ?? 0)) + '/bu to reach the budget cash target.'} These values are planning scenarios, not trades.</p>}</details>
      {saleLimit !== null && expectedBushels !== null && plannedTotal * expectedBushels / 100 > saleLimit && <p role="status">The plan exceeds your {whole.format(saleLimit)} bu sale limit. Review committed bushels before making offers.</p>}
      {exceedsTotal && <p className="form-error" role="alert">Existing and new targets total {plannedTotal.toFixed(2)}%. Reduce the new amounts to stay at or below 100%.</p>}
      {badLimit && <p className="form-error" role="alert">Choose a harvest month and enter a limit from 0 to 100%.</p>}
      {exceedsLimit && <p className="form-error" role="alert">Reduce planned sales before harvest to meet your limit.</p>}
      {invalidAmounts && <p className="form-error" role="alert">Enter a positive amount for each new month. Plan percentages support four decimals.</p>}
      {(invalidPrices || invalidComponents) && <p className="form-error" role="alert">Check the planned prices. Cash targets must be positive.</p>}
      {(invalidStorage || invalidCashNeed) && <p className="form-error" role="alert">Check storage capacity and cash needs under More checks.</p>}
      {priceError && <p className="form-error" role="alert">{priceError}</p>}
      {formError && <p className="form-error" role="alert">{formError}</p>}
      {notice && <p className="save-receipt save-receipt-saved" role="status">{notice}</p>}
      <p className="panel-note">Plan total {plannedTotal.toFixed(1)}% · {Math.max(0, 100 - plannedTotal).toFixed(1)}% open. Targets do not place orders.</p>
      <div className="marketing-plan-builder-actions"><button className="primary-action" type="button" disabled={price === null || badLimit || exceedsLimit || exceedsTotal || invalidAmounts || invalidPrices || invalidStorage || invalidCashNeed || (amountMode === 'bushels' && !expectedBushels) || additions.length === 0} onClick={() => void apply()}>{additions.length ? 'Add ' + additions.length + ' monthly targets' : 'All pattern months already have targets'}</button></div>
    </fieldset>
  )
}
