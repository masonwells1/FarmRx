import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { parseTodayRecordIntent } from './data/todayIntents'
import { confirmDialog } from './components/ConfirmDialog'
import type { Field, FieldsRepository } from './data/fields'
import { SCOUTING_OFFLINE_DELETE_MESSAGE, canEditScouting, scoutingMaximumObservedOn, validateScoutingNoteDraft, type ScoutingNote, type ScoutingNoteDraft, type ScoutingRepository, type FarmViewerRole } from './data/scouting'
import { signedUrl, validateScoutingPhotoFile } from './data/scoutingStorage'
import { normalizeScoutingCoordinate } from './data/scouting'
import { farmerError } from './lib/farmerErrors'
import { formatFarmDate } from './lib/farmDate'
import { farmLocalCalendarDate } from './data/farmDates'
import { notificationsRepository } from './data'
import { useAuth } from './auth/AuthProvider'
import { createSubmitLockMap } from './lib/submitLock'
import { SaveReceipt } from './components/SaveReceipt'
import { setSaveReceipt, useSaveReceipt } from './lib/saveReceipt'
import { NeedsAttentionList } from './components/NeedsAttentionList'
import { FieldPicker } from './components/FieldPicker'
import { useOptionalFarmAccess } from './auth/FarmAccessContext'
import type { FieldChoiceScope } from './data/fieldChoices'
import { focusReminder } from './lib/focusReminder'
import { DraftBoundary, useDraftLock, useFormDrafts } from './components/FormDrafts'

const today = () => farmLocalCalendarDate()
const categories = ['weed', 'disease', 'insect', 'other'] as const
const categoryLabel = (category: string) => category[0].toUpperCase() + category.slice(1)

export function ScoutingPage({ scoutingRepository, fieldsRepository }: { scoutingRepository: ScoutingRepository; fieldsRepository: FieldsRepository }) {
  const { user } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const farmAccess = useOptionalFarmAccess()
  const openNote = parseTodayRecordIntent(location.state)?.record === 'scouting'
  const [fields, setFields] = useState<Field[]>([]); const [farmId, setFarmId] = useState<string | null>(null); const [notes, setNotes] = useState<ScoutingNote[]>([]); const [role, setRole] = useState<FarmViewerRole>('read_only'); const [loading, setLoading] = useState(true); const [error, setError] = useState<string | null>(null); const [attentionQueueKey, setAttentionQueueKey] = useState<string | null>(null)
  const reload = async (showLoading = false) => { if (showLoading) setLoading(true); try { const [fieldData, scouting] = await Promise.all([fieldsRepository.getData(), scoutingRepository.getData()]); setFields(fieldData.fields.filter((field) => field.is_active)); setFarmId(fieldData.farm.id); setNotes(scouting.notes); setRole(scouting.viewer.role); setError(null) } catch (caught) { setError(farmerError(caught, 'open scouting notes')) } finally { if (showLoading) setLoading(false) } }
  useEffect(() => { void reload(true) }, [])
  useEffect(() => { let active = true; if (scoutingRepository.getNeedsAttentionQueueKey) void scoutingRepository.getNeedsAttentionQueueKey().then((key) => { if (active) setAttentionQueueKey(key) }); return () => { active = false } }, [scoutingRepository])
  if (loading) return <section className="page scouting-page"><p className="loading-state">Loading scouting notes…</p></section>
  if (error && !fields.length) return <section className="page scouting-page"><h1>Scouting</h1><p className="form-error">{error}</p><button className="secondary-action" onClick={() => void reload(true)}>Try again</button></section>
  const requestedFieldId = new URLSearchParams(location.search).get('field')
  const requestedField = requestedFieldId ? fields.find((field) => field.id === requestedFieldId) ?? null : null
  const context = farmAccess?.profile.operationContext
  const scope: FieldChoiceScope | null = context && context.farmId === farmId ? { projectRef: context.projectRef, userId: context.userId, farmId: context.farmId, serverEpoch: context.serverEpoch } : null
  const canEdit = canEditScouting(role)
  const targetFieldId = openNote ? requestedField?.id ?? (!requestedFieldId && fields.length === 1 ? fields[0].id : null) : null
  function chooseField(fieldId: string) { const search = new URLSearchParams(); search.set('field', fieldId); navigate({ pathname: location.pathname, search: `?${search.toString()}` }, { state: location.state }) }
  return <section className="page scouting-page"><header className="page-heading"><div><h1>Scouting</h1><p>What you saw in each field, with photos.</p></div></header>{error && <p className="form-error">{error}</p>}<NeedsAttentionList module="scouting" queueKey={attentionQueueKey} onRetry={(row) => scoutingRepository.retryNeedsAttention?.(row.queueKey, row.id)} onDismiss={(row) => scoutingRepository.dismissNeedsAttention?.(row.queueKey, row.id)} onChanged={reload} />{!fields.length ? <section className="empty-state"><h2>Add your first field to start scouting.</h2>{canEdit && <Link className="primary-action" to="/fields/new">Add a field</Link>}</section> : <><FieldPicker fields={fields} scope={scope} selectedFieldId={requestedField?.id} label={openNote && !requestedFieldId && fields.length > 1 ? 'Choose a field for scouting' : 'Find a field'} onSelect={chooseField} />{requestedFieldId && !requestedField && <p className="form-error" role="status">That field is no longer available in this farm. Choose another field to see its records.</p>}{openNote && !requestedFieldId && fields.length > 1 && <p className="field-picker-prompt" role="status">Choose a field above to start a scouting note.</p>}<div className="scouting-list">{fields.map((field) => <ScoutingFieldCard key={field.id} field={field} farmId={field.farm_id} notes={notes.filter((note) => note.field_id === field.id)} canEdit={canEdit} noteRequest={targetFieldId === field.id && canEdit ? location.key : null} cardRef={requestedField?.id === field.id ? focusReminder : undefined} repository={scoutingRepository} refresh={reload} recipientId={user?.id ?? null} />)}</div></>}</section>
}

