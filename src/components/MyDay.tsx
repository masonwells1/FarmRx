import { useState } from 'react'
import { Link } from 'react-router'
import { useFarmAccess } from '../auth/FarmAccessContext'
import { canAccessFarmModule, canEditFarmModule } from '../auth/farmContext'
import { farmCalendarDate } from '../data/farmDates'
import type { EquipmentTasksWorkspace } from '../data/equipmentTasks'
import type { FieldsData } from '../data/fields'
import type { InventoryWorkspace } from '../data/inventory'
import type { GrainWorkspace } from '../data/grain'
import { settlementSummary } from '../data/settlementSummary'
import type { TodayNextUpItem } from '../data/today'
import { todayRecordIntent } from '../data/todayIntents'
import { formatFarmDate } from '../lib/farmDate'
import { glyph } from './RecordGlyphs'

const acres = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

// Only display preferences are stored. Today never saves a farm record or refreshes a cache.
export function useTodayPreference(name: string, fallback: string) {
  const { profile } = useFarmAccess()
  const scope = profile.operationContext
  const key = ['farm-rx-today', name, scope.projectRef, scope.userId, scope.farmId, scope.serverEpoch].join(':')
  const [value, setValue] = useState(() => {
    try { return localStorage.getItem(key) ?? fallback } catch { return fallback }
  })
  return [value, (next: string) => {
    setValue(next)
    try { localStorage.setItem(key, next) } catch { /* Keep the choice for this visit. */ }
  }] as const
}

function Setup({ fields, equipment, inventory, year, onHide, onStart }: {
  fields: FieldsData; equipment: EquipmentTasksWorkspace | null; inventory: InventoryWorkspace | null; year: number; onHide(): void; onStart(): void
}) {
  const { profile } = useFarmAccess()
  const [skipped, setSkipped] = useTodayPreference('skip', '')
  const [reviewed, setReviewed] = useTodayPreference('expenses', '')
  const active = fields.fields.filter((row) => row.is_active && row.farm_id === profile.farmId)
  const crops = fields.crop_assignments.filter((row) => row.crop_year === year && active.some((field) => field.id === row.field_id))
  const needsCrop = active.find((field) => !crops.some((row) => row.field_id === field.id))
  const needsYield = crops.find((row) => row.expected_yield_per_acre == null)
  const started = !!equipment?.tasks.some((task) => task.source === 'manual' || task.source === 'scouting')
    || !!equipment?.service_log.length || !!inventory?.applications.some((app) => app.status === 'completed')
    || !!inventory?.receipts.some((receipt) => receipt.status === 'received' && receipt.source !== 'opening_balance')
    || crops.some((row) => row.harvested_bushels != null)
  const steps: { label: string; complete: boolean; to?: string; id?: string; state?: unknown }[] = [
    { label: fields.farm.name, complete: true },
    { label: active.length ? 'First field' : 'Add your first field', complete: !!active.length, to: '/fields/new' },
    { label: needsCrop ? 'Add a crop to ' + needsCrop.name : year + ' crops', complete: !!active.length && !needsCrop,
      to: needsCrop && '/fields/' + needsCrop.id + '?setup=crop' },
    { label: needsYield ? 'Set expected yield · ' + active.find((f) => f.id === needsYield.field_id)?.name : 'Expected yields',
      complete: !!crops.length && !needsCrop && !needsYield, to: needsYield && '/fields/' + needsYield.field_id + '?setup=yield' },
  ]
  if (canEditFarmModule(profile, 'profitability')) steps.push({ label: 'Review expected expenses', complete: reviewed === String(year), to: '/profitability/budgets', id: 'expenses' })
  if (canEditFarmModule(profile, 'equipment')) steps.push({ label: 'Equipment', complete: !!equipment?.equipment.some((row) => row.status === 'active'), to: '/equipment', id: 'equipment' })
  if (canEditFarmModule(profile, 'inventory')) steps.push({ label: 'Inventory', complete: !!inventory?.products.some((row) => row.is_active), to: '/inventory', id: 'inventory' })
  if (canEditFarmModule(profile, 'tasks')) steps.push({ label: started ? 'First activity' : 'Record a first task', complete: started, to: '/tasks', state: todayRecordIntent('task') })
  const remaining = steps.filter((item) => !item.complete && (!item.id || !skipped.split(',').includes(item.id)))
  const completed = steps.filter(item => item.complete).length
  return <section className="setup-guide" aria-label="Farm setup">
    <div className="season-line"><strong>Farm setup · {completed} of {completed + remaining.length}</strong>
      <button type="button" onClick={onHide}>{remaining.length ? 'Do later' : 'Finish'}</button>
    </div>
    {steps.map((item, index) => {
      const skippedStep = item.id && !item.complete && !remaining.includes(item)
      const label = (item.complete ? '✓ ' : '') + item.label
      return <div key={index} className="setup-step">
        {item.complete || !item.to ? <span>{label}</span> :
          <Link to={item.to} state={item.state} onClick={onStart}>{label} ›</Link>}
        {item.id === 'expenses' && !skippedStep && !item.complete &&
          <button type="button" onClick={() => setReviewed(String(year))}>Reviewed</button>}
        {item.id && !item.complete && <button type="button" aria-label={(skippedStep ? 'Resume ' : 'Skip ') + item.label}
          onClick={() => setSkipped((skippedStep ? skipped.split(',').filter((id) => id !== item.id) : [...skipped.split(',').filter(Boolean), item.id!]).join(','))}>
          {skippedStep ? 'Resume' : 'Skip'}
        </button>}
      </div>
    })}
  </section>
}

