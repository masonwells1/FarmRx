import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { confirmDialog } from './components/ConfirmDialog'
import { FieldPicker } from './components/FieldPicker'
import { useOptionalFarmAccess } from './auth/FarmAccessContext'
import type { Field, FieldsData, FieldsRepository } from './data/fields'
import { FIELD_LOG_DELETED_EDIT_MESSAGE, FIELD_LOG_OFFLINE_DELETE_MESSAGE, fieldLogMaximumObservedOn, isFieldLogDeletedEntryRefusal, validateFieldLogDraft, type FieldLogData, type FieldLogEntry, type FieldLogEntryDraft, type FieldLogRepository, type FarmViewerRole } from './data/fieldLog'
import { canEditFieldLog } from './data/SupabaseFieldLogRepository'
import { growingDegreeDays, weatherService } from './data/weatherService'
import { WeatherCredit } from './components/WeatherCredit'
import { farmerError } from './lib/farmerErrors'
import { formatFarmDate } from './lib/farmDate'
import { farmLocalCalendarDate } from './data/farmDates'
import { parseTodayRecordIntent } from './data/todayIntents'
import type { FieldChoiceScope } from './data/fieldChoices'
import { focusReminder } from './lib/focusReminder'
import { DraftBoundary, useDraftLock, useFormDrafts } from './components/FormDrafts'
import { createSubmitLockMap } from './lib/submitLock'
import { NeedsAttentionList } from './components/NeedsAttentionList'
import { getNeedsAttentionVersion, readNeedsAttention, subscribeNeedsAttention } from './data/needsAttentionStore'

const today = () => farmLocalCalendarDate()
const inches = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** An entry this page's forms saved or kept on the device, with how many reloads had started when it was kept. */
type LocalEntry = { entry: FieldLogEntry; readsBefore: number }
/** Whether a local entry still shows after a reload. An answer from the device's saved copy settles nothing, except that a
 * write waiting on this device for the same entry (another tab's edit or delete) replaces a confirmed local copy. A live answer from a
 * reload that started after the entry was kept settles it, unless it is still waiting on the device: the server's rows
 * then show, so an entry deleted on another phone goes away instead of keeping an Edit button that would save it back. */
function staysLocal(local: LocalEntry, log: FieldLogData, read: number) {
  if (log.offline) return local.entry.pending === true || !(log.waitingIds ? log.waitingIds.includes(local.entry.id) : log.entries.some((entry) => entry.id === local.entry.id && entry.pending))
  if (read <= local.readsBefore) return true
  return local.entry.pending === true && (log.waitingIds?.includes(local.entry.id) ?? true)
}
/** Saves and deletes the server refused that now wait in Needs attention instead of the queue: the saves by the queued
 * change they came from (and by entry, for a waiting row that does not name its change), the deletes by entry. */
function parkedIds(queueKey: string | null) {
  const saves = new Set<string>(); const saveOperations = new Set<string>(); const deletes = new Set<string>()
  if (typeof window === 'undefined' || !queueKey) return { saves, saveOperations, deletes }
  for (const record of readNeedsAttention(window.localStorage, queueKey)) {
    const entry = record.entry as { kind?: unknown; draft?: { id?: unknown }; entryId?: unknown } | null
    if (entry?.kind === 'saveEntry' && typeof entry.draft?.id === 'string') { saves.add(entry.draft.id); saveOperations.add(record.id) }
    if (entry?.kind === 'deleteEntry' && typeof entry.entryId === 'string') deletes.add(entry.entryId)
  }
  return { saves, saveOperations, deletes }
}
/** The server's order for timeline rows: newest date, then newest created, then id. Created times are compared as
 * instants because the server's stamps and the device's are written differently. */
const createdTime = (entry: FieldLogEntry) => Date.parse(entry.created_at) || 0
const serverOrder = (a: FieldLogEntry, b: FieldLogEntry) => b.observed_on.localeCompare(a.observed_on) || createdTime(b) - createdTime(a) || a.id.localeCompare(b.id)

