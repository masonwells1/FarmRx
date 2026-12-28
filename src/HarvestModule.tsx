import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { parseTodayRecordIntent } from './data/todayIntents'
import { FieldPicker } from './components/FieldPicker'
import { useOptionalFarmAccess } from './auth/FarmAccessContext'
import type { FieldChoiceScope } from './data/fieldChoices'
import { focusReminder } from './lib/focusReminder'
import { DraftBoundary, useDraftLock, useFormDrafts } from './components/FormDrafts'
import type { CropAssignment, Field, FieldsData } from './data/fields'
import { canEditHarvest, harvestMaximumDate, harvestRevenue, validateHarvestDraft, yieldDelta, yieldPerAcre, type HarvestDraft, type HarvestRepository } from './data/harvest'
import { loadHarvestComparison, type GrainLoad, type LoadHarvestComparison } from './data/grain'
import { farmerError } from './lib/farmerErrors'
import { farmLocalCalendarDate } from './data/farmDates'
import { SaveReceipt } from './components/SaveReceipt'
import { useSaveReceipt } from './lib/saveReceipt'

const today = () => farmLocalCalendarDate()
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const money = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
const price = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** `readHarvestLoads` is supplied ONLY for a member who can read private financials. Harvest does
 * not decide that itself: a scale ticket is private financial data and this is a screen a worker
 * without financial access uses every day, so the decision lives in one visible place at the
 * composition root and this page simply has no reader to call. */