function ScoutingFieldCard({ field, farmId, notes, canEdit, noteRequest, cardRef, repository, refresh, recipientId }: { field: Field; farmId: string; notes: ScoutingNote[]; canEdit: boolean; noteRequest: string | null; cardRef?: (node: HTMLElement | null) => void; repository: ScoutingRepository; refresh: () => Promise<void>; recipientId: string | null }) {
  const drafts = useFormDrafts(); const deleteLocks = useRef(createSubmitLockMap()); const [editing, setEditing] = useState<ScoutingNote | null>(null); const [adding, setAdding] = useState(false); const [pending, setPending] = useState<ScoutingNote[]>([]); const [deletedIds, setDeletedIds] = useState<Set<string>>(() => new Set()); const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<string | null>(null); const [lightbox, setLightbox] = useState<string | null>(null); const [lastReceiptId, setLastReceiptId] = useState<string | null>(null); const receipt = useSaveReceipt(lastReceiptId)
  const clearDraft = (id?: string) => drafts?.clear(`scouting:${field.id}:${id ?? 'new'}`)
  useEffect(() => {
    if (noteRequest && canEdit && !editing) setAdding(true)
  }, [noteRequest])
  const timeline = [...notes, ...pending.filter((candidate) => !notes.some((note) => note.id === candidate.id))].filter((note) => !deletedIds.has(note.id)).sort((a, b) => b.observed_on.localeCompare(a.observed_on) || b.created_at.localeCompare(a.created_at))
  async function save(draft: ScoutingNoteDraft, files: File[]): Promise<boolean> {
    try {
      const offlinePhotos = files.length > 0 && navigator.onLine === false
      if (offlinePhotos) {
        if (!draft.note.trim()) throw new Error('Photos need a connection. Add a note first, then add photos when you are back online.')
        const textOnly = await confirmDialog({
          title: 'Save without photos?',
          body: 'You’re offline. Saving just the note removes the selected photos from this draft. To keep them, leave Farm Rx open and retry when you have signal.',
          cancelLabel: 'Keep editing', confirmLabel: 'Save note only', destructive: true,
        })
        if (!textOnly) return false
      }
      setLastReceiptId(draft.id!)
      const saved = await repository.saveNote(draft, offlinePhotos ? [] : files)
      if (draft.create_task && recipientId) void notificationsRepository.raiseNotification(farmId, recipientId, 'scouting', `Follow up on ${field.name}`, 'A scouting follow-up task was added.', '/scouting', `scouting:${saved.id}`).catch(() => undefined)
      clearDraft(editing?.id)
      setAdding(false)
      setEditing(null)
      setError(null)
      setNotice(offlinePhotos ? 'Photos were left out. Edit this note to add them when you have signal.' : null)
      if (saved.pending) {
        setPending(current => current.some(note => note.id === saved.id) ? current.map(note => note.id === saved.id ? saved : note) : [...current, saved])
        return true
      }
      await refresh()
      setSaveReceipt(draft.id!, 'saved')
      return true
    } catch (caught) {
      setError(farmerError(caught, 'save this scouting note'))
      return false
    }
  }
  async function remove(note: ScoutingNote) { const deleteLock = deleteLocks.current.get(note.id); if (!deleteLock.acquire()) return; if (!(await confirmDialog({ title: 'Delete this scouting note?', body: 'The note and its photos are removed for good.', confirmLabel: 'Delete note', destructive: true }))) { deleteLock.release(); return } try { const receipt = await repository.deleteNote(note.id, note.photos.map((photo) => photo.storage_path)); setPending((current) => current.filter((item) => item.id !== note.id)); setDeletedIds((current) => new Set(current).add(note.id)); setError(null); if (receipt.pending) { setNotice(SCOUTING_OFFLINE_DELETE_MESSAGE); return } setNotice(null); await refresh() } catch (caught) { setError(farmerError(caught, 'delete this scouting note')) } finally { deleteLock.release() } }
  return <article ref={cardRef} tabIndex={-1} className="scouting-card"><header className="scouting-card-head"><div><h2>{field.name}</h2><p>{field.total_acres.toLocaleString()} acres</p></div><div><SaveReceipt state={receipt} />{canEdit && !adding && !editing && <button className="primary-action" onClick={() => { setAdding(true); setEditing(null); setError(null) }}>New scouting note</button>}</div></header>{(adding || editing) && <DraftBoundary key={editing?.id ?? 'new'} name={'scouting:' + field.id + ':' + (editing?.id ?? 'new')}><ScoutingForm field={field} entry={editing} drafts={drafts} onSave={save} onCancel={() => { clearDraft(editing?.id); setAdding(false); setEditing(null); setError(null) }} /></DraftBoundary>}{error && <p className="form-error scouting-error">{error}</p>}{notice && <p className="field-log-pending" role="status">{notice}</p>}<section className="scouting-timeline"><h3>Timeline</h3>{timeline.length ? timeline.map((note) => <ScoutingRow key={note.id} note={note} canEdit={canEdit} edit={() => { setEditing(note); setAdding(false); setError(null) }} remove={() => void remove(note)} showPhoto={setLightbox} />) : <p className="card-empty">No scouting notes recorded yet.</p>}</section>{lightbox && <div className="photo-lightbox" role="dialog" aria-modal="true" aria-label="Scouting photo"><button aria-label="Close photo" onClick={() => setLightbox(null)}>Close</button><img src={lightbox} alt="Enlarged scouting observation" /></div>}</article>
}

