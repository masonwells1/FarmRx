import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { promptDialog } from './components/ConfirmDialog'
import type { AdjustmentReason, ApplicationInput, ApplicationProduct, ApplicationRecord, InventoryProduct, InventoryProductKind, InventoryRepository, InventoryUnit, InventoryWorkspace, RateBasis, ReceiptInput } from './data/inventory'
import type { CropAssignment } from './data/fields'
import { conversionFactor } from './data/inventory'
import { farmLocalCalendarDate } from './data/farmDates'
import { farmerError } from './lib/farmerErrors'
import { formatFarmDate } from './lib/farmDate'
import { createSubmitLock, createSubmitLockMap } from './lib/submitLock'
import { SaveReceipt } from './components/SaveReceipt'
import { setSaveReceipt, useSaveReceipt } from './lib/saveReceipt'
import { NeedsAttentionList } from './components/NeedsAttentionList'
import { focusReminder } from './lib/focusReminder'
import { Link, useLocation, useNavigate } from 'react-router'
import { useOptionalFarmAccess } from './auth/FarmAccessContext'
import { canEditFarmModule } from './auth/farmContext'
import { FieldPicker } from './components/FieldPicker'
import { parseWeatherSprayHandoff, type WeatherSprayPrefillIntent } from './data/weatherSprayHandoff'
import { DraftBoundary, useDraftLock, useFormDrafts } from './components/FormDrafts'
import { NetworkStatusNote } from './components/NetworkStatusNote'

const units: InventoryUnit[] = ['gal', 'qt', 'pt', 'fl_oz', 'l', 'ml', 'lb', 'oz', 'ton', 'kg', 'g', 'each', 'bag', 'case', 'tote', 'seed_unit', 'bulk_unit']
const kinds: InventoryProductKind[] = ['chemical', 'seed', 'fertilizer', 'biological', 'adjuvant', 'other']
const labels: Record<string, string> = { physical_count: 'Count', damage_or_loss: 'Loss', return_to_vendor: 'Return', transfer_in: 'Transfer in', transfer_out: 'Transfer out', correction: 'Correction', chemical: 'Chemical', seed: 'Seed', fertilizer: 'Fertilizer', biological: 'Biological', adjuvant: 'Adjuvant', other: 'Other' }
const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const confirmedInventoryQuantity = new Intl.NumberFormat('en-US', { maximumFractionDigits: 8 })
export const formatConfirmedInventoryQuantity = (quantity: number) => confirmedInventoryQuantity.format(quantity)
const today = () => farmLocalCalendarDate()
const value = (form: FormData, name: string) => String(form.get(name) ?? '')
const number = (form: FormData, name: string) => Number(value(form, name))
const blankNumber = (form: FormData, name: string) => value(form, name) === '' ? null : number(form, name)
type Workspace = Awaited<ReturnType<InventoryRepository['getWorkspace']>>
type SprayLine = { key: string; unavailableNote?: string; product_id: string; rate: string; rate_unit: InventoryUnit; rate_basis: RateBasis; total: string; total_unit: InventoryUnit; factor: string }
const newSprayLine = (product_id = ''): SprayLine => ({ key: crypto.randomUUID(), product_id, rate: '', rate_unit: 'qt', rate_basis: 'acre', total: '', total_unit: 'gal', factor: '' })

export function InventoryPage({ repository }: { repository: InventoryRepository }) {
  const formDrafts = useFormDrafts()
  const access = useOptionalFarmAccess()
  const [confirmedSpray, setConfirmedSpray] = useState<string | null>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const [sprayHandoff, setSprayHandoff] = useState(() => parseWeatherSprayHandoff(location.state))
  const manualSprayRecord = sprayHandoff?.kind === 'manual-spray-record'
  const opensSprayRecord = sprayHandoff !== null
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [view, setView] = useState<'shelf' | 'receive' | 'adjust' | 'spray' | 'compliance'>(() => opensSprayRecord ? 'spray' : 'shelf')
  const [search, setSearch] = useState('')
  const [selectedProduct, setSelectedProduct] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [showIncomplete, setShowIncomplete] = useState(false)
  const [attentionQueueKey, setAttentionQueueKey] = useState<string | null>(null)
  const query = new URLSearchParams(location.search)
  const targetProduct = query.get('product')
  const targetApplication = query.get('application')
  const refresh = async () => { try { const [next, queueKey] = await Promise.all([repository.getWorkspace(), repository.getNeedsAttentionQueueKey?.().catch(() => null) ?? Promise.resolve(null)]); setWorkspace(next); setAttentionQueueKey(queueKey); setSelectedProduct((current) => current || next.products[0]?.id || '') } catch (caught) { setError(farmerError(caught)) } }
  useEffect(() => { void refresh() }, [])
  useEffect(() => {
    const next = parseWeatherSprayHandoff(location.state)
    setSprayHandoff(next)
    if (next) setView('spray')
    else if (targetApplication) {
      setShowIncomplete(false)
      setView('compliance')
    } else if (targetProduct) {
      setSearch('')
      setView('shelf')
    }
  }, [location.key, targetProduct, targetApplication])
  useLayoutEffect(() => {
    if (!manualSprayRecord) return
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
  }, [location.key, manualSprayRecord])
  const done = (notice: string, sprayId?: string) => { setConfirmedSpray(sprayId ?? null); setMessage(notice); setError(''); void refresh() }
  const failed = (caught: unknown) => { setError(farmerError(caught)); setMessage('') }
  if (!workspace) return <main className="inventory-page"><p className="panel-note">Loading inventory…</p>{error && <p className="inventory-error">{error}</p>}</main>
  const matching = workspace.products.filter((product) => product.name.toLowerCase().includes(search.toLowerCase()) || labels[product.product_kind].toLowerCase().includes(search.toLowerCase()))
  const assignments = workspace.fields.crop_assignments
  const requestedField = manualSprayRecord ? new URLSearchParams(location.search).get('field') : null
  return <main className="inventory-page"><header className="inventory-heading"><div><h1>Inventory</h1></div><button className="primary-action" onClick={() => setView('receive')}>Receive product</button></header><NeedsAttentionList module="inventory" queueKey={attentionQueueKey} onChanged={refresh} />{message && <p className="inventory-success" role="status">{message}
    {confirmedSpray && access && canEditFarmModule(access.profile, 'programs') &&
      <Link className="secondary-action" to={'/programs?application=' + confirmedSpray}>Link to a program pass</Link>}
  </p>}{error && <p className="inventory-error" role="alert">{error}</p>}<nav className="inventory-tabs" aria-label="Inventory sections">{([['shelf', 'On hand'], ['receive', 'Deliveries'], ['adjust', 'Fix a count'], ['spray', 'Spray record'], ['compliance', 'Compliance']] as const).map(([key, name]) => <button key={key} className={view === key ? 'active' : ''} aria-current={view === key ? 'page' : undefined} onClick={() => setView(key)}>{name}</button>)}</nav>{view === 'shelf' && <Shelf workspace={workspace} targetProduct={targetProduct} products={matching} search={search} setSearch={setSearch} select={(id) => { setSelectedProduct(id); setView('adjust') }} />}{view === 'receive' && <DraftBoundary name="delivery"><ReceiveAndHistory workspace={workspace} repository={repository} done={done} failed={failed} formDrafts={formDrafts} /></DraftBoundary>}{view === 'adjust' && <AdjustmentForm workspace={workspace} selected={selectedProduct} choose={setSelectedProduct} repository={repository} done={done} failed={failed} />}{view === 'spray' && <><SprayForm key={location.key} workspace={workspace} assignments={assignments} repository={repository} done={done} failed={failed} formDrafts={formDrafts} initialFieldId={requestedField} prefill={sprayHandoff?.kind === 'weather-spray-prefill' ? sprayHandoff : null} onPrefillConsumed={() => { const consumed = sprayHandoff; setSprayHandoff(null); if (consumed?.kind === 'weather-spray-prefill') navigate('/inventory', { replace: true, state: null }) }} /><ProgramDraftRecords workspace={workspace} /></>}{view === 'compliance' && <ComplianceView targetApplication={targetApplication} targetField={query.get('field')} workspace={workspace} showIncomplete={showIncomplete} setShowIncomplete={setShowIncomplete} />}</main>
}

