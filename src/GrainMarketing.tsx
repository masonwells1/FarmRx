import { useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { amendPreview, priceLots, type Amendment } from './data/grainAmendments'
import { finalCashPrice } from './data/grainPosition'
import { confirmDialog } from './components/ConfirmDialog'
import { basisCentsPrompt, basisLooksLikeCents, planDateFor, type GrainWorkspace, type GrainServices, type GrainContract } from './data/grain'
import { createSubmitLock } from './lib/submitLock'
import { farmerError } from './lib/farmerErrors'
import { SaveReceipt } from './components/SaveReceipt'
import { useSaveReceipt } from './lib/saveReceipt'

type Props = { workspace: GrainWorkspace; services: GrainServices; onSaved: () => Promise<void> }
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 })
const amount = (form: FormData, name: string) => {
  const value = String(form.get(name) ?? '').trim()
  return value ? Number(value) : NaN
}

export function OpeningCrop({ workspace, services, onSaved }: Props) {
  const today = planDateFor(new Date(), workspace.fields.farm.time_zone)
  const year = Number(today.slice(0,4))
  const [receiptId, setReceiptId] = useState<string | null>(null)
  const receipt = useSaveReceipt(receiptId)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const lock = useRef(createSubmitLock())
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const crop_year = amount(data, 'year')
    const commodity_id = String(data.get('commodity'))
    if (String(data.get('asOf')) < crop_year + '-01-01') return setError('The opening date cannot be before the harvest year.')
    if (workspace.production_estimates.some(e => e.crop_year === crop_year && e.commodity_id === commodity_id && e.operating_entity_id === null && e.enterprise_label === null))
      return setError('This crop already has a position. Use its card to update actual bushels.')
    if (!lock.current.acquire()) return
    setSaving(true)
    setError('')
    const now = new Date().toISOString()
    const id = services.createGrainId()
    try {
      setReceiptId(id)
      await services.grainRepository.saveProductionEstimate({
        id, farm_id: workspace.fields.farm.id, crop_year, commodity_id,
        operating_entity_id: null, enterprise_label: null, planted_acres: 0,
        aph_yield: amount(data, 'yield'), expected_bushels: 0,
        actual_bushels: amount(data, 'bushels'), drives_math: 'actual',
        notes: 'Opening position as of ' + data.get('asOf'), created_at: now, updated_at: now,
      })
      form.reset()
      await onSaved()
    } catch (err) { setError(farmerError(err, 'save the opening position')) }
    finally { lock.current.release(); setSaving(false) }
  }
  return <details className="grain-section grain-opening">
    <summary>Add carryover from an earlier harvest</summary>
    <p>Start with the whole farm’s total bushels harvested for this crop, including any already sold. You can enter them without adding fields.</p>
    <form className="grain-marketing-form" onSubmit={save}>
      <label>Harvest year<input name="year" type="number" min="1900" max={year} required defaultValue={year - 1} /></label>
      <label>Crop<select name="commodity" required defaultValue=""><option value="">Choose a crop</option>
        {workspace.fields.commodities.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>As of<input name="asOf" type="date" required max={today} defaultValue={today} /></label>
      <label>Historical yield (bu/ac)<input type="number" min="0.0001" step="0.0001" name="yield" required /></label>
      <label>Harvested bushels<input type="number" min="0.01" step="0.01" name="bushels" required /></label>
      <button className="primary-action" disabled={saving}>{saving ? 'Saving…' : 'Add opening position'}</button>
    </form>
    <SaveReceipt state={receipt} />
    {error && <p className="form-error" role="alert">{error}</p>}
    <p>This creates the crop only. Enter stored grain in <Link to="/grain/storage">Bins &amp; basis</Link> and existing sales, deliveries and delayed pricing in <Link to="/grain/contracts">Contracts</Link>. Record each once.</p>
  </details>
}