export function FieldLogPage({ fieldLogRepository, fieldsRepository }: { fieldLogRepository: FieldLogRepository; fieldsRepository: FieldsRepository }) {
  const location = useLocation()
  const navigate = useNavigate()
  const farmAccess = useOptionalFarmAccess()
  const openRainfall = parseTodayRecordIntent(location.state)?.record === 'rainfall'
  // Entries this page's forms saved or kept on the device. They show in each field's timeline, over the reload's copy,
  // until a reload settles them (staysLocal): a reload that loses signal answers from the copy saved on this device,
  // which may not have them yet (keeping that copy current is best effort).
  const [localEntries, setLocalEntries] = useState<LocalEntry[]>([])
  const readsStarted = useRef(0); const readsApplied = useRef(0)
  const addLocal = (results: FieldLogEntry[]) => { const readsBefore = readsStarted.current; setLocalEntries((current) => [...current.filter((local) => !results.some((next) => next.id === local.entry.id)), ...results.map((entry) => ({ entry, readsBefore }))]) }
  const [fieldsData, setFieldsData] = useState<FieldsData | null>(null); const [entries, setEntries] = useState<FieldLogEntry[]>([]); const [role, setRole] = useState<FarmViewerRole>('read_only'); const [attentionQueueKey, setAttentionQueueKey] = useState<string | null>(null); const [error, setError] = useState<string | null>(null); const [loading, setLoading] = useState(true)
  // An answer from a reload older than one already applied is ignored, success or failure, so it cannot put back rows
  // from before a save or show a stale error.
  const reload = async () => {
    readsStarted.current += 1; const read = readsStarted.current
    setLoading(true)
    try {
      const [fields, log, queueKey] = await Promise.all([fieldsRepository.getData(), fieldLogRepository.getData(), fieldLogRepository.getNeedsAttentionQueueKey?.().catch(() => null) ?? Promise.resolve(null)])
      if (read < readsApplied.current) return
      readsApplied.current = read
      setFieldsData(fields); setEntries(log.entries); setLocalEntries((current) => current.filter((local) => staysLocal(local, log, read))); setRole(log.viewer.role); setAttentionQueueKey(queueKey); setError(null)
    } catch (caught) {
      if (read < readsApplied.current) return
      setError(farmerError(caught, 'open the field log'))
    } finally { setLoading(false) }
  }
  useEffect(() => { void reload() }, [])
  // A refused save moves to Needs attention while the page is open, in this tab or another; it then shows there, not as
  // "Not sent yet" in a timeline, and the page reloads so a row an offline reload showed in place of the server's comes back.
  const attentionVersion = useSyncExternalStore(subscribeNeedsAttention, getNeedsAttentionVersion, getNeedsAttentionVersion)
  const firstAttentionVersion = useRef(attentionVersion)
  useEffect(() => { if (attentionVersion !== firstAttentionVersion.current) void reload() }, [attentionVersion])
  if (loading && !fieldsData) return <section className="page field-log-page"><p className="loading-state">Loading field log…</p></section>
  if (!fieldsData) return <section className="page field-log-page"><h1>Field Log</h1><p className="form-error">{error ?? 'Farm Rx could not load the field log.'}</p><button className="secondary-action" onClick={() => void reload()}>Try again</button></section>
  const activeFields = fieldsData.fields.filter((field) => field.is_active)
  const requestedFieldId = new URLSearchParams(location.search).get('field')
  const requestedField = requestedFieldId ? activeFields.find((field) => field.id === requestedFieldId) ?? null : null
  const choiceContext = farmAccess?.profile.operationContext
  const choiceScope: FieldChoiceScope | null = choiceContext?.farmId === fieldsData.farm.id
    ? { projectRef: choiceContext.projectRef, userId: choiceContext.userId, farmId: choiceContext.farmId, serverEpoch: choiceContext.serverEpoch }
    : null
  const autoRainField = openRainfall && !requestedFieldId && activeFields.length === 1 ? activeFields[0] : null
  const rainFieldId = openRainfall ? requestedField?.id ?? autoRainField?.id : null
  function chooseField(fieldId: string) {
    const search = new URLSearchParams()
    search.set('field', fieldId)
    navigate({ pathname: location.pathname, search: `?${search.toString()}` }, { state: location.state })
  }
  const fieldNames = new Map(fieldsData.fields.map((field) => [field.id, field.name]))
  const parked = parkedIds(attentionQueueKey)
  // A refused save shows only in Needs attention: not from this page's forms, nor from a reload that laid it over the rows.
  // A later change to the same entry still waiting on this device is a different queued change: it shows as not sent yet,
  // so the entry does not vanish while a reload shows that waiting change in place of the server's row.
  const notParked = (entry: FieldLogEntry) => !(entry.pending && (entry.operationId ? parked.saveOperations.has(entry.operationId) : parked.saves.has(entry.id)))
  const shownLocal = localEntries.map((local) => local.entry).filter(notParked)
  const retry = fieldLogRepository.retryNeedsAttention ? async (row: { queueKey: string; id: string }) => { const waiting = await fieldLogRepository.retryNeedsAttention!(row.queueKey, row.id); if (waiting) addLocal([waiting]) } : undefined
  // A dismissed change is let go, so this page's own copy of it goes too: otherwise an answer without signal, which keeps
  // every waiting copy, would go on showing it as not sent yet.
  const dismiss = fieldLogRepository.dismissNeedsAttention ? async (row: { queueKey: string; id: string }) => { await fieldLogRepository.dismissNeedsAttention!(row.queueKey, row.id); setLocalEntries((current) => current.filter((local) => local.entry.operationId !== row.id)) } : undefined
  const fieldName = (entry: unknown) => { const draft = entry && typeof entry === 'object' ? (entry as { draft?: unknown }).draft : null; const fieldId = draft && typeof draft === 'object' ? (draft as { field_id?: unknown }).field_id : null; return typeof fieldId === 'string' ? fieldNames.get(fieldId) ?? null : null }
  return <section className="page field-log-page"><header className="page-heading"><div><h1>Field Log</h1><p>Rain totals and notes, by field.</p></div></header>{error && <p className="form-error">{error}</p>}<NeedsAttentionList module="fieldLog" queueKey={attentionQueueKey} onChanged={reload} onRetry={retry} onDismiss={dismiss} fieldName={fieldName} />{!activeFields.length ? <section className="empty-state"><h2>Add your first field to start a field log.</h2>{canEditFieldLog(role) && <Link className="primary-action" to="/fields/new">Add a field</Link>}</section> : <><FieldPicker fields={activeFields} scope={choiceScope} selectedFieldId={requestedField?.id} label={openRainfall && !requestedFieldId && activeFields.length > 1 ? 'Choose a field for rainfall' : 'Find a field'} onSelect={chooseField} />{requestedFieldId && !requestedField && <p className="form-error" role="status">That field is no longer available in this farm. Choose another field to see its records.</p>}{openRainfall && !requestedFieldId && activeFields.length > 1 && <p className="field-picker-prompt" role="status">Choose a field above to start a rainfall entry.</p>}
    {canEditFieldLog(role) && activeFields.length > 1 && <DraftBoundary name="rain:several"><MultiFieldRain fields={activeFields} repository={fieldLogRepository} refresh={reload} onSaved={addLocal} /></DraftBoundary>}
    <div className="field-log-list">{activeFields.map((field) => <FieldCard key={field.id} field={field} entries={entries.filter((entry) => entry.field_id === field.id && notParked(entry))} assignments={fieldsData.crop_assignments} canEdit={canEditFieldLog(role)} rainRequest={openRainfall && rainFieldId === field.id && canEditFieldLog(role) ? location.key : null} cardRef={requestedField?.id === field.id ? focusReminder : undefined} repository={fieldLogRepository} refresh={reload} local={shownLocal.filter((entry) => entry.field_id === field.id)} parkedDeletes={parked.deletes} onSaved={(saved) => addLocal([saved])} />)}</div></>}</section>
}