function Shelf({ workspace, targetProduct, products, search, setSearch, select }: { workspace: Workspace; targetProduct: string | null; products: InventoryProduct[]; search: string; setSearch: (value: string) => void; select: (id: string) => void }) { return <><label className="inventory-search">Search your shed<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Product or type" /></label>{kinds.map((kind) => { const group = products.filter((product) => product.product_kind === kind); return group.length ? <section className="inventory-group" key={kind}><h2>{labels[kind]}</h2><div className="shelf-grid">{group.map((product) => { const quantity = workspace.on_hand.find((row) => row.product_id === product.id)?.quantity ?? 0; return <button key={product.id} ref={product.id === targetProduct ? focusReminder : undefined} className={`shelf-card ${quantity < 0 ? 'negative' : quantity <= 5 ? 'low' : ''}`} onClick={() => select(product.id)}><span>{product.name}</span>{product.is_restricted_use && <em>Restricted use</em>}<strong>{formatConfirmedInventoryQuantity(quantity)} <small>{product.inventory_unit}</small></strong>{quantity < 0 && <p>Your records show more used than received — add a count adjustment.</p>}{quantity >= 0 && quantity <= 5 && <p>Low on hand — check your shed count.</p>}</button> })}</div></section> : null })}{!products.length && <TeachingEmpty title="No matching product." action="Try a different search or receive a new product." />}</> }

function ReceiveAndHistory({ workspace, repository, done, failed, formDrafts }: { workspace: Workspace; repository: InventoryRepository; done: (m: string) => void; failed: (e: unknown) => void; formDrafts: ReturnType<typeof useFormDrafts> }) {
  const [productChoice, setProductChoice] = useState<string | null>(null)
  const [createdProduct, setCreatedProduct] = useState<InventoryProduct | null>(null)
  const deliveryLock = useDraftLock('delivery')
  const [receiptNumber, setReceiptNumber] = useState(0)
  const receiptId = useRef(formDrafts?.get<{ id: string }>('receipt:id')?.id ?? crypto.randomUUID())
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const stored = editing ? null : formDrafts?.get<{ values: Record<string, string> }>('receipt:new')
  const [started, setStarted] = useState(!!stored)
  const lastDelivery = formDrafts?.get<{ values: Record<string, string> }>('receipt:last')
  // Keep the saved choice available while the shelf refreshes or if only the delivery needs a retry.
  const products = createdProduct && !workspace.products.some(product => product.id === createdProduct.id)
    ? [...workspace.products, createdProduct] : workspace.products
  const [newKind, setNewKind] = useState<InventoryProductKind>(() => stored?.values.newKind && kinds.includes(stored.values.newKind as InventoryProductKind) ? stored.values.newKind as InventoryProductKind : 'chemical'); const writeLocks = useRef(createSubmitLockMap()); const draft = workspace.receipts.find((receipt) => receipt.id === editing); const line = draft && workspace.receipt_lines.find((item) => item.receipt_id === draft.id)
  const rememberedProduct = stored?.values.product === '__new__' || products.some(product => product.id === stored?.values.product) ? stored?.values.product : null
  const selectedProductId = productChoice ?? line?.product_id ?? rememberedProduct ?? (stored?.values.product ? '' : workspace.products[0]?.id ?? '__new__')
  function rememberDelivery(event: FormEvent<HTMLFormElement>) {
    if (draft) return
    setStarted(true)
    const values: Record<string, string> = {}
    for (const [name, input] of new FormData(event.currentTarget)) if (typeof input === 'string') values[name] = input
    formDrafts?.set('receipt:new', { values })
  }
  function editDelivery(id: string | null) {
    setProductChoice(null)
    setEditing(id)
  }
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const writeLock = writeLocks.current.get(draft?.id ?? 'new-receipt'); if (!writeLock.acquire()) return; if (!deliveryLock.current.acquire()) { writeLock.release(); return } const form = new FormData(event.currentTarget); setSaving(true); try { let productId = value(form, 'product'); if (productId === '__new__') { const kind = value(form, 'newKind') as InventoryProductKind; const product: InventoryProduct = { id: crypto.randomUUID(), farm_id: workspace.fields.farm.id, product_kind: kind, name: value(form, 'newName').trim(), inventory_unit: value(form, 'newUnit') as InventoryUnit, manufacturer: null, is_active: true, epa_registration_number: kind === 'chemical' ? value(form, 'epa') || null : null, is_restricted_use: kind === 'chemical' && form.get('rup') === 'on', signal_word: kind === 'chemical' ? value(form, 'signal') as InventoryProduct['signal_word'] || null : null, restricted_entry_interval_hours: kind === 'chemical' ? blankNumber(form, 'rei') : null, preharvest_interval_hours: kind === 'chemical' ? blankNumber(form, 'phi') : null, max_label_rate: kind === 'chemical' ? blankNumber(form, 'maxRate') : null, max_label_rate_unit: kind === 'chemical' && value(form, 'maxRate') ? value(form, 'maxUnit') as InventoryUnit : null, max_label_rate_basis: kind === 'chemical' && value(form, 'maxRate') ? 'acre' : null, commodity_id: kind === 'seed' ? value(form, 'commodity') || null : null, variety_name: kind === 'seed' ? value(form, 'variety') || null : null, fertilizer_analysis: kind === 'fertilizer' && value(form, 'analysis') ? { analysis: value(form, 'analysis') } : null, created_at: '', updated_at: '' };
      await repository.saveProduct(product)
      productId = product.id
      // If receiving fails after product creation, a retry must use the existing product.
      if (!draft) formDrafts?.set('receipt:new', { values: { ...Object.fromEntries(form), product: productId } })
      setCreatedProduct(product)
      setProductChoice(productId)
    }
    if (!draft) formDrafts?.set('receipt:id', { id: receiptId.current })
    const input: ReceiptInput = { id: draft?.id ?? receiptId.current, product_id: productId, quantity: number(form, 'quantity'), unit: value(form, 'unit') as InventoryUnit, package_factor: blankNumber(form, 'factor'), unit_cost: blankNumber(form, 'price'), date: value(form, 'date'), status: value(form, 'status') as 'draft' | 'received', vendor_name: value(form, 'vendor').trim() || null }
    if (draft) {
      await repository.editReceipt(draft.id, input)
      editDelivery(null)
    } else {
      await repository.receiveReceipt(input)
      formDrafts?.clear('receipt:id')
      receiptId.current = crypto.randomUUID()
      formDrafts?.set('receipt:last', { values: {
        product: productId, vendor: input.vendor_name ?? '', quantity: value(form, 'quantity'),
        unit: input.unit, price: value(form, 'price'), factor: value(form, 'factor'), status: input.status,
      } })
      setStarted(false)
      formDrafts?.clear('receipt:new')
      setReceiptNumber(current => current + 1)
    }
    done(input.status === 'received' ? 'Delivery added to your on-hand count.' : 'Saved as a draft. When the product is in the shed, open it, set Status to Receive now, and save.')
  } catch (caught) { failed(caught) } finally { setSaving(false); writeLock.release(); deliveryLock.current.release() } }
  async function cancel(receiptId: string) { const writeLock = writeLocks.current.get(receiptId); if (!writeLock.acquire()) return; const reason = await promptDialog({ title: 'Cancel this delivery?', body: 'It comes off your on-hand count. Your reason is saved with it.', label: 'Why are you cancelling it?', required: true, confirmLabel: 'Cancel delivery', cancelLabel: 'Keep it', destructive: true }); if (reason === null) { writeLock.release(); return } try { await repository.cancelReceipt(receiptId, reason); done('Delivery cancelled. It no longer counts toward on hand.') } catch (caught) { failed(caught) } finally { writeLock.release() } }
  return <section className="inventory-panel" inert={saving}><div className="card-heading">{draft ? 'Edit draft delivery' : 'Receive product'}</div><NetworkStatusNote /><p className="panel-note">A received delivery can't be edited. To fix a mistake, cancel it and enter it again.</p>{!draft && !started && !stored && lastDelivery &&
      products.some(product => product.id === lastDelivery.values.product && product.is_active !== false) &&
      <button type="button" className="secondary-action" onClick={() => {
        formDrafts?.set('receipt:new', { values: { ...lastDelivery.values, date: today() } })
        setProductChoice(lastDelivery.values.product)
        setStarted(true)
        setReceiptNumber(current => current + 1)
      }}>Copy last delivery</button>}<form key={draft?.id ?? receiptNumber} className="inventory-form" onSubmit={submit} onChange={rememberDelivery}><label>Product<select name="product" value={selectedProductId} required onChange={(event) => setProductChoice(event.target.value)}>{!selectedProductId && <option value="">Choose an available product</option>}{products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}<option value="__new__">Add a new product…</option></select></label><label>Quantity<input name="quantity" type="number" inputMode="decimal" min="0.0001" step="any" defaultValue={line?.entered_quantity ?? stored?.values.quantity} required /></label><label>Unit<select name="unit" defaultValue={stored?.values.unit ?? line?.entered_unit ?? products.find(product => product.id === selectedProductId)?.inventory_unit ?? 'gal'}>{units.map((unit) => <option key={unit} value={unit}>{unitText[unit]}</option>)}</select></label><label>Size of one package, in the unit you track it in (only if needed)<input name="factor" type="number" inputMode="decimal" min="0.0001" step="any" defaultValue={stored?.values.factor ?? (line && line.entered_unit !== workspace.products.find((p) => p.id === line.product_id)?.inventory_unit ? String(line.inventory_units_per_entered_unit) : '')} /></label><label>Price per unit you track it in (optional)<input name="price" type="number" inputMode="decimal" min="0" step="any" defaultValue={stored?.values.price ?? line?.unit_cost_per_inventory_unit ?? ''} /></label><label>Received date<input name="date" type="date" defaultValue={stored?.values.date ?? draft?.purchase_date ?? today()} required /></label><label>Vendor{draft?.source === 'opening_balance' && ' (optional)'}<input name="vendor" required={draft?.source !== 'opening_balance'} pattern=".*\S.*" maxLength={200} title="Enter the vendor name." defaultValue={draft ? draft.vendor_name ?? '' : stored?.values.vendor ?? ''} /></label><label>Status<select name="status" defaultValue={stored?.values.status ?? (draft ? 'draft' : 'received')}><option value="received">Receive now</option><option value="draft">Save as draft</option></select></label>{selectedProductId === '__new__' && <div className="inline-new-product"><strong>New product</strong><label>Name<input name="newName" defaultValue={stored?.values.newName} required pattern=".*\S.*" title="Enter a product name." /></label><label>Type<select name="newKind" value={newKind} onChange={(event) => setNewKind(event.target.value as InventoryProductKind)}>{kinds.map((kind) => <option key={kind} value={kind}>{labels[kind]}</option>)}</select></label><label>Track it in<select name="newUnit" defaultValue={stored?.values.newUnit ?? 'gal'}>{units.map((unit) => <option key={unit} value={unit}>{unitText[unit]}</option>)}</select></label>{newKind === 'chemical' && <><label>EPA registration no.<input name="epa" defaultValue={stored?.values.epa} /></label><label className="check-label"><input name="rup" type="checkbox" defaultChecked={stored?.values.rup === 'on'} /> Restricted-use pesticide</label><label>Signal word<select name="signal" defaultValue={stored?.values.signal ?? ''}><option value="">Not known</option><option value="caution">Caution</option><option value="warning">Warning</option><option value="danger">Danger</option></select></label><label>REI hours<input name="rei" type="number" inputMode="decimal" min="0" step="any" defaultValue={stored?.values.rei} /></label><label>PHI hours<input name="phi" type="number" inputMode="decimal" min="0" step="any" defaultValue={stored?.values.phi} /></label><label>Max label rate / acre<input name="maxRate" type="number" inputMode="decimal" min="0.0001" step="any" defaultValue={stored?.values.maxRate} /></label><label>Max rate unit<select name="maxUnit" defaultValue={stored?.values.maxUnit ?? 'qt'}>{units.map((unit) => <option key={unit} value={unit}>{unitText[unit]}</option>)}</select></label></>}{newKind === 'seed' && <><label>Crop<select name="commodity" defaultValue={stored?.values.commodity ?? ''}><option value="">Choose crop</option>{workspace.fields.commodities.map((commodity) => <option key={commodity.id} value={commodity.id}>{commodity.name}</option>)}</select></label><label>Variety<input name="variety" defaultValue={stored?.values.variety} /></label></>}{newKind === 'fertilizer' && <label>Analysis (optional)<input name="analysis" defaultValue={stored?.values.analysis} placeholder="46-0-0" /></label>}</div>}<div className="phone-form-save-bar"><button className="primary-action" type="submit">{draft ? 'Save' : 'Save delivery'}</button></div>{!draft && stored && <button type="button" onClick={() => { formDrafts?.clear('receipt:new'); formDrafts?.clear('receipt:id'); receiptId.current = crypto.randomUUID(); setProductChoice(null); setStarted(false); setReceiptNumber(current => current + 1); }}>Discard unfinished delivery</button>}{draft && <button type="button" onClick={() => editDelivery(null)}>Start a new delivery</button>}</form><div className="receipt-history"><h2>Past deliveries</h2>{workspace.receipts.slice().reverse().map((receipt) => { const receiptLine = workspace.receipt_lines.find((item) => item.receipt_id === receipt.id); const product = workspace.products.find((item) => item.id === receiptLine?.product_id); return <article key={receipt.id}><div><strong>{product?.name ?? 'Unknown product'} · {receiptLine ? `${whole.format(receiptLine.entered_quantity)} ${unitText[receiptLine.entered_unit]}` : 'No product'}</strong><span>{receipt.status.charAt(0).toUpperCase() + receipt.status.slice(1)} · {receipt.purchase_date ? formatFarmDate(receipt.purchase_date) : 'No date'}{receipt.cancellation_reason ? ` · ${receipt.cancellation_reason}` : ''}</span></div>{receipt.status === 'draft' && <button onClick={() => editDelivery(receipt.id)}>Edit draft</button>}{receipt.status === 'received' && <button className="danger-action" onClick={() => void cancel(receipt.id)}>Cancel delivery</button>}</article> })}</div></section>
}