function ScoutingForm({ field, entry, drafts, onSave, onCancel }: { field: Field; entry: ScoutingNote | null; drafts: ReturnType<typeof useFormDrafts>; onSave: (draft: ScoutingNoteDraft, files: File[]) => Promise<boolean>; onCancel: () => void }) {
  const draftKey = `scouting:${field.id}:${entry?.id ?? 'new'}`; const prior = drafts?.get<{ date?: string; category?: ScoutingNote['category']; location?: { latitude: number; longitude: number } | null; note?: string; createTask?: boolean }>(draftKey)
  const submitLock = useDraftLock(draftKey); const [category, setCategory] = useState<ScoutingNote['category']>(prior?.category ?? entry?.category ?? 'weed'); const [location, setLocation] = useState<{ latitude: number; longitude: number } | null>(prior?.location ?? (entry ? entry.latitude === null ? null : { latitude: entry.latitude, longitude: entry.longitude! } : null)); const [note, setNote] = useState(prior?.note ?? entry?.note ?? ''); const [createTask, setCreateTask] = useState(prior?.createTask ?? false); const [files, setFiles] = useState<File[]>(() => drafts?.get<{ files: File[] }>(draftKey)?.files ?? []); const [submitting, setSubmitting] = useState(false); const [message, setMessage] = useState<string | null>(null)
  function store(next: Partial<{ id: string; files: File[]; date: string; category: ScoutingNote['category']; location: { latitude: number; longitude: number } | null; note: string; createTask: boolean }>) { const current = drafts?.get<{ date?: string; category?: ScoutingNote['category']; location?: { latitude: number; longitude: number } | null; note?: string; createTask?: boolean }>(draftKey); drafts?.set(draftKey, { date: entry?.observed_on ?? current?.date ?? today(), category, location, note, createTask, ...current, ...next }) }
  const previews = useMemo(() => files.map((file) => ({ file, url: URL.createObjectURL(file) })), [files]); useEffect(() => () => previews.forEach((preview) => URL.revokeObjectURL(preview.url)), [previews])
  const present = useRef(true)
  useEffect(() => { present.current = true; return () => { present.current = false } }, [])
  function useLocation() { if (!navigator.geolocation) { setMessage('Location is not available in this browser.'); return } setMessage('Getting your current location…'); navigator.geolocation.getCurrentPosition((position) => { if (!present.current) return; const next = { latitude: position.coords.latitude, longitude: position.coords.longitude }; setLocation(next); store({ location: next }); setMessage('Location added.') }, () => setMessage('We could not use your location. You can save without it.'), { enableHighAccuracy: true, timeout: 10000, maximumAge: 300000 }) }
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!submitLock.current.acquire()) return; try { const form = new FormData(event.currentTarget); const id = entry?.id ?? drafts?.get<{ id: string }>(draftKey)?.id ?? crypto.randomUUID(); const badFile = files.map(validateScoutingPhotoFile).find((message) => message !== null); if (badFile) { setMessage(badFile); return } const draft: ScoutingNoteDraft = { id, field_id: field.id, observed_on: String(form.get('date') ?? ''), category, note: String(form.get('note') ?? '').trim(), latitude: normalizeScoutingCoordinate(location?.latitude ?? null), longitude: normalizeScoutingCoordinate(location?.longitude ?? null), photos: entry?.photos.map((photo) => ({ id: photo.id, storage_path: photo.storage_path })) ?? [], create_task: form.get('create_task') === 'on' }; const validation = validateScoutingNoteDraft({ ...draft, photos: [...draft.photos, ...files.map((file) => ({ storage_path: `${field.farm_id}/${field.id}/${id}/${file.name}` }))] }); if (validation) { setMessage(validation); return } if (!entry) store({ id }); setSubmitting(true); setMessage(null); await onSave(draft, files) } finally { setSubmitting(false); submitLock.current.release() } }
  return <form inert={submitting} className="scouting-form" onSubmit={submit}><h3>{entry ? 'Edit scouting note' : 'New scouting note'}</h3><label>Date<input name="date" type="date" defaultValue={prior?.date ?? entry?.observed_on ?? today()} onChange={(event) => store({ date: event.currentTarget.value })} max={scoutingMaximumObservedOn()} required /></label><fieldset><legend>Category</legend><div className="category-chips">{categories.map((item) => <button type="button" className={category === item ? 'active' : ''} onClick={() => { setCategory(item); store({ category: item }) }} key={item}>{categoryLabel(item)}</button>)}</div></fieldset><label className="scouting-wide">What did you find?<textarea name="note" maxLength={2000} value={note} onChange={(event) => { setNote(event.currentTarget.value); store({ note: event.currentTarget.value }) }} placeholder="Example: Waterhemp along the west edge" /></label><div className="location-line"><button type="button" className="secondary-action" onClick={useLocation}>Use my location</button>{location && <span>Location {location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}</span>}</div><label className="scouting-wide">Photos<input type="file" accept="image/*" capture="environment" multiple onChange={(event) => { const selected = Array.from(event.currentTarget.files ?? []); setFiles(selected); store({ files: selected }) }} /><small>Photos need a connection to upload.</small></label>{previews.length > 0 && <div className="photo-preview"><button type="button" onClick={() => { setFiles([]); store({ files: [] }) }}>Remove selected photos</button>{previews.map(({ file, url }) => <img key={`${file.name}-${file.lastModified}`} src={url} alt={`Selected ${file.name}`} />)}</div>}<label className="task-check scouting-wide"><input type="checkbox" name="create_task" checked={createTask} onChange={(event) => { setCreateTask(event.currentTarget.checked); store({ createTask: event.currentTarget.checked }) }} /> Add a follow-up task</label>{message && <p className="form-error scouting-wide">{message}</p>}<div className="scouting-wide phone-form-save-bar"><button className="primary-action" disabled={submitting}>{submitting ? 'Saving…' : 'Save scouting note'}</button><button className="secondary-action" type="button" onClick={onCancel} disabled={submitting}>Cancel</button></div></form>
}