function Season({ data, current, inventory }: { data: FieldsData; current: string; inventory: InventoryWorkspace | null }) {
  const year = Number(current.slice(0, 4))
  const active = new Set(data.fields.filter((row) => row.is_active).map((row) => row.id))
  const crops = data.crop_assignments.filter((row) => row.crop_year === year && active.has(row.field_id))
  const assigned = new Set(crops.map((row) => row.id))
  const planted = crops.reduce((n, row) => n + (row.planting_date && row.planting_date <= current ? row.planted_acres : 0), 0)
  const harvested = crops.reduce((n, row) => n + (row.harvested_bushels != null && row.harvest_date && row.harvest_date <= current ? row.planted_acres : 0), 0)
  const applications = inventory?.applications.filter((row) => row.status === 'completed' && assigned.has(row.crop_assignment_id) && row.application_date <= current)
  const applied = applications?.reduce((n, row) => n + row.applied_acres, 0)
  return <>
    <div className="season-line"><strong>{year} progress</strong><span>Acres with dates</span></div>
    <div className="day-progress">
      <Link to="/fields">Planted<strong>{acres.format(planted)}</strong></Link>
      {applied !== undefined && <Link to="/inventory">Applied<strong>{acres.format(applied)}</strong></Link>}
      <Link to="/fields">Harvested<strong>{acres.format(harvested)}</strong></Link>
    </div>
    <p>Applied acres count each pass. Harvested acres require a date and bushels.</p>
  </>
}

function GrainDue({ grain, today }: { grain: GrainWorkspace; today: string }) {
  return grain.production_estimates.map((estimate) => {
    const summary = settlementSummary(grain, estimate, today)
    const delivery = summary.tasks.find((row) => row.kind === 'delivery')
    if (!delivery && !summary.receivableCents) return null
    const name = grain.fields.commodities.find((row) => row.id === estimate.commodity_id)?.name
    const entity = estimate.enterprise_label ?? grain.fields.entities.find((row) => row.id === estimate.operating_entity_id)?.name
    return <Link key={estimate.id} to="/grain/contracts" state={{ kind: 'grain-view', estimateId: estimate.id, section: delivery ? 'contracts' : 'settlements' }}>
      <strong>{[name, estimate.crop_year, entity].filter(Boolean).join(' · ')}</strong>
      {delivery && <span>{delivery.label} · {formatFarmDate(delivery.date ?? '')}</span>}
      {summary.receivableCents > 0 && <span>{dollars.format(summary.receivableCents / 100)} still owed</span>}
    </Link>
  })
}