function AdjustmentForm({ workspace, selected, choose, repository, done, failed }: { workspace: Workspace; selected: string; choose: (value: string) => void; repository: InventoryRepository; done: (m: string) => void; failed: (e: unknown) => void }) { const writeLock = useRef(createSubmitLock()); const [lastId, setLastId] = useState<string | null>(null); const receipt = useSaveReceipt(lastId); const active = selected || workspace.products[0]?.id || ''; const history = workspace.adjustments.filter((item) => item.product_id === active).slice().reverse(); async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!writeLock.current.acquire()) return; const formElement = event.currentTarget; const form = new FormData(formElement); const id = crypto.randomUUID(); setLastId(id); try { await repository.addAdjustment({ id, product_id: value(form, 'product'), quantity: number(form, 'quantity'), reason: value(form, 'reason') as AdjustmentReason, notes: value(form, 'notes'), adjusted_at: value(form, 'date') }); formElement.reset(); done('Count fixed.') } catch (caught) { failed(caught) } finally { writeLock.current.release() } } return <section className="inventory-panel"><div className="card-heading">Fix a count</div><p className="panel-note">Use this when your shed count doesn't match. Past deliveries and spray records stay as they were.</p><form className="inventory-form compact" onSubmit={submit}><label>Product<select name="product" value={active} onChange={(event) => choose(event.target.value)}>{workspace.products.map((product) => <option key={product.id} value={product.id}>{product.name} ({product.inventory_unit})</option>)}</select></label><label>Add or remove (use − to remove)<input name="quantity" type="number" inputMode="decimal" step="any" required placeholder="-5 or 12" /></label><label>Reason<select name="reason">{(['physical_count', 'damage_or_loss', 'return_to_vendor', 'transfer_in', 'transfer_out', 'correction'] as AdjustmentReason[]).map((reason) => <option key={reason} value={reason}>{labels[reason]}</option>)}</select></label><label>Date<input name="date" type="date" defaultValue={today()} required /></label><label className="wide">What happened?<input name="notes" required placeholder="Counted two totes less in the north shed" /></label><button className="primary-action" type="submit">Add correction</button><SaveReceipt state={receipt} /></form><div className="ledger-history"><h2>Adjustment history</h2>{history.length ? history.map((item) => <div key={item.id}><strong className={item.adjustment_quantity_in_inventory_unit < 0 ? 'negative-text' : ''}>{item.adjustment_quantity_in_inventory_unit > 0 ? '+' : ''}{whole.format(item.adjustment_quantity_in_inventory_unit)}</strong><span>{labels[item.reason]} · {item.adjusted_at} · {item.notes}</span></div>) : <p>No corrections for this product yet. If your count disagrees with the shelf, add one here.</p>}</div></section> }