/** One rain total for several fields at once. Each chosen field gets its own ordinary rainfall entry through the same
 * repository save as the per-field form, one after another, so a field that fails is named and the rest are kept. */
function MultiFieldRain({ fields, repository, refresh, onSaved }: { fields: Field[]; repository: FieldLogRepository; refresh: () => Promise<void>; onSaved: (entries: FieldLogEntry[]) => void }) {
  type Batch = { ids: string[]; date: string; rainfall?: string; note?: string }
  const session = useFormDrafts()
  const key = 'rain:several'
  const prior = session?.get<Batch>(key)
  const submitLock = useDraftLock(key)
  const [open, setOpen] = useState(!!prior)
  const [chosen, setChosen] = useState(() => new Set(prior?.ids.filter(id => fields.some(field => field.id === id))))
  function keep(change: Partial<Batch>) {
    session?.set<Batch>(key, { ids: [...chosen], date: today(), ...session.get<Batch>(key), ...change })
  }
  function choose(next: Set<string>) {
    setChosen(next)
    keep({ ids: [...next] })
  }
  function close() {
    session?.clear(key)
    setChosen(new Set())
    setOpen(false)
    setMessage(null)
  }
  const [submitting, setSubmitting] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  function toggle(id: string) {
    const next = new Set(chosen)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    choose(next)
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!submitLock.current.acquire()) return
    const form = new FormData(event.currentTarget)
    const rainfall = String(form.get('rainfall') ?? '').trim()
    const note = String(form.get('note') ?? '').trim()
    const targets = fields.filter((field) => chosen.has(field.id))
    if (!targets.length) { setMessage('Pick at least one field.'); submitLock.current.release(); return }
    const drafts: Array<{ field: Field; draft: FieldLogEntryDraft }> = targets.map((field) => ({ field, draft: { field_id: field.id, entry_type: 'rainfall', observed_on: String(form.get('date')), rainfall_in: rainfall === '' ? null : Number(rainfall), note: note || null } }))
    const validation = validateFieldLogDraft(drafts[0].draft)
    if (validation) { setMessage(validation); submitLock.current.release(); return }
    setSubmitting(true); setMessage(null); setResult(null)
    const saved: string[] = []; const queued: string[] = []; const failed: string[] = []; const failedIds: string[] = []; const results: FieldLogEntry[] = []
    try {
      for (const { field, draft } of drafts) {
        try { const entry = await repository.saveEntry(draft); results.push(entry); if (entry.pending) queued.push(field.name); else saved.push(field.name) }
        catch { failed.push(field.name); failedIds.push(field.id) }
      }
      const parts = [
        saved.length ? `Saved for ${saved.join(', ')}.` : '',
        queued.length ? `Kept on this device for ${queued.join(', ')}; Farm Rx checks your access before sending.` : '',
        failed.length ? `Not saved for ${failed.join(', ')}. Try those again.` : '',
      ].filter(Boolean)
      setResult(parts.join(' '))
      // Saved and kept entries go into the timeline now, so a reload that loses signal afterwards cannot hide them.
      if (results.length) onSaved(results)
      if (failed.length) {
        setChosen(new Set(failedIds))
        keep({ ids: failedIds, date: String(form.get('date')), rainfall, note })
      } else close()
      await refresh().catch(() => undefined)
    } finally { setSubmitting(false); submitLock.current.release() }
  }
  return <section className="multi-rain">
    {!open && <button className="secondary-action" type="button" onClick={() => { setOpen(true); setResult(null) }}>Add rain to several fields</button>}
    {result && <p className="field-log-pending" role="status">{result}</p>}
    {open && <form className="field-log-form multi-rain-form" onSubmit={submit}>
      <h3>Add rain to several fields</h3>
      <fieldset className="wide multi-rain-fields" disabled={submitting}><legend>Fields</legend>
        <div className="multi-rain-picks">{fields.map((field) => <label key={field.id} className="check-label"><input type="checkbox" checked={chosen.has(field.id)} onChange={() => toggle(field.id)} /> {field.name}</label>)}</div>
        <button type="button" className="secondary-action" onClick={() => choose(chosen.size === fields.length ? new Set() : new Set(fields.map((field) => field.id)))}>{chosen.size === fields.length ? 'Clear all' : 'Pick all fields'}</button>
      </fieldset>
      <label>Date<input name="date" type="date" max={fieldLogMaximumObservedOn()} defaultValue={prior?.date ?? today()} onChange={event => keep({ date: event.currentTarget.value })} required disabled={submitting} /></label>
      <label>Rainfall (inches)<input name="rainfall" type="number" min="0" max="100" step="0.01" inputMode="decimal" defaultValue={prior?.rainfall} onChange={event => keep({ rainfall: event.currentTarget.value })} required disabled={submitting} /></label>
      <label className="wide">Optional note<textarea name="note" maxLength={500} defaultValue={prior?.note} onChange={event => keep({ note: event.currentTarget.value })} disabled={submitting} /></label>
      {message && <p className="form-error">{message}</p>}
      <div><button className="primary-action" disabled={submitting}>{submitting ? 'Saving…' : chosen.size ? `Save rain for ${chosen.size} field${chosen.size === 1 ? '' : 's'}` : 'Save rain'}</button><button type="button" className="secondary-action" disabled={submitting} onClick={close}>Cancel</button></div>
    </form>}
  </section>
}