function ScoutingRow({ note, canEdit, edit, remove, showPhoto }: { note: ScoutingNote; canEdit: boolean; edit: () => void; remove: () => void; showPhoto: (url: string) => void }) { const [urls, setUrls] = useState<Record<string, string>>({}); useEffect(() => { let active = true; void Promise.all(note.photos.map(async (photo) => [photo.id, await signedUrl(photo.storage_path)] as const)).then((next) => { if (active) setUrls(Object.fromEntries(next)) }).catch(() => { if (active) setUrls({}) }); return () => { active = false } }, [note.id, note.photos])
  return <div className="scouting-row"><div className="scouting-row-main"><div className="scouting-row-meta"><span className={`category-chip ${note.category}`}>{categoryLabel(note.category)}</span><strong>{formatFarmDate(note.observed_on)}</strong>{note.latitude !== null && <span>Location {note.latitude.toFixed(5)}, {note.longitude!.toFixed(5)}</span>}</div>{note.note && <p>{note.note}</p>}{note.photos.length > 0 && <div className="scouting-photos">{note.photos.map((photo) => urls[photo.id] ? <button key={photo.id} onClick={() => showPhoto(urls[photo.id])}><img src={urls[photo.id]} alt={`${categoryLabel(note.category)} observation`} /></button> : <span className="photo-loading" key={photo.id}>Loading photo…</span>)}</div>}{note.pending && <em className="field-log-pending">Not sent yet</em>}</div>{canEdit && !note.pending && <div className="field-log-row-actions"><button onClick={edit}>Edit</button><button className="danger-action" onClick={remove}>Delete</button></div>}</div> }