type SprayFormProps = { workspace: Workspace; assignments: CropAssignment[]; repository: InventoryRepository; done: (m: string, sprayId?: string) => void; failed: (e: unknown) => void; formDrafts?: ReturnType<typeof useFormDrafts>; initialFieldId?: string | null; prefill?: WeatherSprayPrefillIntent | null; onPrefillConsumed?: () => void }

export function SprayForm(props: SprayFormProps) {
  const requestedPrefill = props.prefill ?? null
  const prefill = requestedPrefill && props.workspace.fields.fields.some((field) => field.id === requestedPrefill.fieldId && field.is_active !== false) ? requestedPrefill : null
  return <DraftBoundary name="spray"><SprayFormContents {...props} prefill={prefill} /></DraftBoundary>
}

function SprayFormContents({ workspace, assignments, repository, done, failed, formDrafts, initialFieldId = null, prefill = null, onPrefillConsumed = () => {} }: SprayFormProps) {
  const access = useOptionalFarmAccess()
  type SprayDraft = { status: string; fieldId: string; cropId: string; acres: string; date: string; time: string; pest: string; applicator: string; license: string; wind: string; direction: string; temp: string; humidity: string; lines: Omit<SprayLine, 'key'>[] }
  const validField = (id: string) => workspace.fields.fields.some(field => field.id === id && field.is_active !== false && field.farm_id === workspace.fields.farm.id)
  const existingSprayDraft = formDrafts?.get<SprayDraft>('spray:new')
  // Starting from Weather never borrows the products or rates of a separate draft.
  const [protectDraft] = useState(() => !!(prefill && existingSprayDraft))
  const rawDraft = prefill ? null : existingSprayDraft
  const savedFieldId = rawDraft && validField(rawDraft.fieldId) ? rawDraft.fieldId : null
  const [fieldId, setFieldId] = useState(rawDraft ? savedFieldId ?? '' : prefill?.fieldId ?? (initialFieldId && validField(initialFieldId) ? initialFieldId : ''))
  const activeProducts = workspace.products.filter(product => product.is_active !== false)
  function restoreLine(line: Omit<SprayLine, 'key'>): SprayLine {
    if (!line.product_id || activeProducts.some(product => product.id === line.product_id)) return { ...line, key: crypto.randomUUID() }
    // Keep the grower's numbers for reference without applying them to a different product.
    const amounts = [
      line.rate && `${line.rate} ${unitText[line.rate_unit]} per ${rateBasisLabel[line.rate_basis]}`,
      line.total && `${line.total} ${unitText[line.total_unit]} total`,
      line.factor && `package size ${line.factor}`,
    ].filter(Boolean).join(', ')
    return { ...newSprayLine(), unavailableNote: `Original product unavailable. ${amounts ? 'Earlier you entered ' + amounts + '. ' : ''}Choose a product and enter its amounts.` }
  }
  const restoredLines = rawDraft?.lines?.length ? rawDraft.lines.filter(line => units.includes(line.rate_unit) && units.includes(line.total_unit) && ['acre', '100_gal', '100_lb', 'each'].includes(line.rate_basis)).map(restoreLine) : []
  const [lines, setLines] = useState<SprayLine[]>(restoredLines.length ? restoredLines : [newSprayLine(prefill ? '' : workspace.products.find(p => p.is_active !== false)?.id)])
  const [formVersion, setFormVersion] = useState(0)
  const [lastApplicationId, setLastApplicationId] = useState<string | null>(null)
  const [attentionNotice, setAttentionNotice] = useState('')
  const writeLock = useDraftLock('spray')
  const receipt = useSaveReceipt(lastApplicationId)
  const visibleReceipt = receipt === 'needs attention' ? null : receipt
  const fields = workspace.fields.fields.filter(field => field.is_active !== false && field.farm_id === workspace.fields.farm.id)
  const fieldAssignments = assignments.filter((assignment) => assignment.field_id === fieldId)
  const applicationYear = Number((prefill?.applicationDate ?? rawDraft?.date ?? today()).slice(0, 4))
  const currentCrops = fieldAssignments.filter(assignment => assignment.crop_year === applicationYear)
  const rememberLines = useRef(false)
  function chooseField(id: string) {
    if (fieldId === id) return
    rememberLines.current = true
    setFieldId(id)
  }
  const changeLines = (change: (current: SprayLine[]) => SprayLine[]) => { rememberLines.current = true; setLines(change) }
  const updateLine = (key: string, patch: Partial<SprayLine>) => changeLines((current) => current.map((line) => line.key === key ? { ...line, ...patch } : line))
  const form = useRef<HTMLFormElement>(null)
  function remember() {
    if (!form.current || protectDraft) return
    const data = new FormData(form.current)
    const saved = { status: value(data, 'status'), fieldId: value(data, 'field'), cropId: value(data, 'crop'), acres: value(data, 'acres'), date: value(data, 'date'), time: value(data, 'time'), pest: value(data, 'pest'), applicator: value(data, 'applicator'), license: value(data, 'license'), wind: value(data, 'wind'), direction: value(data, 'direction'), temp: value(data, 'temp'), humidity: value(data, 'humidity'), lines: lines.map(({ key: _key, ...line }) => line) }
    const hasWork = !!(saved.status === 'draft' || saved.date !== today() || saved.fieldId || saved.cropId || saved.acres || saved.time || saved.pest || saved.applicator || saved.license || saved.wind || saved.direction || saved.temp || saved.humidity || lines.some(line => line.rate || line.total || line.factor || line.unavailableNote))
    if (!hasWork) { formDrafts?.clear('spray:new'); formDrafts?.clear('spray:id'); return }
    formDrafts?.set('spray:new', saved)
  }
  useEffect(() => {
    if (!rememberLines.current) return
    rememberLines.current = false
    remember()
  }, [lines, fieldId])
  const lastSpray = formDrafts?.get<{ productIds: string[] }>('spray:last-products')
  const lastSprayProducts = lastSpray?.productIds.map(id => workspace.products.find(product => product.id === id && product.is_active !== false)).filter((product): product is InventoryProduct => !!product) ?? []
  function copyLastSprayProducts() {
    if (!lastSprayProducts.length) return
    changeLines(() => lastSprayProducts.map(product => newSprayLine(product.id)))
    setFormVersion(current => current + 1)
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lines.some(line => !activeProducts.some(product => product.id === line.product_id))) {
      setAttentionNotice('Choose an available product for each line before saving.')
      return
    }
    if (!writeLock.current.acquire()) return
    const form = new FormData(event.currentTarget)
    const applicationId = (protectDraft ? undefined : formDrafts?.get<{ id: string }>('spray:id')?.id) ?? crypto.randomUUID()
    if (!protectDraft) formDrafts?.set('spray:id', { id: applicationId })
    setLastApplicationId(applicationId)
    setAttentionNotice('')
    try {
      const products: ApplicationInput['products'] = lines.map((line) => ({ id: crypto.randomUUID(), product_id: line.product_id, rate: Number(line.rate), rate_unit: line.rate_unit, rate_basis: line.rate_basis, total_quantity: Number(line.total), total_unit: line.total_unit, package_factor: line.factor === '' ? null : Number(line.factor) }))
      const result = await repository.saveApplication({ id: applicationId, field_id: value(form, 'field'), crop_assignment_id: value(form, 'crop'), status: value(form, 'status') as 'draft' | 'completed', application_date: value(form, 'date'), start_time: value(form, 'time') || null, applied_acres: number(form, 'acres'), target_pest: value(form, 'pest') || null, applicator_name: value(form, 'applicator') || null, applicator_license_number: value(form, 'license') || null, wind_speed_mph: blankNumber(form, 'wind'), wind_direction: value(form, 'direction') || null, temperature_f: blankNumber(form, 'temp'), relative_humidity_pct: blankNumber(form, 'humidity'), products })
      if (result.kind === 'needs-attention') {
        setSaveReceipt(applicationId, 'needs attention')
        setAttentionNotice('Needs attention: this spray record may already be recorded. Check the list above and Compliance before trying again. What you typed is still here.')
        failed(new Error('This spray record needs attention. What you typed is still here.'))
        return
      }
      setSaveReceipt(applicationId, result.kind === 'confirmed' ? 'saved' : 'queued offline')
      formDrafts?.set('spray:last-products', { productIds: lines.map(line => line.product_id).filter(id => workspace.products.some(product => product.id === id && product.is_active !== false)) })
      setFieldId('')
      if (!protectDraft) { formDrafts?.clear('spray:new'); formDrafts?.clear('spray:id') }
      setLines([newSprayLine(activeProducts[0]?.id)])
      setFormVersion((current) => current + 1)
      onPrefillConsumed()
      const completed = value(form, 'status') === 'completed'
      done(result.kind === 'confirmed' ? 'Spray record saved.' : 'Spray record is kept on this device. It is not saved to your farm yet; Farm Rx checks your access before sending it.',
        result.kind === 'confirmed' && completed ? applicationId : undefined)
    } catch (caught) {
      setSaveReceipt(applicationId, 'needs attention')
      setAttentionNotice('Needs attention: this spray record may already be recorded. Check the list above and Compliance before trying again. What you typed is still here.')
      failed(caught)
    } finally { writeLock.current.release() }
  }
  return <section id="spray-record" tabIndex={-1} className="inventory-panel"><div className="card-heading">Spray record</div><NetworkStatusNote /><p className="panel-note">One field per record. Add every product in the tank.</p>{savedFieldId && initialFieldId && savedFieldId !== initialFieldId && <p className="panel-note" role="status">Your unfinished spray record for {workspace.fields.fields.find(field => field.id === savedFieldId)?.name ?? ""} is back. It stayed selected.</p>}{fields.length > 5 && <FieldPicker fields={fields} scope={access?.profile.operationContext ?? null} selectedFieldId={fieldId} onSelect={chooseField} />}
    {protectDraft && <p className="panel-note">Your other unfinished spray record is still available from Record. Finish this weather entry before leaving.</p>}
    {rawDraft && !fieldId && <p className="panel-note" role="status">Unfinished spray record. Choose a field and check the products and rates.</p>}
    {!rawDraft && initialFieldId && !validField(initialFieldId) && <p className="panel-note" role="status">That field is unavailable. Choose another field.</p>}
    {!fields.length && access && canEditFarmModule(access.profile, 'fields') && <Link className="secondary-action" to="/fields/new">Add a field</Link>}
    {fieldId && !fieldAssignments.length && access && canEditFarmModule(access.profile, 'fields') && <Link className="secondary-action" to={'/fields/' + fieldId + '?setup=crop'}>Add a crop before spraying</Link>}
    <form ref={form} inert={writeLock.current.locked} key={formVersion} className="inventory-form spray-form" onSubmit={submit} onInput={remember} onChange={remember}><label>Field<select name="field" value={fieldId} onChange={(event) => { chooseField(event.target.value) }} required><option value="">Choose field</option>{fields.map((field) => <option key={field.id} value={field.id}>{field.name}</option>)}</select></label><label>Crop<select key={fieldId} name="crop" defaultValue={rawDraft?.cropId && fieldAssignments.some(a => a.id === rawDraft.cropId) ? rawDraft.cropId : !prefill && currentCrops.length === 1 && !rawDraft?.cropId ? currentCrops[0].id : ""} required><option value="">Choose crop</option>{fieldAssignments.map((assignment) => <option key={assignment.id} value={assignment.id}>{workspace.fields.commodities.find((commodity) => commodity.id === assignment.commodity_id)?.name} · {assignment.crop_year} · {assignment.planted_acres} ac</option>)}</select></label><label>Applied acres<input name="acres" type="number" inputMode="decimal" min="0.01" step="0.01" defaultValue={rawDraft?.acres} required /></label><label>Date<input name="date" type="date" defaultValue={prefill?.applicationDate ?? rawDraft?.date ?? today()} required /></label><label>Time sprayed<input name="time" type="time" defaultValue={rawDraft?.time} /></label><label>Target pest<input name="pest" defaultValue={rawDraft?.pest} /></label><fieldset><legend>Products used</legend>{lines.map((line, index) => <div className="spray-product-row" key={line.key}><strong>Product {index + 1}</strong>{line.unavailableNote && <strong role="status">{line.unavailableNote}</strong>}<label>Product<select value={line.product_id} onChange={(event) => updateLine(line.key, { product_id: event.target.value })} required><option value="">Choose product</option>{activeProducts.map((product) => <option key={product.id} value={product.id}>{product.name}{product.is_restricted_use ? ' — restricted use' : ''}</option>)}</select></label><label>Rate<input value={line.rate} onChange={(event) => updateLine(line.key, { rate: event.target.value })} type="number" inputMode="decimal" min="0.0001" step="any" required /></label><label>Rate unit<select value={line.rate_unit} onChange={(event) => updateLine(line.key, { rate_unit: event.target.value as InventoryUnit })}>{units.map((unit) => <option key={unit} value={unit}>{unitText[unit]}</option>)}</select></label><label className="rate-basis">Rate basis<select value={line.rate_basis} onChange={(event) => updateLine(line.key, { rate_basis: event.target.value as RateBasis })}>{(['acre', '100_gal', '100_lb', 'each'] as RateBasis[]).map((basis) => <option key={basis} value={basis}>{basis === 'each' ? 'each' : `per ${rateBasisLabel[basis]}`}</option>)}</select></label><label>Total used<input value={line.total} onChange={(event) => updateLine(line.key, { total: event.target.value })} type="number" inputMode="decimal" min="0.0001" step="any" required /></label><label>Total unit<select value={line.total_unit} onChange={(event) => updateLine(line.key, { total_unit: event.target.value as InventoryUnit })}>{units.map((unit) => <option key={unit} value={unit}>{unitText[unit]}</option>)}</select></label><label>Size of one package, in the unit you track it in (if needed)<input value={line.factor} onChange={(event) => updateLine(line.key, { factor: event.target.value })} type="number" inputMode="decimal" min="0.0001" step="any" /></label>{lines.length > 1 && <button type="button" onClick={() => changeLines((current) => current.filter((item) => item.key !== line.key))}>Remove product</button>}</div>)}{lastSprayProducts.length > 0 && !rawDraft && <button type="button" onClick={copyLastSprayProducts} aria-label={`Copy last spray products: ${lastSprayProducts.map(product => product.name).join(", ")}`}>Copy last products: {lastSprayProducts.map(product => product.name).join(", ")}</button>}<button type="button" className="secondary-action" onClick={() => changeLines((current) => [...current, newSprayLine(workspace.products.find(p => p.is_active !== false)?.id)])}>Add another product</button></fieldset><fieldset><legend>Applicator and weather</legend><label>Applicator name<input name="applicator" defaultValue={rawDraft?.applicator} /></label><label>License no.<input name="license" defaultValue={rawDraft?.license} /></label><label>Wind mph<input name="wind" type="number" inputMode="decimal" min="0" max="250" step="0.1" defaultValue={prefill?.windSpeedMph ?? rawDraft?.wind ?? ''} /></label><label>Wind direction<select name="direction" defaultValue={prefill?.windDirection ?? rawDraft?.direction ?? ''}><option value="">Not recorded</option>{['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW', 'CALM', 'VARIABLE'].map((direction) => <option key={direction} value={direction}>{direction === 'CALM' ? 'Calm' : direction === 'VARIABLE' ? 'Variable' : direction}</option>)}</select></label><label>Temperature °F<input name="temp" type="number" inputMode="decimal" min="-100" max="160" step="0.1" defaultValue={prefill?.temperatureF ?? rawDraft?.temp ?? ''} /></label><label>Relative humidity %<input name="humidity" type="number" inputMode="decimal" min="0" max="100" step="0.1" defaultValue={rawDraft?.humidity} /></label></fieldset><label>Status<select name="status" defaultValue={rawDraft?.status === 'draft' ? 'draft' : 'completed'}><option value="completed">Complete record</option><option value="draft">Save draft</option></select></label><div className="phone-form-save-bar"><button className="primary-action" type="submit">Save spray record</button></div>{rawDraft && <button type="button" onClick={() => { formDrafts?.clear("spray:new"); formDrafts?.clear('spray:id'); setFieldId(initialFieldId && validField(initialFieldId) ? initialFieldId : ""); setLines([newSprayLine(activeProducts[0]?.id)]); setFormVersion(current => current + 1); }}>Discard unfinished spray</button>}{attentionNotice && <p className="inventory-error" role="status">{attentionNotice}</p>}<SaveReceipt state={visibleReceipt} /></form></section>
}