export function ContractHistory({ contract }: { contract: GrainContract }) {
  const entries = contract.marketing_history
  if (!entries?.length) return null
  const lots = priceLots(contract)
  return <details className="grain-history">
    <summary>{lots.priced ? lots.priced.toLocaleString('en-US') + ' bu priced · ' : ''}History ({entries.length})</summary>
    <ol>{entries.map(({ request: r, at, before, price }) => <li key={r.id}>
      <strong>{at.slice(0,10)} · </strong>
      {r.kind === 'price' && <>{r.bushels.toLocaleString('en-US')} bu at {dollars.format(price!)}/bu</>}
      {r.kind === 'roll' && <>Rolled {before.futures_month?.slice(0,7)} to {r.month.slice(0,7)} · spread {dollars.format(r.spread)}/bu · fee {dollars.format(r.fee_cents/100)}</>}
      {r.kind === 'correct' && <>Correction · {before.crop_year} → {r.crop_year}{r.sale_date !== undefined && <> · sold {before.sale_date ?? 'undated'} → {r.sale_date ?? 'undated'}</>}{r.futures_month && <> · original futures {r.futures_month.slice(0,7)}</>}{r.value !== null && <> · previous cash {before.cash_price === null ? 'open' : dollars.format(before.cash_price)} · new base {dollars.format(r.value)}/bu</>}</>}
      <small>{r.reason}</small>
    </li>)}</ol>
  </details>
}