function FieldCard({ field, entries, assignments, canEdit, rainRequest, cardRef, repository, refresh, local, parkedDeletes, onSaved }: { field: Field; entries: FieldLogEntry[]; assignments: FieldsData['crop_assignments']; canEdit: boolean; rainRequest: string | null; cardRef?: (node: HTMLElement | null) => void; repository: FieldLogRepository; refresh: () => Promise<void>; local: FieldLogEntry[]; parkedDeletes: Set<string>; onSaved: (entry: FieldLogEntry) => void }) {
  const drafts = useFormDrafts(); const deleteLocks = useRef(createSubmitLockMap()); const [mode, setMode] = useState<'rainfall' | 'note' | null>(null); const [editing, setEditing] = useState<FieldLogEntry | null>(null); const [startFrom, setStartFrom] = useState<FieldLogEntryDraft | null>(null); const [copy, setCopy] = useState(0); const [deletedIds, setDeletedIds] = useState<Set<string>>(() => new Set()); const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<string | null>(null); const year = new Date().getFullYear(); const timelineEntries = [...local, ...entries.filter((entry) => !local.some((kept) => kept.id === entry.id))].filter((entry) => !deletedIds.has(entry.id) || parkedDeletes.has(entry.id)).sort(serverOrder); const season = timelineEntries.filter((entry) => entry.entry_type === 'rainfall' && entry.observed_on >= `${year}-01-01` && entry.observed_on <= today()).reduce((sum, entry) => sum + (entry.rainfall_in ?? 0), 0)
  async function repeatRain(entry: FieldLogEntry) {
    const key = draftKey('rainfall')
    if (drafts?.get(key) && !await confirmDialog({
      title: 'Replace unfinished rain entry?',
      body: 'This replaces the amount and note you were entering for ' + field.name + '. Your saved records stay unchanged.',
      confirmLabel: 'Replace entry',
    })) return
    const date = today()
    drafts?.set(key, { date, rainfall: String(entry.rainfall_in ?? ''), note: entry.note ?? '' })
    setEditing(null)
    setError(null)
    setMode('rainfall')
    setCopy((count) => count + 1)
    setStartFrom({ field_id: field.id, entry_type: 'rainfall', observed_on: date, rainfall_in: entry.rainfall_in, note: entry.note })
  }
  const draftKey = (type: 'rainfall' | 'note', id = 'new') => `field-log:${field.id}:${type}:${id}`
  useEffect(() => {
    if (rainRequest && !editing) setMode((current) => current ?? 'rainfall')
  }, [rainRequest])
  // A delete the server refused leaves this card's hidden list, so the entry stays shown after the farmer dismisses it, and
  // the card stops saying it will finish syncing.
  useEffect(() => { if ([...parkedDeletes].some((id) => deletedIds.has(id))) { setDeletedIds((current) => new Set([...current].filter((id) => !parkedDeletes.has(id)))); setNotice(null) } })
  const plantingDate = useMemo(() => assignments.filter((assignment) => assignment.field_id === field.id && assignment.crop_year === year && !!assignment.planting_date).map((assignment) => assignment.planting_date!).sort()[0] ?? null, [assignments, field.id, year])
  async function save(draft: FieldLogEntryDraft) { try { const saved = await repository.saveEntry(draft); drafts?.clear(draftKey(draft.entry_type, draft.id ?? 'new')); setMode(null); setEditing(null); setStartFrom(null); setError(null); onSaved(saved.pending && editing?.id === saved.id ? { ...saved, created_at: editing.created_at } : saved); if (saved.pending) return true; await refresh(); return true } catch (caught) {
    // The entry was deleted elsewhere: the card hides it at once, as it does an entry deleted here (the reload below may
    // lose signal and leave this page's own copy of it), and what the farmer typed reopens as a new entry.
    if (isFieldLogDeletedEntryRefusal(caught)) { const goneId = draft.id; if (goneId) setDeletedIds((current) => new Set(current).add(goneId)); drafts?.clear(draftKey(draft.entry_type, draft.id ?? 'new')); setEditing(null); setStartFrom(draft); setMode(draft.entry_type); setError(FIELD_LOG_DELETED_EDIT_MESSAGE); await refresh().catch(() => undefined); return false }
    setError(farmerError(caught, 'save this field log entry')); return false } }
  async function remove(entry: FieldLogEntry) { const deleteLock = deleteLocks.current.get(entry.id); if (!deleteLock.acquire()) return; if (!(await confirmDialog({ title: 'Delete this field log entry?', body: 'It is removed from the field log for good.', confirmLabel: 'Delete entry', destructive: true }))) { deleteLock.release(); return } try { const receipt = await repository.deleteEntry(entry.id); setDeletedIds((current) => new Set(current).add(entry.id)); setError(null); if (receipt.pending) { setNotice(FIELD_LOG_OFFLINE_DELETE_MESSAGE); return } setNotice(null); await refresh() } catch (caught) { setError(farmerError(caught, 'delete this field log entry')) } finally { deleteLock.release() } }
  return <article ref={cardRef} tabIndex={-1} className="field-log-card"><header className="field-log-card-head"><div><h2>{field.name}</h2><p>{field.total_acres.toLocaleString()} acres</p></div><div className="rain-total"><span>{year} season</span><strong>{inches.format(season)} in</strong></div></header>{!mode && !editing && <Gdd field={field} plantingDate={plantingDate} />}{canEdit && !editing && <div className="field-log-actions"><button className="primary-action" onClick={() => { setMode('rainfall'); setEditing(null); setStartFrom(null); setError(null) }}>Add rain</button><button className="secondary-action" onClick={() => { setMode('note'); setEditing(null); setStartFrom(null); setError(null) }}>Add note</button></div>}{(mode || editing) && <DraftBoundary key={editing?.id ?? mode + ':' + copy} name={draftKey(editing?.entry_type ?? mode!, editing?.id)}><EntryForm entry={editing} start={startFrom} type={editing?.entry_type ?? mode!} fieldId={field.id} save={save} drafts={drafts} cancel={() => { const type = editing?.entry_type ?? mode!; if (type) drafts?.clear(draftKey(type, editing?.id ?? 'new')); setMode(null); setEditing(null); setStartFrom(null); setError(null) }} /></DraftBoundary>}{error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="field-log-pending" role="status">{notice}</p>}<section className="field-log-timeline"><h3>Timeline</h3>{timelineEntries.length ? timelineEntries.map((entry) => <div className="field-log-row" key={entry.id}><div><strong>{formatFarmDate(entry.observed_on)}</strong><span>{entry.entry_type === 'rainfall' ? `${inches.format(entry.rainfall_in ?? 0)} in${entry.note ? ` · ${entry.note}` : ''}` : entry.note}</span>{entry.pending && <em className="field-log-pending">Not sent yet</em>}</div>{canEdit && !entry.pending && <div className="field-log-row-actions">{entry.entry_type === 'rainfall' && <button type="button" disabled={drafts?.pending.has(draftKey('rainfall'))} onClick={() => void repeatRain(entry)}>Repeat</button>}<button onClick={() => { setEditing(entry); setMode(null); setStartFrom(null); setError(null) }}>Edit</button><button className="danger-action" onClick={() => void remove(entry)}>Delete</button></div>}</div>) : <p className="card-empty">No rain or notes recorded yet.</p>}</section></article>
}

