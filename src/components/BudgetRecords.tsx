import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { useFarmAccess } from '../auth/FarmAccessContext'
import { canAccessFarmModule } from '../auth/farmContext'
import { grainServices } from '../data'
import { farmCalendarDate } from '../data/farmDates'
import type { ReadOnlySnapshot } from '../data/fields'
import { loadHarvestComparison, sameScope, type GrainWorkspace } from '../data/grain'
import type { CropBudget, ProfitabilityWorkspace } from '../data/profitability'
import { settlementSummary } from '../data/settlementSummary'

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const bu = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

// Payments settle existing sales. Neither payments nor tickets are additional budget income.
export function BudgetRecords({ workspace, budget }: { workspace: ProfitabilityWorkspace; budget: CropBudget }) {
  const { profile, activeFarm } = useFarmAccess()
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<ReadOnlySnapshot<GrainWorkspace> | 'failed' | null>(null)
  const allowed = profile.farmId === budget.farm_id && canAccessFarmModule(profile, 'grain')
  useEffect(() => {
    if (!allowed || !open) return
    let current = true
    const load = async () => {
      const snapshot = await grainServices.grainRepository.getSnapshot?.(profile.operationContext)
      if (current) setResult(snapshot?.data.fields.farm.id === budget.farm_id ? snapshot : 'failed')
    }
    void load().catch(() => { if (current) setResult('failed') })
    return () => { current = false }
  }, [allowed, open, profile, budget.farm_id])
  if (!allowed) return null
  const grain = result && result !== 'failed' ? result.data : null
  const estimate = grain?.production_estimates.find((row) => sameScope(row, budget))
  const cash = grain?.capabilities?.grain_settlements && estimate
    ? settlementSummary(grain, estimate, farmCalendarDate(new Date(), activeFarm.time_zone)) : null
  const assigned = new Set(workspace.allocations.filter((row) => row.budget_id === budget.id).map((row) => row.crop_assignment_id))
  const fields = workspace.fields.fields
  const crops = workspace.fields.crop_assignments.filter((row) => assigned.has(row.id) && row.farm_id === budget.farm_id
    && row.commodity_id === budget.commodity_id && row.crop_year === budget.crop_year)
  const commodity = workspace.fields.commodities.find((item) => item.id === budget.commodity_id)?.name
  const entity = budget.enterprise_label ?? (budget.operating_entity_id
    ? workspace.fields.entities.find((item) => item.id === budget.operating_entity_id)?.name ?? 'Selected business' : 'Whole farm')
  return <details className="budget-records day-sheet" onToggle={(e) => { setOpen(e.currentTarget.open); setResult(null) }}>
    <summary>Harvest &amp; buyer payments</summary>
    {crops.length > 0 && <p>Whole field crop totals, including any acres outside this budget.</p>}
    {crops.map((crop) => {
      const field = fields.find((item) => item.id === crop.field_id)
      if (!field) return null
      const loads = grain?.capabilities?.grain_load_effects ? loadHarvestComparison(grain.grain_loads, crop.id, crop.harvested_bushels) : null
      return <Link to={'/fields/' + field.id} key={crop.id}>
        <strong>{field.name} · {bu.format(crop.planted_acres)} ac</strong>
        <span>{crop.harvested_bushels == null ? 'No harvest total entered' :
          bu.format(crop.harvested_bushels) + ' bu entered' + (crop.planted_acres > 0 ? ' · ' + bu.format(crop.harvested_bushels / crop.planted_acres) + ' bu/ac' : '')}</span>
        {loads && loads.loadCount > 0 && <span>{bu.format(loads.fromLoads)} bu from tickets{loads.difference ? ' · Check difference' : ''}</span>}
      </Link>
    })}
    <div className="season-line"><strong>{commodity} {budget.crop_year}</strong><span>{entity}</span></div>
    {!result ? <p>Checking grain records…</p> : result === 'failed' ? <p>Grain records unavailable. Reopen to retry.</p> :
      <>
        {result.source === 'offline' && <p>Saved copy · check payments again when connected.</p>}
        {cash && estimate ?
          <Link to="/grain/contracts" state={{ kind: 'grain-view', estimateId: estimate.id, section: 'settlements' }}>
            <span>Delivered · {bu.format(cash.deliveredBushels)} bu</span>
            <strong>Cash received · {dollars.format(cash.paidCents / 100)}</strong>
            <span>Still owed on settlements · {dollars.format(cash.receivableCents / 100)}</span>
          </Link> : <Link to="/grain">No matching payment ledger. Check Grain ›</Link>}
        <p>Grain figures cover this crop and business across budgets. Your plan stays unchanged.</p>
      </>}
  </details>
}
