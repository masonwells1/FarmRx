import { useEffect, useState, useRef } from 'react'
import type { CropBudget, BudgetCostLine } from '../data/profitability'
import type { GrainServices, GrainWorkspace, PositionScope } from '../data/grain'
import { grainBidFormat, sameScope } from '../data/grain'
import type { MarketingPlanSettings, MarketingPlanTarget } from '../data/grain'
import type { ElevatorCost } from '../data/elevatorCosts'
import { marketingBudget, missingMarketingCosts } from '../data/marketingBudget'
import { farmCalendarDate } from '../data/farmDates'
import { productionCost, planShare } from '../data/cropTargets'
import { calculateCurrentMarketingPosition } from '../data/currentMarketingPosition'
import { validateMarketingPlanSettings, type MarketingPlanSettingValues as PlanChecks } from '../data/marketingPlanSettings'
import { earliestDelivery, forecastTiming, marketingCashForecast, planChecks, timingError } from '../data/planTiming'
import { StorageOptions } from './StorageOptions'
import { pendingFirmOfferBushels } from '../data/firmOffers'
import { SeasonMarketingSummary } from './SeasonMarketingSummary'
import { WeeklyMarketing } from './WeeklyMarketing'
import { MarketingPositionSummary } from './MarketingPositionSummary'
import { Link } from 'react-router'
import { createSubmitLock } from '../lib/submitLock'
import { marketingPercentFromBushels, marketingTargetDate, plannedBeforeHarvest } from '../data/grainMarketingPlan'
import { formatFarmDate } from '../lib/farmDate'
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
  fromToday,
  compareBids,
  recordedBidId,
  seasonOpen,
  onToggleSeason,
  saleLimit,
  onChecksSaved,
  onCostSaved,
  onSaved,
}: {
  workspace: GrainWorkspace
  services: GrainServices
  scope: PositionScope
  budgetId?: string | null
  fromToday?: boolean
  compareBids?: boolean
  recordedBidId?: string
  seasonOpen: boolean
  onToggleSeason: () => void
  saleLimit: number | null
  onChecksSaved: (row: MarketingPlanSettings, added: MarketingPlanTarget[]) => void
  onCostSaved: (cost: ElevatorCost) => void
  onSaved: () => Promise<void>
}) {
  const [budgetData, setBudgetData] = useState<BudgetData>(null)
  const lock = useRef(createSubmitLock())
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [showPattern, setShowPattern] = useState(false)
  const [savedChecks, setSavedChecks] = useState(() => workspace.marketing_plan_settings?.find(row => sameScope(row, scope)))
  const [strategy, setStrategy] = useState<Strategy | ''>(savedChecks ? '' : 'balanced')
  const [harvestMonth, setHarvestMonth] = useState(String(savedChecks?.harvest_month ?? ''))
  const [preHarvestLimit, setPreHarvestLimit] = useState(String(savedChecks?.pre_harvest_limit_pct ?? ''))
  const [timing, setTiming] = useState<PlanChecks['timing_by_month']>(savedChecks?.timing_by_month ?? {})
  const [deliveryLocation, setDeliveryLocation] = useState('')
  const [expiry, setExpiry] = useState('')
  const [futuresInput, setFuturesInput] = useState('')
  const [basisInput, setBasisInput] = useState('')
  const [amountMode, setAmountMode] = useState<'percent' | 'bushels'>('percent')
  const [editedMonths, setEditedMonths] = useState<Record<string, { amount?: string; price?: string }>>({})
  const [storageCapacity, setStorageCapacity] = useState(String(savedChecks?.storage_capacity_bushels ?? ''))
  const [cashNeededBy, setCashNeededBy] = useState(savedChecks?.cash_needed_by ?? '')
  const [cashNeedAmount, setCashNeedAmount] = useState(String(savedChecks?.cash_need_amount ?? ''))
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

  useEffect(() => {
    if (!fromToday || loading || !budgetData) return
    const comparison = compareBids && document.querySelector<HTMLDetailsElement>('.marketing-plan-builder .marketing-bid-compare')
    if (comparison) {
      comparison.open = true
      comparison.querySelector('summary')?.focus({ preventScroll: true })
      comparison.scrollIntoView({ block: 'center', behavior: 'instant' })
      return
    }
    const title = document.getElementById('grain-plan-title')
    title?.focus({ preventScroll: true })
    document.querySelector('.marketing-plan-builder')?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [fromToday, compareBids, loading, budgetData])

  if (loading) return <section className="grain-section marketing-plan-builder"><h2>Plan from budget</h2><p>Loading your crop budget…</p></section>
  if (loadError || !budgetData) return <section className="grain-section marketing-plan-builder"><h2>Plan from budget</h2><p>{loadError} <Link to="/profitability">Open Profitability</Link></p></section>

  const { budget, costLines } = budgetData
  const total = productionCost(costLines)
  const costReminder = missingMarketingCosts(costLines).length
    ? 'Check that ' + money.format(total) + '/ac covers all costs. Some categories have no separate entry.' : ''
  const delivery = budget.delivery_cost_per_bushel ?? 0
  const position = calculateCurrentMarketingPosition({ workspace, scope, budget, costLines })
  const budgetPrice = position?.goalBid ?? null
  let priceError = ''
  if (total <= 0) priceError = 'Add production costs to this budget before setting a marketing price.'
  else if (!position) priceError = 'Check Grain acres, production and any landlord shares before setting a price.'
  else if (budgetPrice === null) priceError = position.shortfallBushels > 0
    ? 'Commitments exceed production. Check delivery obligations before planning more sales.'
    : 'No unpriced bushels remain.'
  const futures = futuresInput.trim() === '' ? null : Number(futuresInput)
  const basis = basisInput.trim() === '' ? null : Number(basisInput)
  const invalidComponents = (futures !== null && (!Number.isFinite(futures) || futures < 0)) || (basis !== null && !Number.isFinite(basis))
  const cashEquivalent = futures !== null && basis !== null ? Number((futures + basis).toFixed(6)) : budgetPrice
  const price = budgetPrice === null || invalidComponents || cashEquivalent === null || cashEquivalent < 0 ? null : cashEquivalent
  if (!priceError && cashEquivalent !== null && cashEquivalent < 0) priceError = 'The futures and basis values result in a negative cash target.'
  const plan = strategy ? strategies[strategy] : null
  const estimate = workspace.production_estimates.find(row => sameScope(row, scope))
  const selectedTargets = workspace.marketing_plan_targets.filter(row => sameScope(row, scope))
  const selectedByMonth = new Map(selectedTargets.map(row => [row.target_month, row]))
  const preview = !selectedTargets.length || showPattern
  const expectedBushels = position?.productionBushels ?? null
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
  const scheduled = (plan ? plan.months : []).map(month => {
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
  const additions = preview ? scheduled.filter(item => !item.saved) : []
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
  const months = [
    ...selectedTargets.map(row => ({ targetMonth: row.target_month, percent: row.target_pct_of_production, price: row.target_price, saved: row })),
    ...additions.map(row => ({ targetMonth: row.targetMonth, percent: row.percent, price: row.stagePrice, saved: undefined })),
  ].sort((left, right) => left.targetMonth.localeCompare(right.targetMonth))
  const newPct = additions.reduce((sum, row) => sum + row.percent, 0)
  const share = position && !invalidAmounts && !invalidPrices && additions.length
    ? planShare(position.productionBushels, position.acres, total, delivery, additions.map(row => ({ percent: row.percent, price: row.stagePrice })))
    : null
  const savedShare = position && !preview && !position.committedBushels
    ? planShare(position.productionBushels, position.acres, total, delivery, months) : null
  const cashNeed = cashNeedAmount.trim() === '' ? null : Number(cashNeedAmount)
  const invalidCashNeed = cashNeed !== null && (!Number.isFinite(cashNeed) || cashNeed < 0 || !cashNeededBy)
  // Switching patterns must not silently save delivery dates for discarded drafts.
  const activeTiming = Object.fromEntries(Object.entries(timing).filter(([month]) =>
    months.some(item => item.targetMonth === month) || savedChecks?.timing_by_month[month]))
  const checks = {
    harvest_month: harvestMonth ? Number(harvestMonth) : null, pre_harvest_limit_pct: limit,
    storage_capacity_bushels: storageCapacityValue, cash_needed_by: cashNeededBy || null,
    cash_need_amount: cashNeed, timing_by_month: activeTiming,
  }
  const dateError = timingError(checks, harvestDate)
  const canSaveChecks = !!workspace.capabilities?.marketing_plan_settings
  const dirty = JSON.stringify(checks) !== JSON.stringify(planChecks(savedChecks))
  const validation = validateMarketingPlanSettings(checks, scope.crop_year)
  const invalidChecks = validation.length > 0 || !!dateError || badLimit || invalidStorage || invalidCashNeed
  const timingForecast = !dateError && !invalidAmounts && !exceedsTotal
    ? forecastTiming(checks, harvestDate, months, expectedBushels ?? 0, delivery) : null
  const cashForecast = !invalidCashNeed && cashNeededBy
    ? marketingCashForecast(workspace, scope, cashNeed === null ? null : Math.round(cashNeed * 100), cashNeededBy,
      farmCalendarDate(new Date(), workspace.fields.farm.time_zone)) : null
  const cashBushelsAtBudget = cashForecast?.uncoveredCents != null && position && position.expectedBudgetPrice > 0
    ? Math.ceil(cashForecast.uncoveredCents / 100 / position.expectedBudgetPrice) : null
  const availableCashBushels = position ? Math.max(0, position.productionBushels - position.committedBushels
    - pendingFirmOfferBushels(workspace, scope)) : null
  const estimatedStorageNeed = timingForecast?.storage ?? null
  const exceedsStorage = storageCapacityValue !== null && estimatedStorageNeed !== null && estimatedStorageNeed > storageCapacityValue
  const hasNewTargets = additions.length > 0
  const pendingPlan = invalidChecks || (dirty && !canSaveChecks) || (hasNewTargets
    ? exceedsLimit || exceedsTotal || price === null || !expectedBushels || invalidAmounts || invalidPrices
    : !dirty)
  const updateTiming = (month: string, deliveryMonth: string, paymentDate: string | null) => {
    const next = { ...timing }
    if (deliveryMonth) next[month] = { delivery_month: deliveryMonth, payment_date: paymentDate }
    else delete next[month]
    setTiming(next)
  }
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
    const freshPosition = calculateCurrentMarketingPosition({ workspace: latestGrain, scope, budget: freshBudget, costLines: latestBudgetData.cost_lines })
    if (JSON.stringify(freshPosition) !== JSON.stringify(position)) throw new Error('Grain sales or costs changed. Reopen the plan to review the current price.')
    const latestChecks = latestGrain.marketing_plan_settings?.find(row => sameScope(row, scope))
    if ((savedChecks?.updated_at ?? null) !== (latestChecks?.updated_at ?? null)) throw new Error('Plan checks changed. Reload to review the latest settings.')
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
    setFormError('')
    if (pendingPlan) return
    const bushels = whole.format((expectedBushels ?? 0) * newPct / 100)
    const prices = additions.map(item => item.stagePrice)
    const low = hasNewTargets ? Math.min(...prices) : 0
    const high = hasNewTargets ? Math.max(...prices) : 0
    const bidRange = low === high ? grainBidFormat.format(low) : grainBidFormat.format(low) + '–' + grainBidFormat.format(high)
    const savedTiming = savedChecks?.timing_by_month ?? {}
    const changedMonths = [...new Set([...Object.keys(savedTiming), ...Object.keys(activeTiming)])].filter(month =>
      savedTiming[month]?.delivery_month !== activeTiming[month]?.delivery_month ||
      savedTiming[month]?.payment_date !== activeTiming[month]?.payment_date)
    const review = [
      hasNewTargets
        ? 'Add ' + additions.length + ' monthly targets for ' + bushels + ' bu at ' + bidRange + '/bu.'
        : 'Update the plan settings. Monthly targets stay the same.',
      'Total planned ' + Number(plannedTotal.toFixed(4)) + '%' + (expectedBushels && selectedTargets.length ? ' · ' + whole.format(plannedTotal * expectedBushels / 100) + ' bu' : '') + '.',
      harvestDate && Number(preHarvestPct.toFixed(4)) + '% before ' + new Date(harvestDate + 'T12:00:00').toLocaleString('en-US', { month: 'long' }) +
        (limit === null ? ' harvest.' : ' harvest · ' + limit + '% limit.'),
      storageCapacityValue !== null && 'Storage capacity ' + whole.format(storageCapacityValue) + ' bu' +
        (exceedsStorage ? ' · short ' + whole.format(estimatedStorageNeed - storageCapacityValue) + ' bu.' : '.'),
      cashNeededBy && (cashNeed === null ? 'Check cash by ' : 'Need ' + money.format(cashNeed) + ' by ') + cashNeededBy + '.',
      changedMonths.length > 0 && 'Delivery or payment dates change for ' + changedMonths.length + (changedMonths.length === 1 ? ' month.' : ' months.'),
      savedChecks && !harvestMonth && savedChecks.harvest_month !== null && 'Clear harvest month.',
      savedChecks && limit === null && savedChecks.pre_harvest_limit_pct !== null && 'Remove the preharvest limit.',
      savedChecks && storageCapacityValue === null && savedChecks.storage_capacity_bushels !== null && 'Clear storage capacity.',
      savedChecks && cashNeed === null && savedChecks.cash_need_amount !== null && 'Clear the cash amount.',
      dirty && hasNewTargets && 'Settings and targets save together.',
      costReminder,
      'No sale or payment is recorded.',
    ].filter(Boolean).join('\n')
    let confirmedSnapshot: Awaited<ReturnType<typeof currentInputSnapshot>>
    try { confirmedSnapshot = await currentInputSnapshot() }
    catch (error) { setFormError(farmerError(error, 'check the current budget and marketing plan')); return }
    if (!(await confirmDialog({
      title: 'Save plan for ' + (budget.name.includes(String(scope.crop_year)) ? '' : scope.crop_year + ' ') + budget.name + '?',
      body: review,
      confirmLabel: 'Confirm plan',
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
      if (canSaveChecks) {
        const result = await services.grainRepository.saveMarketingPlan(scope, checks, savedChecks?.updated_at ?? null, selectedTargets, targets)
        onChecksSaved(result.settings, result.targets)
        setSavedChecks(result.settings)
        setTiming(result.settings.timing_by_month)
      } else {
        // Only an unchanged, empty set of checks can reach this older targets-only server.
        await services.grainRepository.appendMarketingPlanTargets(scope, targets)
      }
      setFormError('')
      setShowPattern(false)
      setEditedMonths({})
      setNotice(hasNewTargets ? 'Marketing plan saved. No sale was placed.' : 'Marketing plan saved. Monthly targets are unchanged.')
      await onSaved()
    } catch (error) {
      setFormError(farmerError(error, 'save this marketing plan'))
    }
  }

  return (
    <fieldset disabled={saving} className="grain-section marketing-plan-builder" aria-labelledby="marketing-plan-builder-title"
      onChange={() => { setNotice(''); setFormError('') }}>
      {position && estimate && <WeeklyMarketing workspace={workspace} estimate={estimate} position={position} />}
      {position && estimate && <MarketingPositionSummary repository={services.grainRepository} estimate={estimate} position={position} workspace={workspace} preferredBidId={recordedBidId} onCostSaved={onCostSaved} />}
      <div className="section-heading"><div><h2 id="marketing-plan-builder-title">{preview ? 'Build plan from budget' : 'Your saved targets'}</h2>
        <p>{budget.name} · {money.format(total)}/ac costs · {money.format(delivery)}/bu extra delivery</p></div></div>
      {costReminder && <strong className="panel-note">{costReminder}</strong>}
      {position && estimate && <details className="season-marketing-summary" open={seasonOpen}>
        <summary onClick={event => { event.preventDefault(); onToggleSeason() }}>Season summary</summary>
        {seasonOpen && <SeasonMarketingSummary workspace={workspace} estimate={estimate} position={position} budgetName={budget.name} />}
      </details>}
      {position && <p className="panel-note"><Link to={'/profitability/budgets?budget=' + budget.id}>Review budget</Link>
        {selectedTargets.some(row => row.target_price !== position.goalBid) && ' · Saved prices are unchanged. Review them against the current goal.'}</p>}
      {notice && <p className="save-receipt save-receipt-saved" role="status">{notice}</p>}
      <details className="plan-settings" open={!selectedTargets.length}>
        <summary>Plan settings, limits and dates{dirty && ' · Unsaved settings'}
          {exceedsStorage && !invalidStorage && <span>{whole.format(estimatedStorageNeed - storageCapacityValue)} bu over storage capacity</span>}
          {exceedsLimit && !badLimit && <span>Targets exceed the preharvest limit</span>}
          {cashNeededBy && cashNeed !== null && !invalidCashNeed && <span>Need {money.format(cashNeed)} by {formatFarmDate(cashNeededBy)}</span>}
          {(formError || invalidChecks) && <span>Review plan settings</span>}
        </summary>
        <div className="plan-settings-content">
      {!!selectedTargets.length && <div className="marketing-plan-builder-actions"><button type="button" className="secondary-action"
        onClick={() => { if (!strategy) setStrategy('balanced'); setShowPattern(!preview) }}>{preview ? 'Show saved months only' : 'Add months from a pattern'}</button></div>}
      <div className="marketing-plan-builder-fields">
        {preview && <label>Monthly pattern
          <select value={strategy} onChange={event => { setStrategy(event.target.value as Strategy | ''); setFormError(''); setNotice('') }}>
            {!selectedTargets.length && <option value="">Set limits first, add targets later</option>}
            {Object.entries(strategies).map(([key, value]) => <option key={key} value={key}>{value.name} · {value.total}% planned</option>)}
          </select>
        </label>}
        <label>Expected harvest month
          <select value={harvestMonth} onChange={event => { setHarvestMonth(event.target.value); setFormError('') }}>
            <option value="">Choose month</option>
            {Array.from({ length: 12 }, (_, index) => index + 1).map(month => <option key={month} value={month}>{new Date(2000, month - 1, 1).toLocaleString('en-US', { month: 'long' })}</option>)}
          </select>
        </label>
        <label>Maximum sold before harvest (%)
          <input type="number" min="0" max="100" step="0.01" inputMode="decimal" placeholder="No limit" value={preHarvestLimit} onChange={event => { setPreHarvestLimit(event.target.value); setFormError('') }} />
        </label>
      </div>
      {preview && plan && <label className="marketing-plan-builder-mode">Edit amounts as
        <select value={amountMode} disabled={!expectedBushels} onChange={event => changeUnit(event.target.value as 'percent' | 'bushels')}>
          <option value="percent">Percent of crop</option><option value="bushels">Bushels</option>
        </select>
      </label>}
      {!expectedBushels && <p className="panel-note">Add a production estimate before entering bushels.</p>}
      {share && <p className="marketing-plan-builder-context">
        New targets cover {newPct.toFixed(1)}% ({whole.format(newPct * (expectedBushels ?? 0) / 100)} bu).
        {' '}If filled, this share contributes <strong>{money.format(share.contributionPerAcre)}/ac</strong> after its share of costs and delivery.
        {' '}Existing sales, fees and deductions are excluded from this estimate.
      </p>}
      {savedShare && <p>At the saved bids, this share would contribute <strong>{money.format(savedShare.contributionPerAcre)}/ac</strong> after costs and delivery.</p>}
      {hasNewTargets && budgetPrice !== null && (futuresInput || basisInput || additions.some(row => row.stagePrice !== budgetPrice)) &&
        <button type="button" className="secondary-action" onClick={() => {
          setFuturesInput(''); setBasisInput('')
          setEditedMonths(current => Object.fromEntries(Object.entries(current).map(([month, edit]) => [month, { amount: edit.amount }])))
        }}>Use current estimate · {money.format(budgetPrice)}/bu for new months</button>}
      <ul className="plan-price-months" aria-label="Monthly pricing targets">
        {months.map(item => {
          const month = item.targetMonth
          const name = new Date(month + 'T12:00:00').toLocaleString('en-US', { month: 'long', year: 'numeric' })
          const draft = additions.find(row => row.targetMonth === month)
          const cumulative = planTargets.filter(row => row.targetMonth <= month).reduce((sum, row) => sum + row.percent, 0)
          const bushels = expectedBushels && Number.isFinite(item.percent) ? whole.format(expectedBushels * item.percent / 100) : null
          return <li key={month}>
            <div><strong>{name}</strong>{item.saved && ' · kept'}<small>{Number(cumulative.toFixed(4))}% by then</small></div>
            {draft ? <>
              <label>{amountMode === 'percent' ? 'Crop %' : 'Bushels'}
                <input type="number" min="0" step="any" inputMode="decimal" aria-label={'Target amount for ' + month} value={draft.typedAmount}
                  onChange={event => { const amount = event.target.value; setEditedMonths(current => ({ ...current, [month]: { ...current[month], amount } })) }} />
                {bushels && <small>{amountMode === 'percent' ? bushels + ' bu' : item.percent + '%'}</small>}
              </label>
              <label>Bid ($/bu)
                <input type="number" min="0" step="0.01" inputMode="decimal" aria-label={'Cash target for ' + month} value={draft.typedPrice}
                  onChange={event => { const price = event.target.value; setEditedMonths(current => ({ ...current, [month]: { ...current[month], price } })) }} />
              </label>
            </> : <>
              <span>{item.percent}% {bushels && '· ' + bushels + ' bu'}</span>
              <strong>{item.price == null ? 'No price set' : money.format(item.price) + '/bu'}</strong>
            </>}
          </li>
        })}
      </ul>
      {harvestMonth && <p className="panel-note">This plan puts {preHarvestPct}% before your expected harvest. {limit === null ? 'Set a limit above if you want Farm Rx to check it.' : 'Your limit is ' + limit + '%.'}</p>}
      <details className="marketing-plan-details">
        <summary>Storage, cash and delivery dates</summary>
        <p className="panel-note">When would this grain leave the farm, and when might the buyer pay? Leave dates blank if unknown.</p>
        {[...new Set([...months.map(item => item.targetMonth), ...Object.keys(activeTiming)])].sort().map(month => {
          const dates = timing[month]
          const name = new Date(month + 'T12:00:00').toLocaleString('en-US', { month: 'short', year: 'numeric' })
          return <div key={month} className="plan-delivery-row">
            <strong>{name} {months.some(item => item.targetMonth === month) ? 'target' : '· unused date'}</strong>
            <label>Delivery month
              <input type="month" aria-label={'Expected delivery for ' + month} min={earliestDelivery(month, harvestDate).slice(0, 7)}
                value={dates?.delivery_month.slice(0, 7) ?? ''}
                onChange={event => updateTiming(month, event.target.value ? event.target.value + '-01' : '', dates?.payment_date ?? null)} />
            </label>
            <label>Payment date
              <input type="date" aria-label={'Expected payment for ' + month} min={dates?.delivery_month} disabled={!dates}
                value={dates?.payment_date ?? ''} onChange={event => updateTiming(month, dates.delivery_month, event.target.value || null)} />
            </label>
          </div>
        })}
        <div className="marketing-plan-builder-fields">
        <label>Maximum storage capacity (bu, optional)<input type="number" min="0" step="any" value={storageCapacity} onChange={event => setStorageCapacity(event.target.value)} /></label>
        <label>Cash needed by (optional)<input type="date" value={cashNeededBy} onChange={event => setCashNeededBy(event.target.value)} /></label>
          <label>Cash amount needed ($, optional)<input type="number" min="0" step="0.01" value={cashNeedAmount} onChange={event => setCashNeedAmount(event.target.value)} /></label>
          {hasNewTargets && <><label>Planned delivery location<input type="text" maxLength={160} value={deliveryLocation} onChange={event => setDeliveryLocation(event.target.value)} placeholder="Elevator or delivery point" /></label>
          <label>Target expiry<input type="date" value={expiry} onChange={event => setExpiry(event.target.value)} /></label>
          <label>Futures target ($/bu, optional)<input type="number" min="0" step="0.01" inputMode="decimal" value={futuresInput} onChange={event => setFuturesInput(event.target.value)} placeholder="Budget cash equivalent" /></label>
          <label>Basis target ($/bu, optional)<input type="number" step="0.01" inputMode="decimal" value={basisInput} onChange={event => setBasisInput(event.target.value)} placeholder="Budget cash equivalent" /></label>
          </>}
        </div>
        <p className="panel-note">Storage at harvest: {estimatedStorageNeed === null ? 'set harvest and production to check' : whole.format(estimatedStorageNeed) + ' bu'}.
          Only planned deliveries through harvest reduce this estimate. Existing contracts and inventory are separate.</p>
        {cashNeededBy && <div className="panel-note" aria-live="polite">
          <strong>Cash through {cashNeededBy}</strong>{cashNeed !== null && !invalidCashNeed && ' · Need ' + money.format(cashNeed)}
          {cashForecast && <>
            <p>Received by deadline: {cashForecast.receivedCents === null ? 'unavailable' : money.format(cashForecast.receivedCents / 100)}.
              Confirmed settlement due by deadline: {cashForecast.confirmedDueCents === null ? 'unavailable' : money.format(cashForecast.confirmedDueCents / 100)}.</p>
            {cashForecast.overdueCents != null && cashForecast.overdueCents > 0 && <p>Past-due settlement balance: {money.format(cashForecast.overdueCents / 100)}. Excluded from cash coverage.</p>}
            {cashForecast.uncoveredCents !== null && cashForecast.uncoveredCents > 0 && <p>
              {money.format(cashForecast.uncoveredCents / 100)} still needed.
              {cashBushelsAtBudget !== null && position && <> At the budget net price of {money.format(position.expectedBudgetPrice)}/bu, that would take about {whole.format(cashBushelsAtBudget)} additional bushels.
                {availableCashBushels !== null && availableCashBushels < cashBushelsAtBudget && ` Only ${whole.format(availableCashBushels)} bu are uncommitted after open offers, so this estimate cannot cover the gap.`}
                {' '}This estimate uses the budget price.</>}
            </p>}
          </>}
          <p>Estimated target proceeds: {timingForecast?.potential == null ? 'check harvest, dates, production and prices' : money.format(timingForecast.potential)}.
            This assumes planned sales and deliveries. It is separate from confirmed settlement receipts.</p>
        </div>}
        {hasNewTargets && (futures !== null || basis !== null) && budgetPrice !== null && <p className="panel-note">
          Cash equivalent: {money.format(price ?? budgetPrice)}/bu. {futures !== null && basis !== null ? 'Uses both values you entered.' : futures !== null ? 'Assumed basis is ' + money.format(budgetPrice - futures) + '/bu to reach the goal.' : 'Assumed futures are ' + money.format(budgetPrice - (basis ?? 0)) + '/bu to reach the goal.'} These are planning estimates.
        </p>}
      </details>
      {exceedsStorage && !invalidStorage && expectedBushels && <StorageOptions
        capacityBushels={storageCapacityValue}
        estimatedNeedBushels={estimatedStorageNeed}
        harvestMonth={harvestDate}
        plannedTargets={months.map(item => ({
          targetMonth: item.targetMonth, bushels: expectedBushels * item.percent / 100,
          deliveryMonth: timing[item.targetMonth]?.delivery_month ?? null,
        }))}
        onPlanHarvestDelivery={(month, date) => updateTiming(month, date, timing[month]?.payment_date ?? null)}
      />}
      {!!validation.length && !dateError && !badLimit && !invalidCashNeed && !invalidStorage &&
        <p className="form-error" role="alert">Check {validation.join(', ')}. Use up to two decimal places for amounts and limits.</p>}
      {dateError && <p className="form-error" role="alert">{dateError} Check dates under Storage, cash and delivery dates.</p>}
      {!canSaveChecks && <p className="panel-note">Plan checks are temporary until the database update is available. Clear any new checks to save monthly targets alone.</p>}
      {saleLimit !== null && expectedBushels !== null && plannedTotal * expectedBushels / 100 > saleLimit && <p role="status">The plan exceeds your {whole.format(saleLimit)} bu sale limit. Review committed bushels before making offers.</p>}
      {exceedsTotal && <p className="form-error" role="alert">Existing and new targets total {plannedTotal.toFixed(2)}%. Reduce the new amounts to stay at or below 100%.</p>}
      {badLimit && <p className="form-error" role="alert">Choose a harvest month and enter a limit from 0 to 100%.</p>}
      {exceedsLimit && !badLimit && <p className="form-error" role="alert">Move {Number((preHarvestPct - limit).toFixed(4))}% of the crop{expectedBushels ? ' (' + whole.format(expectedBushels * (preHarvestPct - limit) / 100) + ' bu)' : ''} to harvest or later to meet your limit.{!hasNewTargets && ' Edit the saved months below.'}</p>}
      {invalidAmounts && <p className="form-error" role="alert">Enter a positive amount for each new month. Plan percentages support four decimals.</p>}
      {(invalidPrices || invalidComponents) && <p className="form-error" role="alert">Check the planned prices. Cash targets must be positive.</p>}
      {(invalidStorage || invalidCashNeed) && <p className="form-error" role="alert">Check storage capacity and cash needs under Storage, cash and delivery dates.</p>}
      {priceError && <p className="form-error" role="alert">{priceError}</p>}
      {formError && <p className="form-error" role="alert">{formError}</p>}
      <p className="panel-note">Plan total {plannedTotal.toFixed(1)}%{expectedBushels ? ' · ' + whole.format(plannedTotal * expectedBushels / 100) + ' bu' : ''}.
        {' '}{Math.max(0, 100 - plannedTotal).toFixed(1)}% outside this plan. Targets do not place orders.</p>
      <div className="marketing-plan-builder-actions">
        {dirty && <span>Unsaved settings</span>}
        <button className="primary-action" type="button" disabled={pendingPlan} onClick={() => void apply()}>
          Save marketing plan
        </button>
      </div>
        </div>
      </details>
    </fieldset>
  )
}