/** `start` fills a new entry's form, as when an edit of a deleted entry reopens as a new one. */
function EntryForm({ entry, start = null, type, fieldId, save, drafts, cancel }: { entry: FieldLogEntry | null; start?: FieldLogEntryDraft | null; type: 'rainfall' | 'note'; fieldId: string; save: (draft: FieldLogEntryDraft) => Promise<boolean>; drafts: ReturnType<typeof useFormDrafts>; cancel: () => void }) {
  const key = `field-log:${fieldId}:${type}:${entry?.id ?? 'new'}`
  const submitLock = useDraftLock(key); const [submitting, setSubmitting] = useState(false); const [message, setMessage] = useState<string | null>(null)
  const prior = drafts?.get<{ date?: string; rainfall?: string; note?: string }>(key)
  const date = start?.observed_on ?? prior?.date ?? entry?.observed_on ?? today()
  const rainfall = start?.rainfall_in ?? prior?.rainfall ?? entry?.rainfall_in ?? ''
  const note = start?.note ?? prior?.note ?? entry?.note ?? ''
  function keep(next: { date?: string; rainfall?: string; note?: string }) { drafts?.set(key, { date, rainfall: String(rainfall), note, ...drafts?.get<{ date?: string; rainfall?: string; note?: string }>(key), ...next }) }
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!submitLock.current.acquire()) return; const form = new FormData(event.currentTarget); const rainfallValue = String(form.get('rainfall') ?? '').trim(); const noteValue = String(form.get('note') ?? '').trim(); const draft: FieldLogEntryDraft = { id: entry?.id, field_id: fieldId, entry_type: type, observed_on: String(form.get('date')), rainfall_in: type === 'rainfall' ? rainfallValue === '' ? null : Number(rainfallValue) : null, note: noteValue || null }; const validation = validateFieldLogDraft(draft); if (validation) { setMessage(validation); submitLock.current.release(); return } setSubmitting(true); setMessage(null); try { await save(draft) } finally { setSubmitting(false); submitLock.current.release() } }
  return <form inert={submitting} className="field-log-form" onSubmit={submit}><h3>{entry ? 'Edit' : type === 'rainfall' ? 'Add rain' : 'Add note'}</h3><label>Date<input name="date" type="date" max={fieldLogMaximumObservedOn()} defaultValue={date} onChange={(event) => keep({ date: event.currentTarget.value })} required /></label>{type === 'rainfall' && <label>Rainfall (inches)<input name="rainfall" type="number" min="0" max="100" step="0.01" inputMode="decimal" defaultValue={rainfall} onChange={(event) => keep({ rainfall: event.currentTarget.value })} required /></label>}<label className={type === 'rainfall' ? 'wide' : ''}>{type === 'rainfall' ? 'Optional note' : 'Note'}<textarea name="note" maxLength={500} defaultValue={note} onChange={(event) => keep({ note: event.currentTarget.value })} required={type === 'note'} /></label>{message && <p className="form-error">{message}</p>}<div className="phone-form-save-bar"><button className="primary-action" disabled={submitting}>{submitting ? 'Saving…' : 'Save entry'}</button><button type="button" className="secondary-action" onClick={cancel}>Cancel</button></div></form>
}