export function HarvestPage({ harvestRepository, readHarvestLoads }: { harvestRepository: HarvestRepository; readHarvestLoads?: () => Promise<{ loads: GrainLoad[]; complete: boolean }> }) {
  const location = useLocation()
  const navigate = useNavigate()
  const farmAccess = useOptionalFarmAccess()
  const openHarvest = parseTodayRecordIntent(location.state)?.record === 'harvest'
  const [data, setData] = useState<Awaited<ReturnType<HarvestRepository['getData']>> | null>(null)
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear())
  const [error, setError] = useState<string | null>(null)
  const [lastReceiptId, setLastReceiptId] = useState<string | null>(null)
  const receipt = useSaveReceipt(lastReceiptId)
  const [loading, setLoading] = useState(true)
  const reload = async () => { setLoading(true); try { const next = await harvestRepository.getData(); setData(next); setError(null) } catch (caught) { setError(farmerError(caught, 'open harvest records')) } finally { setLoading(false) } }
  useEffect(() => { void reload() }, [])
  // LD-2: the "from loads" figure. A scale ticket is private financial data and Harvest is a screen
  // a worker without financial access uses every day, so this read is issued only when that member
  // can read private financials -- for everyone else no request is made and no figure is shown. A
  // failed read leaves the figure absent rather than breaking a page that is not about grain.
  const [harvestLoads, setHarvestLoads] = useState<GrainLoad[]>([])
  // False when the farm has more contributing tickets than one read returns, or when the answer is
  // not known right now. The figure is a sum, so an incomplete answer is shown as "at least" and the
  // action that would overwrite a typed harvest with it is withheld.
  const [loadsComplete, setLoadsComplete] = useState(true)
  const reloadLoads = async () => {
    if (!readHarvestLoads) { setHarvestLoads([]); setLoadsComplete(true); return }
    try {
      const answer = await readHarvestLoads()
      setHarvestLoads(answer.loads)
      setLoadsComplete(answer.complete)
    } catch { setHarvestLoads([]); setLoadsComplete(true) }
  }
  useEffect(() => { void reloadLoads() }, [readHarvestLoads])
  // Years come from crops on active fields only: a retired field's newer crop must not become the year the page opens on.
  const years = useMemo(() => { if (!data) return []; const active = new Set(data.fieldsData.fields.filter((field) => field.is_active).map((field) => field.id)); return [...new Set(data.fieldsData.crop_assignments.filter((item) => active.has(item.field_id)).map((item) => item.crop_year))].sort((a, b) => b - a) }, [data])
  // The newest year with crops is the effective year from the first render, so a Today harvest intent opens a real crop even
  // when nothing is assigned for the browser's calendar year; the effect only settles the picker's stored value to match.
  const effectiveYear = years.length && !years.includes(selectedYear) ? years[0] : selectedYear
  useEffect(() => { if (effectiveYear !== selectedYear) setSelectedYear(effectiveYear) }, [effectiveYear, selectedYear])
  if (loading && !data) return <section className="page harvest-page"><p className="loading-state">Loading harvest records…</p></section>
  if (!data) return <section className="page harvest-page"><h1>Harvest</h1><p className="form-error">{error ?? 'Farm Rx could not load harvest records.'}</p><button className="secondary-action" onClick={() => void reload()}>Try again</button></section>
  const fields = data.fieldsData.fields.filter((field) => field.is_active)
  const requestedFieldId = new URLSearchParams(location.search).get('field')
  const requestedField = requestedFieldId ? fields.find((field) => field.id === requestedFieldId) ?? null : null
  const eligibleFields = fields.filter((field) => data.fieldsData.crop_assignments.some((item) => item.field_id === field.id && item.crop_year === effectiveYear))
  const context = farmAccess?.profile.operationContext
  const scope: FieldChoiceScope | null = context && context.farmId === data.fieldsData.farm.id ? { projectRef: context.projectRef, userId: context.userId, farmId: context.farmId, serverEpoch: context.serverEpoch } : null
  const targetFieldId = openHarvest ? requestedField?.id ?? (!requestedFieldId && eligibleFields.length === 1 ? eligibleFields[0].id : null) : null
  function chooseField(fieldId: string) { const search = new URLSearchParams(); search.set('field', fieldId); navigate({ pathname: location.pathname, search: `?${search.toString()}` }, { state: location.state }) }
  const applySaved = (saved: { crop_assignment_id: string; harvested_bushels: number | null; harvest_date: string | null; actual_price_per_bu: number | null; updated_at: string }) => setData((current) => current ? { ...current, fieldsData: { ...current.fieldsData, crop_assignments: current.fieldsData.crop_assignments.map((assignment) => assignment.id === saved.crop_assignment_id ? { ...assignment, harvested_bushels: saved.harvested_bushels, harvest_date: saved.harvest_date, actual_price_per_bu: saved.actual_price_per_bu, updated_at: saved.updated_at } : assignment) } } : current)
  return <section className="page harvest-page"><header className="page-heading harvest-heading"><div><h1>Harvest</h1><p>Bushels harvested and yield history, by field.</p></div><label className="harvest-year">Crop year<select value={effectiveYear} onChange={(event) => setSelectedYear(Number(event.target.value))}>{years.length ? years.map((year) => <option key={year} value={year}>{year}</option>) : <option value={effectiveYear}>{effectiveYear}</option>}</select></label></header>{error && <p className="form-error">{error}</p>}<SaveReceipt state={receipt} />{!fields.length ? <section className="empty-state"><h2>Add your first field to start harvest tracking.</h2>{canEditHarvest(data.viewer.role) && <Link className="primary-action" to="/fields/new">Add a field</Link>}</section> : <><FieldPicker fields={openHarvest ? eligibleFields : fields} allFields={fields} scope={scope} selectedFieldId={requestedField?.id} label={openHarvest && !requestedFieldId && eligibleFields.length > 1 ? 'Choose a field for harvest' : 'Find a field'} onSelect={chooseField} />{requestedFieldId && !requestedField && <p className="form-error" role="status">That field is no longer available in this farm. Choose another field to see its records.</p>}{openHarvest && requestedField && !eligibleFields.some((field) => field.id === requestedField.id) && <p className="form-error" role="status">There is no crop assigned to this field for {effectiveYear}. Change the crop year or choose a field with a crop.</p>}{openHarvest && !requestedFieldId && eligibleFields.length > 1 && <p className="field-picker-prompt" role="status">Choose a field above to start a harvest entry.</p>}<div className="harvest-list">{fields.map((field) => <HarvestFieldCard key={field.id + ':' + effectiveYear} field={field} fieldsData={data.fieldsData} selectedYear={effectiveYear} canEdit={canEditHarvest(data.viewer.role)} harvestLoads={harvestLoads} loadsComplete={loadsComplete} harvestRequest={field.id === targetFieldId ? location.key : null} cardRef={requestedField?.id === field.id ? focusReminder : undefined} repository={harvestRepository} onSaved={async (saved) => { applySaved(saved); if (!saved.pending) await reload(); await reloadLoads() }} onError={setError} onReceipt={setLastReceiptId} />)}</div></>}</section>
}