export function AmendContract({ contract, unpricedBushels, services, workspace, onSaved }: Props & { contract: GrainContract; unpricedBushels?: number }) {
  const [kind, setKind] = useState<Amendment['kind']>(finalCashPrice(contract) === null ? 'price' : 'correct')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const lock = useRef(createSubmitLock())
  const open = finalCashPrice(contract) === null
  const hta = contract.contract_type === 'hta'
  const { remaining } = priceLots(contract)
  const covered = open && unpricedBushels !== undefined && remaining > unpricedBushels
    ? `The first ${(remaining - unpricedBushels).toLocaleString('en-US')} bu already have a settlement. Record the contract prices in order. Only ${unpricedBushels.toLocaleString('en-US')} bu still need a price. Settlements keep their original value.`
    : ''
  const canRoll = open && hta && !!contract.futures_month
  const hasTickets = workspace.grain_loads.some(row => row.destination_grain_contract_id === contract.id)
  const hasOffer = workspace.firm_offers.some(row => row.filled_contract_id === contract.id)
  const allowYear = !hasTickets && !hasOffer
  const operationId = useRef<string | null>(null)
  if (!services.grainRepository.amendContract) return null
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!lock.current.acquire()) return
    setError('')
    const form = new FormData(event.currentTarget)
    const reason = String(form.get('reason') ?? '').trim()
    const id = operationId.current ??= services.createGrainId()
    const fee = amount(form, 'fee')
    const request: Amendment = kind === 'price'
      ? { id, reason, kind, value: amount(form, 'value'), bushels: amount(form, 'bushels') }
      : kind === 'roll' ? { id, reason, kind, month: String(form.get('month')) + '-01', spread: amount(form,'spread'), fee_cents: Math.round(fee * 100) }
        : { id, reason, kind, crop_year: amount(form,'year'),
            sale_date: String(form.get('sale') ?? '') || null,
            ...(form.get('original') ? {futures_month:String(form.get('original'))+'-01'} : {}), value: form.get('value') ? amount(form,'value') : null }
    try {
      let preview: GrainContract
      try { preview = amendPreview(contract, request, 'preview', new Date().toISOString()) }
      catch (err) { setError(err instanceof Error ? err.message : 'Check this change.'); return }
      setSaving(true)
      const change = request.kind === 'price'
        ? `Price ${request.bushels.toLocaleString('en-US')} bu at ${dollars.format(preview.marketing_history!.at(-1)!.price!)}/bu including premium. ${hta && basisLooksLikeCents(request.value) ? basisCentsPrompt(request.value).body : ''}`
        : request.kind === 'roll'
          ? `Roll ${remaining.toLocaleString('en-US')} contract bu to ${request.month.slice(0,7)} at ${dollars.format(preview.futures_price!)}/bu futures. Add ${dollars.format(request.fee_cents / 100)} in fees.`
          : `Keep the existing deliveries on the ${preview.crop_year} crop. ${request.sale_date ? 'Sale date ' + request.sale_date + '. ' : contract.sale_date ? 'Remove the sale date from monthly actuals. ' : ''}${request.futures_month ? 'Original futures ' + request.futures_month.slice(0,7) + '. ' : ''} ${request.value === null ? 'The price stays the same.' : 'Replace the price for all bushels with ' + dollars.format(finalCashPrice(preview)!) + '/bu including premium.'}`
      if (!await confirmDialog({ title: 'Confirm amendment', body: contract.buyer + ' · ' + contract.crop_year + ' crop. ' + change + (covered ? ' ' + covered : ''), confirmLabel: 'Record amendment' })) return
      await services.grainRepository.amendContract!(contract, request)
      await onSaved()
    } catch (err) { setError(farmerError(err, 'confirm this change. Refresh and check contract history before retrying')) }
    finally { lock.current.release(); setSaving(false) }
  }
  return <details className="grain-amend">
    <summary>{open ? 'Price bushels' + (canRoll ? ', roll' : '') + ' or correct' : 'Correct year, date or price'}</summary>
    <form className="grain-marketing-form" onSubmit={submit} onChange={() => { operationId.current = null; setError('') }}>
      <fieldset className="grain-marketing-form" disabled={saving}>
      <label>Change<select value={kind} disabled={saving} onChange={e => setKind(e.target.value as Amendment['kind'])}>
        {open && <option value="price">Price part or all</option>}
        {canRoll && <option value="roll">Roll remaining HTA</option>}
        <option value="correct">Correct contract</option>
      </select></label>
      {covered && <small>{covered}</small>}
      {kind === 'price' && <>
        <label>Bushels ({remaining} {covered ? 'without a contract price' : 'open'})<input name="bushels" type="number" min="0.01" step="0.01" max={remaining} defaultValue={remaining} required /></label>
        <label>{hta ? 'Basis' : contract.contract_type === 'basis' ? 'Futures' : 'Cash before premium'} $/bu<input name="value" type="number" step="0.000001" required /></label>
      </>}
      {kind === 'roll' && <>
        <label>Roll from {contract.futures_month?.slice(0,7)} to<input name="month" type="month" required /></label>
        <label>Signed spread $/bu<input name="spread" type="number" step="0.000001" required /></label>
        <label>Total roll fee $<input name="fee" type="number" min="0" step="0.01" defaultValue="0" required /></label>
      </>}
      {kind === 'correct' && <>
        <label>Harvest year<select name="year" defaultValue={contract.crop_year}>
          {[...new Set([contract.crop_year, ...workspace.production_estimates.filter(e => allowYear && e.commodity_id === contract.commodity_id && e.operating_entity_id === contract.operating_entity_id && e.enterprise_label === contract.enterprise_label).map(e => e.crop_year)])].map(year => <option key={year}>{year}</option>)}
        </select></label>
        <label>Sale date (optional)<input name="sale" type="date" defaultValue={contract.sale_date ?? ""} /><small>Clear to leave this sale out of monthly actuals.</small></label>
        {open && hta && !contract.futures_month && <label>Original futures month (optional)<input name="original" type="month" /></label>}
        {!open && <label>Replace whole base price $/bu (optional)<input name="value" type="number" min="0.000001" step="0.000001" /></label>}
        <small>{!allowYear ? 'The linked ticket or offer locks this year. ' : 'Add the destination crop first. '}Recorded deliveries stay on this contract. A new price replaces the whole base price before premium.</small>
      </>}
      <label>Reason or reference<input name="reason" required maxLength={400} /></label>
      </fieldset>
      <button className="secondary-action" disabled={saving}>{saving ? 'Saving…' : 'Save amendment'}</button>
    </form>
    {error && <p role="alert" className="form-error">{error}</p>}
  </details>
}