const rateBasisLabel: Record<RateBasis, string> = { acre: 'acre', '100_gal': '100 gal', '100_lb': '100 lb', each: 'each' }
const unitText: Record<InventoryUnit, string> = { gal: 'gal', qt: 'qt', pt: 'pt', fl_oz: 'fl oz', l: 'liters', ml: 'mL', lb: 'lb', oz: 'oz', ton: 'ton', kg: 'kg', g: 'g', each: 'each', bag: 'bag', case: 'case', tote: 'tote', seed_unit: 'seed units', bulk_unit: 'bulk units' }
const unitLabel = (unit: InventoryUnit) => unitText[unit] ?? unit
const recorded = (value: string | null) => value ?? 'Not recorded'
const detailNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 })
const measured = (value: number | null, suffix: string) => value === null ? 'Not recorded' : `${detailNumber.format(value)}${suffix}`

export function ComplianceRecordDetails({ record, lines }: { record: ApplicationRecord; lines: ApplicationProduct[] }) {
  return <div className="compliance-record-details"><dl><div><dt>Application time</dt><dd>{recorded(record.start_time)}</dd></div><div><dt>Target pest</dt><dd>{recorded(record.target_pest)}</dd></div><div><dt>Applicator</dt><dd>{recorded(record.applicator_name_snapshot)}</dd></div><div><dt>License or certification number entered</dt><dd>{recorded(record.applicator_license_number_snapshot)}</dd></div><div><dt>Wind</dt><dd>{record.wind_speed_mph === null && record.wind_direction === null ? 'Not recorded' : `${measured(record.wind_speed_mph, ' mph')} · ${recorded(record.wind_direction)}`}</dd></div><div><dt>Temperature</dt><dd>{measured(record.temperature_f, ' °F')}</dd></div><div><dt>Relative humidity</dt><dd>{measured(record.relative_humidity_pct, '%')}</dd></div></dl><div className="compliance-product-details">{lines.length ? lines.map((line) => <section key={line.id} aria-label={`Saved product: ${line.product_name_snapshot}`}><h3>{line.product_name_snapshot}</h3><dl><div><dt>Rate</dt><dd>{detailNumber.format(line.rate)} {unitLabel(line.rate_unit)} per {rateBasisLabel[line.rate_basis]}</dd></div><div><dt>Total used</dt><dd>{detailNumber.format(line.total_quantity)} {unitLabel(line.total_unit)}</dd></div><div><dt>EPA registration number</dt><dd>{recorded(line.epa_registration_number_snapshot)}</dd></div><div><dt>Restricted use</dt><dd>{line.is_restricted_use_snapshot ? 'Yes' : 'No'}</dd></div><div><dt>Signal word</dt><dd>{line.signal_word_snapshot === null ? 'Not recorded' : line.signal_word_snapshot}</dd></div><div><dt>Restricted-entry interval (REI)</dt><dd>{measured(line.restricted_entry_interval_hours_snapshot, ' hr')}</dd></div><div><dt>Preharvest interval (PHI)</dt><dd>{measured(line.preharvest_interval_hours_snapshot, ' hr')}</dd></div><div><dt>Maximum label rate</dt><dd>{line.max_label_rate_snapshot === null || line.max_label_rate_unit_snapshot === null || line.max_label_rate_basis_snapshot === null ? 'Not recorded' : `${detailNumber.format(line.max_label_rate_snapshot)} ${unitLabel(line.max_label_rate_unit_snapshot)} per ${rateBasisLabel[line.max_label_rate_basis_snapshot]}`}</dd></div></dl></section>) : <p>No product recorded</p>}</div></div>
}