function HarvestFieldCard({ field, fieldsData, selectedYear, canEdit, harvestLoads, loadsComplete, harvestRequest, cardRef, repository, onSaved, onError, onReceipt }: { field: Field; fieldsData: FieldsData; selectedYear: number; canEdit: boolean; harvestLoads: GrainLoad[]; loadsComplete: boolean; harvestRequest: string | null; cardRef?: (node: HTMLElement | null) => void; repository: HarvestRepository; onSaved: (saved: Awaited<ReturnType<HarvestRepository['saveHarvest']>>) => Promise<void>; onError: (error: string | null) => void; onReceipt: (id: string) => void }) {
  const drafts = useFormDrafts()
  const commodities = new Map(fieldsData.commodities.map((item) => [item.id, item.name]))
  const crops = fieldsData.crop_assignments.filter((item) => item.field_id === field.id && item.crop_year === selectedYear).sort((a, b) => a.planting_sequence - b.planting_sequence)
  const [editing, setEditing] = useState<CropAssignment | null>(null)
  useEffect(() => {
    if (harvestRequest && canEdit && crops.length === 1) setEditing((current) => current ?? crops[0])
  }, [harvestRequest])
  const history = fieldsData.crop_assignments.filter((item) => item.field_id === field.id && item.crop_year < selectedYear && item.harvested_bushels !== null).sort((a, b) => b.crop_year - a.crop_year)
  return <article ref={cardRef} tabIndex={-1} className="harvest-card"><header className="harvest-card-head"><div><h2>{field.name}</h2><p>{number.format(field.total_acres)} ac</p></div><span>{selectedYear} crops</span></header>{harvestRequest && crops.length > 1 && !editing && <p className="card-empty">Choose the crop you harvested below.</p>}{crops.length ? <div className="harvest-crops">{crops.map((crop) => <section className="harvest-crop" key={crop.id}><div className="harvest-crop-main"><h3>{commodities.get(crop.commodity_id) ?? 'Crop'}</h3><p>{number.format(crop.planted_acres)} ac planted{crop.expected_yield_per_acre === null ? '' : ` · ${number.format(crop.expected_yield_per_acre)} bu/ac expected`}</p><HarvestResults crop={crop} /><LoadsHarvestLine crop={crop} harvestLoads={harvestLoads} loadsComplete={loadsComplete} canEdit={canEdit} onUseLoadTotal={async (bushels) => { try { onReceipt(crop.id); const saved = await repository.saveHarvest({ crop_assignment_id: crop.id, harvested_bushels: bushels, harvest_date: crop.harvest_date, actual_price_per_bu: crop.actual_price_per_bu, expected_updated_at: crop.updated_at }); onError(null); await onSaved(saved) } catch (caught) { onError(farmerError(caught, 'use the load total')) } }} /></div>{canEdit && <button className="secondary-action harvest-enter" type="button" onClick={() => { setEditing(editing?.id === crop.id ? null : crop); onError(null) }}>{editing?.id === crop.id ? 'Close' : crop.harvested_bushels === null ? 'Enter harvest' : 'Edit harvest'}</button>}{editing?.id === crop.id && <DraftBoundary key={crop.id} name={'harvest:' + crop.id}><HarvestForm crop={crop} drafts={drafts} save={async (draft) => { try { onReceipt(draft.crop_assignment_id); const saved = await repository.saveHarvest(draft); drafts?.clear(`harvest:${field.id}:${crop.id}`); setEditing(null); onError(null); await onSaved(saved); return true } catch (caught) { onError(farmerError(caught, 'save this harvest entry')); return false } }} cancel={() => { drafts?.clear(`harvest:${field.id}:${crop.id}`); setEditing(null) }} /></DraftBoundary>}</section>)}</div> : <p className="card-empty">No crops are assigned to this field for {selectedYear}.</p>}<section className="yield-history"><h3>Yield history</h3>{history.length ? <div className="yield-history-strip">{history.map((crop) => { const actual = yieldPerAcre(crop.harvested_bushels, crop.planted_acres); return <span key={crop.id}><strong>{crop.crop_year} · {commodities.get(crop.commodity_id) ?? 'Crop'}</strong><em>{actual === null ? '—' : `${number.format(actual)} bu/ac`}</em></span> })}</div> : <p className="card-empty">No prior harvested yields recorded for this field.</p>}</section></article>
}