function Recent({ equipment, inventory }: { equipment: EquipmentTasksWorkspace | null; inventory: InventoryWorkspace | null }) {
  const { profile, activeFarm } = useFarmAccess()
  const author = (id: string | null) => !id ? '' : id === profile.userId ? 'You'
    : equipment?.members.find((member) => member.user_id === id && member.farm_id === profile.farmId)?.display_name ?? 'Farm member'
  const rows = [
    ...(equipment?.tasks ?? []).filter((task) => task.source === 'manual' || task.completed_at).map((task) => ({
      id: task.id, at: task.completed_at ?? task.created_at, title: (task.completed_at ? 'Done · ' : 'Task · ') + task.title,
      by: author(task.completed_at ? task.completed_by : task.created_by), to: '/tasks?task=' + task.id })),
    ...(equipment?.service_log ?? []).map((row) => ({ id: row.id, at: row.created_at, title: 'Service · ' + row.work_performed,
      by: author(row.created_by), to: '/equipment?machine=' + row.equipment_id })),
    ...(inventory?.applications ?? []).filter((row) => row.status === 'completed').map((row) => ({
      id: row.id, at: row.completed_at ?? row.created_at, title: 'Applied · ' + row.applied_acres + ' ac · ' + (inventory?.fields.fields.find((f) => f.id === row.field_id)?.name ?? 'Field'),
      by: row.applicator_name_snapshot ? 'Applicator ' + row.applicator_name_snapshot : '', to: '/fields/' + row.field_id })),
    ...(inventory?.receipts ?? []).filter((row) => row.status === 'received' && row.source !== 'opening_balance').map((row) => ({
      id: row.id, at: row.received_at ?? row.created_at, title: 'Delivery · ' + (row.vendor_name || 'Inventory'), by: '', to: '/inventory' })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5)
  if (!rows.length) return null
  return <><div className="season-line"><strong>Recent activity</strong></div>
    {rows.map((row) => <Link key={row.id} to={row.to}><strong>{row.title}</strong>
      {[row.by, formatFarmDate(farmCalendarDate(new Date(row.at), activeFarm.time_zone))].filter(Boolean).join(' · ')}</Link>)}</>
}

export function MyDay({ today, equipment, inventory, grain, nextUp, priority, changePriority }: {
  today: string; equipment: EquipmentTasksWorkspace | null; inventory: InventoryWorkspace | null; grain: GrainWorkspace | null
  nextUp: TodayNextUpItem[]; priority: string; changePriority(value: string): void
}) {
  const { profile } = useFarmAccess()
  const fields = equipment?.fields ?? inventory?.fields
  const [setup, setSetup] = useTodayPreference('setup', 'auto')
  const [expanded, setExpanded] = useState(false)
  const canSetUp = fields && canEditFarmModule(profile, 'fields')
  const guided = canSetUp && (setup === 'active' || (setup === 'auto' && !fields.fields.some((f) => f.is_active)))
  const open = expanded || guided
  const low = nextUp.filter((row) => row.kind === 'low_inventory')
  const pass = nextUp.find((row) => row.kind === 'program')
  return <>
    <button type="button" className="today-options" aria-expanded={!!open} aria-controls="my-day" aria-label="My day and farm setup"
      onClick={() => { if (guided) setSetup('later'); setExpanded(!open) }}>
      {glyph(open ? 'M6 6l12 12M18 6 6 18' : 'M4 19h16M6 15v-4M12 15V5M18 15V8')}
    </button>
    <div className="day-sheet" id="my-day" hidden={!open}>
      {open && (guided ?
        <Setup onStart={() => setSetup('active')} fields={fields} equipment={equipment} inventory={inventory} year={Number(today.slice(0, 4))} onHide={() => { setSetup('later'); setExpanded(false) }} />
        : <>
          <label>Show first in Next up
            <select value={priority} onChange={(e) => changePriority(e.target.value)}>
              <option value="">Most urgent</option>
              {canAccessFarmModule(profile, 'tasks') && <option value="task">Tasks</option>}
              {canAccessFarmModule(profile, 'equipment') && <option value="service">Service</option>}
              {canAccessFarmModule(profile, 'programs') && <option value="program">Applications</option>}
              {canAccessFarmModule(profile, 'inventory') && <option value="low_inventory">Low inventory</option>}
              {canAccessFarmModule(profile, 'grain') && <option value="grain_alert">Grain alerts</option>}
            </select>
          </label>
          {fields && <Season data={fields} current={today} inventory={inventory} />}
          {grain && <GrainDue grain={grain} today={today} />}
          {pass && !!low.length && <Link to="/inventory"><strong>Low stock · {low.length} {low.length === 1 ? 'product' : 'products'}</strong>{low.slice(0, 3).map((item) => item.detail).join(' · ')}<span>Upcoming work · {pass.detail}</span></Link>}
          <Recent equipment={equipment} inventory={inventory} />
          {canSetUp && <button type="button" onClick={() => setSetup('active')}>Farm setup ›</button>}
          <details><summary>Keep Farm Rx on your phone</summary>
            <p>On iPhone, open Farm Rx in Safari. Choose Share, then Add to Home Screen.</p>
            <p>On Android, open the Chrome menu. Choose Add to Home screen or Install app.</p>
            <p>Open your farm while connected before heading out. Wait for “All changes saved” before switching devices.</p>
          </details>
        </>)}
    </div>
  </>
}