export function ComplianceView({ workspace, showIncomplete, setShowIncomplete, targetApplication, targetField }: {
  targetApplication?: string | null; targetField?: string | null; workspace: Workspace; showIncomplete: boolean; setShowIncomplete: (value: boolean) => void }) { const evaluated = workspace.applications.filter((record) => record.status === 'completed').map((record) => ({ record, lines: workspace.application_products.filter((line) => line.application_id === record.id), facts: compliance(record, workspace.application_products.filter((line) => line.application_id === record.id), workspace) })); const records = showIncomplete ? evaluated.filter(({ facts }) => !facts.complete) : evaluated
  const selected = records.find(({ record }) => record.id === targetApplication &&
    record.farm_id === workspace.fields.farm.id && record.field_id === targetField)
  return <section className="inventory-panel compliance-panel"><div className="compliance-heading"><div><div className="card-heading">Compliance records</div><p className="panel-note">Your completed spray records, with missing details flagged. The product label and current rules still apply.</p></div><label className="check-label"><input type="checkbox" checked={showIncomplete} onChange={(event) => setShowIncomplete(event.target.checked)} /> Incomplete only</label></div>
    {targetApplication && !selected && !showIncomplete && <p role="status">This application isn’t available for that field.</p>}
    {records.length ? <div className="compliance-list">{records.map(({ record, lines, facts }) => { const field = workspace.fields.fields.find((item) => item.id === record.field_id); return <article key={record.id} ref={selected?.record === record ? focusReminder : undefined} tabIndex={-1}><h2>{field?.name ?? 'Field'} · {record.application_date}</h2><p>{facts.products.join(', ') || 'No product recorded'} · {whole.format(record.applied_acres)} acres</p><ComplianceRecordDetails record={record} lines={lines} /><div className="check-columns"><div><strong>Required for RUP records</strong>{facts.required.length ? <ul>{facts.required.map((item) => <li key={item}>{item}</li>)}</ul> : <p>{facts.isRup ? 'Has the federal restricted-use items we check.' : 'No restricted-use product in this record.'}</p>}</div><div><strong>Good practice</strong>{facts.good.length ? <ul>{facts.good.map((item) => <li key={item}>{item}</li>)}</ul> : <p>Has all the good-practice details.</p>}</div></div><p className="label-facts">{facts.label}</p></article> })}</div> : <TeachingEmpty title={showIncomplete ? 'No records are missing details.' : 'No completed spray records yet.'} action={showIncomplete ? 'Every completed record has the details we check.' : 'Save a spray record here when a field is treated.'} />}</section> }