/** LD-2: the bushels this crop has from scale tickets, beside the total the farmer typed.
 *
 * The two are deliberately NOT merged. crop_assignments.harvested_bushels is one replaceable total
 * that this page overwrites whole, so a load that incremented it would be erased by the next manual
 * entry or double-counted by it. Load contributions live only in grain_loads, and the farmer decides
 * whether to adopt them -- "Use load total" writes the derived sum through this same harvest save,
 * as a replacement they confirmed, and voiding a load afterwards changes only the figure below and
 * never the total they accepted. */
function LoadsHarvestLine({ crop, harvestLoads, loadsComplete, canEdit, onUseLoadTotal }: { crop: CropAssignment; harvestLoads: GrainLoad[]; loadsComplete: boolean; canEdit: boolean; onUseLoadTotal: (bushels: number) => Promise<void> }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const comparison: LoadHarvestComparison = loadHarvestComparison(harvestLoads, crop.id, crop.harvested_bushels)
  if (comparison.loadCount === 0) return null
  const ticketWord = comparison.loadCount === 1 ? 'ticket' : 'tickets'
  return <div className="harvest-from-loads">
    <p><strong>{loadsComplete ? "" : "at least "}{number.format(comparison.fromLoads)} bu from loads</strong> <span>({comparison.loadCount} {ticketWord})</span></p>
    {/* A sum that may be short must never be offered as a replacement for a figure the farmer typed. */}
    {!loadsComplete && <p className="harvest-from-loads-diff">This farm has more loads than Farm Rx can add up at once, so the real total is at least this much.</p>}
    {loadsComplete && comparison.difference !== null && comparison.difference !== 0 && (
      <p className="harvest-from-loads-diff">
        {comparison.difference > 0
          ? `${number.format(comparison.difference)} bu more than the total you typed.`
          : `${number.format(Math.abs(comparison.difference))} bu less than the total you typed.`}
      </p>
    )}
    {canEdit && loadsComplete && !confirming && (
      <button className="text-action" type="button" onClick={() => setConfirming(true)}>Use load total</button>
    )}
    {canEdit && confirming && (
      <div className="harvest-from-loads-confirm">
        <p>{crop.harvested_bushels === null
          ? `Record ${number.format(comparison.fromLoads)} bu as this crop's harvest?`
          : `Replace the ${number.format(crop.harvested_bushels)} bu you typed with ${number.format(comparison.fromLoads)} bu from loads?`}</p>
        <button className="primary-action" type="button" disabled={busy} onClick={async () => { setBusy(true); try { await onUseLoadTotal(comparison.fromLoads); setConfirming(false) } finally { setBusy(false) } }}>Use load total</button>
        <button className="secondary-action" type="button" disabled={busy} onClick={() => setConfirming(false)}>Keep what I typed</button>
      </div>
    )}
  </div>
}

function HarvestResults({ crop }: { crop: CropAssignment }) {
  const actual = yieldPerAcre(crop.harvested_bushels, crop.planted_acres)
  if (actual === null) return null
  const delta = yieldDelta(actual, crop.expected_yield_per_acre)
  const revenue = harvestRevenue(crop.harvested_bushels, crop.actual_price_per_bu, crop.expected_price_per_bu)
  return <div className="harvest-results"><span><small>Actual yield/ac</small><strong>{number.format(actual)} bu/ac</strong></span><span className={delta === null ? '' : delta >= 0 ? 'over-plan' : 'under-plan'}><small>Against plan</small><strong>{delta === null ? 'No expected yield set' : delta >= 0 ? `+${number.format(delta)} bu/ac over plan` : `${number.format(Math.abs(delta))} bu/ac under plan`}</strong></span><span><small>Actual revenue</small><strong>{revenue === null ? 'No price entered' : `${money.format(revenue.value)} (${revenue.priceSource} price)`}</strong></span></div>
}