function Gdd({ field, plantingDate }: { field: Field; plantingDate: string | null }) {
  const [state, setState] = useState<{ value: number | null; stale: boolean; error: boolean; through: string | null }>({ value: null, stale: false, error: false, through: null })
  useEffect(() => { let active = true; if (field.latitude === null || field.longitude === null || !plantingDate || !weatherService) { setState({ value: null, stale: false, error: false, through: null }); return () => { active = false } } void weatherService.fetchDailyHistory(field.latitude, field.longitude, plantingDate, today()).then((history) => { if (active) setState({ value: growingDegreeDays(history.daily), stale: history.stale, error: false, through: history.daily.at(-1)?.date ?? null }) }).catch(() => { if (active) setState({ value: null, stale: false, error: true, through: null }) }); return () => { active = false } }, [field.id, field.latitude, field.longitude, plantingDate])
  if (field.latitude === null || field.longitude === null || !plantingDate) return <p className="gdd-prompt">Add a location and planting date to see growing degree days.</p>
  if (plantingDate > today()) return <p className="gdd-prompt">Growing degree days will appear once this season has enough weather history.</p>
  if (state.error) return <p className="gdd-prompt">Growing degree days will appear once this season has enough weather history.</p>
  if (state.value === null) return <p className="gdd-prompt">Loading growing degree days…</p>
  return <><p className="gdd-line"><strong>GDD since planting: {state.value.toLocaleString()}</strong><small>{state.stale ? 'Saved weather data — reconnect for the latest.' : state.through && state.through < today() ? `Weather data through ${state.through}.` : 'Based on daily high and low temperatures.'}</small></p><WeatherCredit /></>
}