function compliance(record: ApplicationRecord, lines: ApplicationProduct[], workspace: Workspace) { const rup = lines.filter((line) => line.is_restricted_use_snapshot); const required: string[] = []; const good: string[] = []; const isRup = rup.length > 0; if (isRup) { if (!rup.every((line) => line.product_name_snapshot)) required.push('Product or brand name'); if (!rup.every((line) => line.epa_registration_number_snapshot)) required.push('EPA registration number'); if (!lines.every((line) => line.total_quantity > 0)) required.push('Total amount used'); if (!record.application_date) required.push('Application date'); if (!workspace.fields.fields.some((field) => field.id === record.field_id)) required.push('Identifiable field location'); if (!workspace.fields.crop_assignments.some((crop) => crop.id === record.crop_assignment_id && crop.field_id === record.field_id)) required.push('Crop or site'); if (!(record.applied_acres > 0)) required.push('Treated acres'); if (!record.applicator_name_snapshot) required.push('Applicator name'); if (!record.applicator_license_number_snapshot) required.push('Applicator certification number') }
  if (!record.start_time) good.push('Application time'); if (!record.target_pest) good.push('Target pest'); if (record.wind_speed_mph === null) good.push('Wind speed'); if (!record.wind_direction) good.push('Wind direction'); if (record.temperature_f === null) good.push('Temperature'); if (record.relative_humidity_pct === null) good.push('Relative humidity'); lines.forEach((line) => { const prefix = lines.length > 1 ? `${line.product_name_snapshot}: ` : ''; if (!(line.rate > 0)) good.push(`${prefix}Application rate`); const rateFactor = conversionFactor(line.rate_unit, line.total_unit); if (line.rate_basis === 'acre' && rateFactor !== null) { const expected = line.rate * record.applied_acres * rateFactor; if (Math.abs(line.total_quantity - expected) > Math.max(expected * .01, .0001)) good.push(`${prefix}Rate and total do not match`)} else if (line.rate_basis === 'acre') good.push(`${prefix}Rate/total check not evaluated for these units`); if (line.max_label_rate_snapshot !== null && line.max_label_rate_basis_snapshot === line.rate_basis) { const maxFactor = conversionFactor(line.rate_unit, line.max_label_rate_unit_snapshot!); if (maxFactor === null) good.push(`${prefix}Label maximum check not evaluated for these units`); else if (line.rate * maxFactor > line.max_label_rate_snapshot) good.push(`${prefix}Rate is above saved label maximum`) } if (line.restricted_entry_interval_hours_snapshot === null) good.push(`${prefix}REI hours unknown`); if (line.preharvest_interval_hours_snapshot === null) good.push(`${prefix}PHI hours unknown`) }); const label = lines.map((line) => `${line.product_name_snapshot}: ${line.signal_word_snapshot ? `signal word ${line.signal_word_snapshot}; ` : ''}REI ${line.restricted_entry_interval_hours_snapshot === null ? 'unknown' : `${line.restricted_entry_interval_hours_snapshot} hr`}; PHI ${line.preharvest_interval_hours_snapshot === null ? 'unknown' : `${line.preharvest_interval_hours_snapshot} hr`}${line.max_label_rate_snapshot === null ? '; label maximum unknown' : `; max ${line.max_label_rate_snapshot} ${line.max_label_rate_unit_snapshot}/${line.max_label_rate_basis_snapshot}`}`).join(' · '); return { required, good, products: lines.map((line) => line.product_name_snapshot), label, isRup, complete: required.length === 0 && good.length === 0 } }