function HarvestForm({ crop, drafts, save, cancel }: { crop: CropAssignment; drafts: ReturnType<typeof useFormDrafts>; save: (draft: HarvestDraft) => Promise<boolean>; cancel: () => void }) {
  const draftKey = `harvest:${crop.field_id}:${crop.id}`
  type PendingHarvest = { updatedAt: string; bushels: string; harvestDate: string; actualPrice: string }
  const prior = drafts?.get<PendingHarvest>(draftKey)
  const submitLock = useDraftLock('harvest:' + crop.id); const [submitting, setSubmitting] = useState(false); const [message, setMessage] = useState<string | null>(null)
  if (prior && prior.updatedAt !== crop.updated_at) {
    return <div className="harvest-form" role="status">
      <p>The crop changed while you were away. Your unfinished harvest was {prior.bushels || '—'} bu on {prior.harvestDate || 'no date'}, at {prior.actualPrice || '—'} per bu. Check the latest figures before entering it again.</p>
      <button type="button" className="secondary-action" onClick={cancel}>Discard old draft</button>
    </div>
  }
  function keep(next: Partial<PendingHarvest>) {
    const current = drafts?.get<PendingHarvest>(draftKey)
    drafts?.set(draftKey, { updatedAt: crop.updated_at, bushels: String(crop.harvested_bushels ?? ''), harvestDate: crop.harvest_date ?? today(), actualPrice: String(crop.actual_price_per_bu ?? ''), ...current, ...next })
  }
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!submitLock.current.acquire()) return; try { const form = new FormData(event.currentTarget); const bushels = String(form.get('bushels') ?? '').trim(); const harvestDate = String(form.get('harvestDate') ?? '').trim(); const actualPrice = String(form.get('actualPrice') ?? '').trim(); const draft: HarvestDraft = { crop_assignment_id: crop.id, harvested_bushels: bushels === '' ? null : Number(bushels), harvest_date: harvestDate || null, actual_price_per_bu: actualPrice === '' ? null : Number(actualPrice), expected_updated_at: crop.updated_at }; const validation = validateHarvestDraft(draft); if (validation) { setMessage(validation); return } if (draft.harvest_date && crop.planting_date && draft.harvest_date < crop.planting_date) { setMessage('Harvest date cannot be before the planting date.'); return } setSubmitting(true); setMessage(null); await save(draft) } finally { setSubmitting(false); submitLock.current.release() } }
  return <form inert={submitting} className="harvest-form" onSubmit={submit}><h3>Enter harvest</h3><label>Harvested bushels<input name="bushels" type="number" min="0" step="0.01" inputMode="decimal" defaultValue={prior?.bushels ?? crop.harvested_bushels ?? ''} onChange={(event) => keep({ bushels: event.currentTarget.value })} autoFocus /></label><label>Harvest date<input name="harvestDate" type="date" min={crop.planting_date ?? undefined} max={harvestMaximumDate()} defaultValue={prior?.harvestDate ?? crop.harvest_date ?? today()} onChange={(event) => keep({ harvestDate: event.currentTarget.value })} /></label><label>Actual price per bu <span>(optional)</span><input name="actualPrice" type="number" min="0" step="0.000001" inputMode="decimal" defaultValue={prior?.actualPrice ?? crop.actual_price_per_bu ?? ''} onChange={(event) => keep({ actualPrice: event.currentTarget.value })} placeholder={crop.expected_price_per_bu === null ? 'No expected price' : `Expected ${price.format(crop.expected_price_per_bu)}`} /></label>{message && <p className="form-error">{message}</p>}<div className="phone-form-save-bar"><button className="primary-action" disabled={submitting}>{submitting ? 'Saving…' : 'Save harvest'}</button><button className="secondary-action" type="button" onClick={cancel}>Cancel</button></div></form>
}
