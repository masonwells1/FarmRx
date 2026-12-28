import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { canAccessFarmModule, type LoadedFarmAccessProfile } from '../auth/farmContext'
import { fieldLogRepository, inventoryRepository, moduleYear, profitabilityRepository, scoutingRepository } from '../data'
import { applicationCostCents } from '../data/decimal'
import { formatFarmDate } from '../lib/farmDate'

type Event = { id: string; date: string; title: string; detail: string; to: string }
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

async function activity(profile: LoadedFarmAccessProfile, fieldId: string) {
  const here = (item: { farm_id: string; field_id: string }) => item.farm_id === profile.farmId && item.field_id === fieldId
  const by = (creator: string, pending?: boolean) =>
    (creator === profile.userId ? 'You' : 'Farm member') + (pending ? ' · Waiting to sync' : '')
  const field = '?field=' + encodeURIComponent(fieldId)
  const costs = canAccessFarmModule(profile, 'profitability')
  const sources: [string, () => Promise<Event[]>][] = []
  if (canAccessFarmModule(profile, 'field_log')) sources.push(['Field log', async () => {
    // Share the module pages’ downloaded copies, then show only this field.
    const log = await fieldLogRepository.getData()
    return log.entries.filter(here).map((row) => ({
      id: 'log' + row.id, date: row.observed_on, to: '/field-log' + field,
      title: row.entry_type === 'rainfall' ? row.rainfall_in + ' in rain' : 'Field note',
      detail: [by(row.created_by, row.pending), row.note, log.offline && 'Saved copy'].filter(Boolean).join(' · '),
    }))
  }])
  if (canAccessFarmModule(profile, 'scouting')) sources.push(['Scouting', async () =>
    (await scoutingRepository.getData()).notes.filter(here).map((row) => ({
      id: 'scout' + row.id, date: row.observed_on, to: '/scouting' + field,
      title: 'Scouting · ' + row.category, detail: [by(row.created_by, row.pending), row.note].filter(Boolean).join(' · '),
    }))])
  if (canAccessFarmModule(profile, 'inventory')) sources.push(['Applications', async () => {
    const snapshot = await inventoryRepository.getSnapshot?.(profile.operationContext)
    if (!snapshot || snapshot.data.fields.farm.id !== profile.farmId) throw new Error('Unavailable')
    const { applications, application_products, program_application_products } = snapshot.data
    return applications.filter((row) => here(row) && row.status === 'completed').map((row) => {
      const products = application_products.filter((line) => line.application_id === row.id)
      const pass = program_application_products.filter((line) => line.farm_id === profile.farmId && line.application_record_id === row.id)
      // A pass can also have inventory lines. Show one cost basis, never both.
      const cents = costs ? applicationCostCents(products) : null
      const cost = !costs ? '' : cents != null ? dollars.format(cents / 100) + ' products' :
        products.length ? 'Missing product cost' : ''
      const names = products.length ? products.map((p) => p.product_name_snapshot) :
        pass.map((p) => costs && p.actual_cost_per_acre != null ?
          p.actual_product_name + ' · ' + dollars.format(p.actual_cost_per_acre) + '/ac in program' : p.actual_product_name)
      return { id: 'spray' + row.id, date: row.application_date, to: '/inventory' + field + '&application=' + encodeURIComponent(row.id), title: 'Applied · ' + row.applied_acres + ' ac',
        detail: [names.join(', '), cost, snapshot.source === 'offline' && 'Saved copy'].filter(Boolean).join(' · ') }
    })
  }])
  if (costs) sources.push(['Budgets', async () => {
    const [{ calculateReportFieldRows }, workspace] = await Promise.all([import('../ProfitabilityReport'), profitabilityRepository.getWorkspace()])
    if (workspace.fields.farm.id !== profile.farmId) throw new Error('Unavailable')
    return workspace.budgets.filter((budget) => budget.crop_year === moduleYear && budget.farm_id === profile.farmId).flatMap((budget) =>
      calculateReportFieldRows(workspace, budget, workspace.cost_lines.filter((line) => line.budget_id === budget.id))
        .filter((row) => row.field.id === fieldId)
        .map((row) => ({ id: 'cost' + row.allocationId, date: '', title: budget.name + ' · budget',
          detail: row.costPerAcre == null ? row.blockedReason || 'Check budget' : dollars.format(row.costPerAcre) + '/ac planned',
          to: '/profitability/budgets?budget=' + budget.id })))
  }])
  const results = await Promise.allSettled(sources.map(([, load]) => load()))
  const rows = results.flatMap((item) => item.status === 'fulfilled' ? item.value : [])
  return { rows: rows.sort((a, b) => b.date.localeCompare(a.date)),
    failed: sources.filter((_, i) => results[i].status === 'rejected').map(([name]) => name) }
}

export function FieldActivity({ profile, fieldId }: { profile: LoadedFarmAccessProfile; fieldId: string }) {
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const [data, setData] = useState<Awaited<ReturnType<typeof activity>> | null>(null)
  useEffect(() => {
    if (!open) return
    let current = true
    void activity(profile, fieldId).then((answer) => { if (current) setData(answer) })
    return () => { current = false }
  }, [profile, fieldId, open])
  const costs = canAccessFarmModule(profile, 'profitability')
  return <details className="field-activity" onToggle={(e) => { setOpen(e.currentTarget.open); setData(null); setAll(false) }}>
    <summary>Field history{costs && ' & costs'}</summary>
    {!data ? <p>Loading field records…</p> : <>
      {data.failed.length > 0 && <p role="status">Couldn’t load {data.failed.join(', ')}. Reopen to retry.</p>}
      {!data.rows.length && !data.failed.length && <p>No activity recorded yet.</p>}
      {data.rows.filter((row) => !row.date).map((row) => <Link key={row.id} to={row.to}><strong>{row.title}</strong>{row.detail}</Link>)}
      {data.rows.filter((row) => row.date).slice(0, all ? undefined : 5).map((row) =>
        <Link key={row.id} to={row.to}><strong>{row.title} · {formatFarmDate(row.date)}</strong>{row.detail}</Link>)}
      {!all && data.rows.filter((row) => row.date).length > 5 && <button type="button" onClick={() => setAll(true)}>Show all records</button>}
      {costs && <Link to="/profitability/budgets">View crop budgets →</Link>}
    </>}
  </details>
}