function TeachingEmpty({ title, action }: { title: string; action: string }) { return <div className="teaching-empty"><h2>{title}</h2><p>{action}</p></div> }

export function deriveProgramApplicationRecordCards(workspace: Pick<InventoryWorkspace, 'applications' | 'application_products' | 'program_application_products'>) { return workspace.applications.flatMap((record) => { const programLines = workspace.program_application_products.filter((product) => product.application_record_id === record.id); if (!programLines.length) return []; return [{ record, programLines, inventoryLines: workspace.application_products.filter((product) => product.application_id === record.id), statusLabel: record.status === 'draft' ? 'Draft' : 'Completed' }] }) }

function ProgramDraftRecords({ workspace }: { workspace: Workspace }) {
  const [open, setOpen] = useState<string | null>(null); const records = deriveProgramApplicationRecordCards(workspace); if (!records.length) return null
  return <section className="inventory-panel"><div className="card-heading">Records from Programs</div><p className="panel-note">The program products on these records did not change your on-hand count.</p>{records.map(({ record, programLines, inventoryLines, statusLabel }) => <article className="program-draft-record" key={record.id}><div><strong>{formatFarmDate(record.application_date)} · {whole.format(record.applied_acres)} acres · {statusLabel}</strong>{inventoryLines.length > 0 && <p>{record.status === 'completed' ? 'Also on this record, taken out of on hand: ' : 'Also on this draft, not taken out of on hand yet: '}{inventoryLines.map((line) => line.product_name_snapshot).join(', ')}.</p>}</div><button className="secondary-action" onClick={() => setOpen(open === record.id ? null : record.id)}>{open === record.id ? 'Close' : 'Open record'}</button>{open === record.id && <><p><strong>Products entered for this program</strong></p><ul>{programLines.map((product) => <li key={product.assigned_product_id}>{product.actual_product_name} · {product.actual_rate_text} {product.actual_unit_text}{product.actual_cost_per_acre === null ? ' · cost not entered' : ` · $${product.actual_cost_per_acre}/ac`}</li>)}</ul><p>These did not change your on-hand count.</p></>}</article>)}</section>
}
