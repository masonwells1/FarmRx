import { useState, type FormEvent } from 'react'
import type { GrainLoad, GrainServices, GrainWorkspace, ProductionEstimate } from './data/grain'
import { farmCalendarDate } from './data/farmDates'
import './grainSettlements.css'

type SettlementRow = { id: string; farm_id: string; grain_load_id: string | null; grain_contract_delivery_id: string | null; settled_on: string; wet_bushels: number; dry_bushels: number; paid_bushels: number; shrink_bushels: number; price_dollars_per_bu: number; gross_cents: number; checkoff_cents: number; discounts_cents: number; net_cents: number; payment_due_on: string | null; note: string | null; created_at: string }
type PaymentRow = { id: string; farm_id: string; grain_settlement_id: string; paid_on: string; amount_cents: number; payment_kind: 'advance' | 'payment'; note: string | null; created_at: string }
type SettlementServices = GrainServices & { grainRepository: GrainServices['grainRepository'] & { saveSettlement?: (row: SettlementRow) => Promise<SettlementRow>; saveSettlementPayment?: (row: PaymentRow) => Promise<PaymentRow> } }
type Source = { id: string; label: string; date: string; bushels: number; loadId: string | null; deliveryId: string | null }
type LoadWithSaleKind = GrainLoad & { sale_kind?: 'sale' | 'contract' | 'storage' | 'delayed_pricing' | null }
type WorkspaceWithSettlements = GrainWorkspace & { grain_settlements?: SettlementRow[]; grain_settlement_payments?: PaymentRow[]; grain_loads: LoadWithSaleKind[]; capabilities?: GrainWorkspace['capabilities'] & { grain_settlements?: boolean } }
const dollars = (cents: number) => (cents / 100).toLocaleString(undefined, { style: 'currency', currency: 'USD' })
const num = (value: string) => value.trim() === '' ? NaN : Number(value)

export interface GrainSettlementsProps { workspace: GrainWorkspace; services: GrainServices; onSaved: () => Promise<void>; estimate: ProductionEstimate; canWrite: boolean }

export function GrainSettlements({ workspace, services, onSaved, estimate, canWrite }: GrainSettlementsProps) {
  const repo = (services as SettlementServices).grainRepository
  const settlementWorkspace = workspace as WorkspaceWithSettlements
  const loads = settlementWorkspace.grain_loads as LoadWithSaleKind[]
  const settlements = (settlementWorkspace.grain_settlements ?? []).filter((row) => row.farm_id === estimate.farm_id)
  const payments = (settlementWorkspace.grain_settlement_payments ?? []).filter((row) => row.farm_id === estimate.farm_id)
  const todayDate = farmCalendarDate(new Date(), workspace.fields.farm.time_zone)
  const directLoads = loads.filter((load) => !load.voided_at && load.farm_id === estimate.farm_id && load.crop_year === estimate.crop_year && load.commodity_id === estimate.commodity_id && load.destination_kind === 'buyer' && (load.sale_kind === 'sale' || load.sale_kind === 'delayed_pricing'))
  const deliveries = workspace.grain_contract_deliveries.filter((delivery) => workspace.grain_contracts.some((contract) => contract.id === delivery.grain_contract_id && contract.farm_id === estimate.farm_id && contract.crop_year === estimate.crop_year && contract.commodity_id === estimate.commodity_id))
  const sources: Source[] = [
    ...directLoads.map((load) => ({ id: `load:${load.id}`, label: `${load.destination_buyer || 'Buyer sale'} · ${load.sale_kind === 'delayed_pricing' ? 'Delayed pricing' : 'Sale'} · ${load.load_date}`, date: load.load_date, bushels: load.net_bushels, loadId: load.id, deliveryId: null })),
    ...deliveries.map((delivery) => { const contract = workspace.grain_contracts.find((row) => row.id === delivery.grain_contract_id)!; return { id: `delivery:${delivery.id}`, label: `${contract.buyer} · contract delivery · ${delivery.delivered_on}`, date: delivery.delivered_on, bushels: delivery.bushels, loadId: null, deliveryId: delivery.id } }),
  ]
  const settledWet = (source: Source) => settlements.filter((row) => source.loadId ? row.grain_load_id === source.loadId : row.grain_contract_delivery_id === source.deliveryId).reduce((sum, row) => sum + row.wet_bushels, 0)
  const settlementById = new Map(settlements.map((row) => [row.id, row]))
  const paidBySettlement = (id: string) => payments.filter((row) => row.grain_settlement_id === id).reduce((sum, row) => sum + row.amount_cents, 0)
  const availableSources = sources.filter((source) => source.bushels - settledWet(source) > 0.004)
  const openSettlements = settlements.filter((row) => row.net_cents > paidBySettlement(row.id))
  const delivered = sources.reduce((sum, source) => sum + source.bushels, 0)
  const netCents = settlements.reduce((sum, row) => sum + row.net_cents, 0)
  const paidCents = settlements.reduce((sum, row) => sum + paidBySettlement(row.id), 0)
  const receivableCents = Math.max(0, netCents - paidCents)
  const overdueCents = settlements.reduce((sum, row) => row.payment_due_on && row.payment_due_on < todayDate ? sum + Math.max(0, row.net_cents - paidBySettlement(row.id)) : sum, 0)
  const weekEnd = new Date(Date.parse(`${todayDate}T00:00:00Z`) + 7 * 86400000).toISOString().slice(0, 10)
  const tasks = [
    ...workspace.grain_contracts.filter((contract) => contract.farm_id === estimate.farm_id && contract.crop_year === estimate.crop_year && contract.commodity_id === estimate.commodity_id).flatMap((contract) => { const amount = Math.max(0, contract.bushels - workspace.grain_contract_deliveries.filter((row) => row.grain_contract_id === contract.id).reduce((sum, row) => sum + row.bushels, 0)); return amount > 0 && contract.delivery_end ? [{ date: contract.delivery_end, label: `Deliver ${amount.toLocaleString()} bu to ${contract.buyer}`, kind: 'Delivery' }] : [] }),
    ...sources.filter((source) => source.bushels > settledWet(source)).map((source) => ({ date: source.date, label: `Finish settlement for ${(source.bushels - settledWet(source)).toLocaleString()} delivered bu`, kind: 'Settlement' })),
    ...settlements.filter((row) => row.payment_due_on && row.payment_due_on >= todayDate && row.payment_due_on <= weekEnd && row.net_cents > paidBySettlement(row.id)).map((row) => ({ date: row.payment_due_on!, label: `Payment due for ${dollars(row.net_cents - paidBySettlement(row.id))}`, kind: 'Payment' })),
    ...workspace.firm_offers.filter((offer) => offer.farm_id === estimate.farm_id && offer.crop_year === estimate.crop_year && offer.commodity_id === estimate.commodity_id && offer.status === 'open' && offer.expires_on && offer.expires_on >= todayDate && offer.expires_on <= weekEnd).map((offer) => ({ date: offer.expires_on!, label: `Firm offer expires at ${offer.buyer}`, kind: 'Offer' })),
    ...workspace.grain_contract_deliveries.flatMap((delivery) => { const load = delivery.grain_load_id ? workspace.grain_loads.find((row) => row.id === delivery.grain_load_id) : undefined; const contract = workspace.grain_contracts.find((row) => row.id === delivery.grain_contract_id); return load && contract && contract.farm_id === estimate.farm_id && contract.crop_year === estimate.crop_year && contract.commodity_id === estimate.commodity_id && Math.abs(load.net_bushels - delivery.bushels) > 0.01 ? [{ date: delivery.delivered_on, label: `Check ticket mismatch: ${load.net_bushels.toLocaleString()} load bu vs ${delivery.bushels.toLocaleString()} contract bu`, kind: 'Mismatch' }] : [] }),
    ...loads.filter((load) => !load.voided_at && load.farm_id === estimate.farm_id && load.crop_year === estimate.crop_year && load.commodity_id === estimate.commodity_id && !load.ticket_number?.trim() && (load.destination_kind === 'contract' || load.destination_kind === 'buyer')).map((load) => ({ date: load.load_date, label: `${load.destination_buyer || 'Buyer'} load has no scale ticket number`, kind: 'Ticket reminder' })),
  ].sort((a, b) => a.date.localeCompare(b.date))

  const [sourceId, setSourceId] = useState('')
  const [wet, setWet] = useState('')
  const [dry, setDry] = useState('')
  const [paidBushels, setPaidBushels] = useState('')
  const [price, setPrice] = useState('')
  const [checkoff, setCheckoff] = useState('0')
  const [discounts, setDiscounts] = useState('0')
  const [settledOn, setSettledOn] = useState(todayDate)
  const [dueOn, setDueOn] = useState('')
  const [settlementNote, setSettlementNote] = useState('')
  const [paymentId, setPaymentId] = useState('')
  const [amount, setAmount] = useState('')
  const [paidOn, setPaidOn] = useState(todayDate)
  const [paymentKind, setPaymentKind] = useState<'advance' | 'payment'>('payment')
  const [paymentNote, setPaymentNote] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const selectedSource = availableSources.find((source) => source.id === sourceId)
  const selectedSettlement = settlementById.get(paymentId)
  const writable = canWrite && settlementWorkspace.capabilities?.grain_settlements !== false && !!repo.saveSettlement && !!repo.saveSettlementPayment
  const recordSettlement = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError('')
    if (!writable || !selectedSource) return
    const wetN = num(wet), dryN = num(dry), paidN = num(paidBushels), priceN = num(price), checkN = num(checkoff), discountN = num(discounts)
    if (![wetN, dryN, paidN, priceN, checkN, discountN].every(Number.isFinite) || wetN <= 0 || dryN <= 0 || dryN > wetN || paidN < 0 || paidN > dryN || priceN < 0 || checkN < 0 || discountN < 0 || wetN > selectedSource.bushels - settledWet(selectedSource) + 0.005) { setError('Check the settlement amounts. Wet bushels must fit the remaining delivered amount, dry bushels cannot exceed wet bushels, and paid bushels cannot exceed dry bushels.'); return }
    setBusy(true)
    try { await repo.saveSettlement!({ id: services.createGrainId(), farm_id: estimate.farm_id, grain_load_id: selectedSource.loadId, grain_contract_delivery_id: selectedSource.deliveryId, settled_on: settledOn, wet_bushels: wetN, dry_bushels: dryN, paid_bushels: paidN, shrink_bushels: wetN - dryN, price_dollars_per_bu: priceN, gross_cents: 0, checkoff_cents: Math.round(checkN * 100), discounts_cents: Math.round(discountN * 100), net_cents: 0, payment_due_on: dueOn || null, note: settlementNote.trim() || null, created_at: new Date().toISOString() }); await onSaved(); setWet(''); setDry(''); setPaidBushels(''); setSettlementNote('') }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Settlement did not save. Try again.') } finally { setBusy(false) }
  }
  const recordPayment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError('')
    if (!writable || !selectedSettlement) return
    const amountN = num(amount), balance = selectedSettlement.net_cents - paidBySettlement(selectedSettlement.id)
    if (!Number.isFinite(amountN) || amountN <= 0 || Math.round(amountN * 100) > balance) { setError('Enter a positive payment that does not exceed the remaining balance.'); return }
    setBusy(true)
    try { await repo.saveSettlementPayment!({ id: services.createGrainId(), farm_id: estimate.farm_id, grain_settlement_id: selectedSettlement.id, paid_on: paidOn, amount_cents: Math.round(amountN * 100), payment_kind: paymentKind, note: paymentNote.trim() || null, created_at: new Date().toISOString() }); await onSaved(); setAmount(''); setPaymentNote('') }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Payment did not save. Try again.') } finally { setBusy(false) }
  }

  return <section className="grain-settlements" aria-labelledby="grain-settlements-title">
    <header><h2 id="grain-settlements-title">Settlements and delivery schedule</h2><p>Record scale settlement details, track buyer payments, and see grain tasks due this week.</p></header>
    <dl className="grain-settlement-summary"><div><dt>Delivered</dt><dd>{delivered.toLocaleString()} bu</dd></div><div><dt>Net settled</dt><dd>{dollars(netCents)}</dd></div><div><dt>Payments received</dt><dd>{dollars(paidCents)}</dd></div><div><dt>Receivable</dt><dd>{dollars(receivableCents)}</dd></div><div><dt>Overdue</dt><dd>{dollars(overdueCents)}</dd></div></dl>
    {error && <p className="grain-settlement-error" role="alert">{error}</p>}
    <div className="grain-settlement-grid">
      <section><h3>Record a settlement</h3>{!writable && <p className="grain-settlement-note">Settlement entry is unavailable until this farm’s settlement capability and write access are enabled.</p>}<form onSubmit={recordSettlement}>
        <label>Delivered sale or contract delivery<select value={sourceId} onChange={(event) => setSourceId(event.target.value)} disabled={!writable}><option value="">Choose delivered grain</option>{availableSources.map((source) => <option key={source.id} value={source.id}>{source.label} · {Math.max(0, source.bushels - settledWet(source)).toLocaleString()} bu remaining</option>)}</select></label>
        <div className="grain-settlement-fields"><label>Wet bushels<input type="number" min="0.01" step="0.01" value={wet} onChange={(event) => setWet(event.target.value)} disabled={!writable} required /></label><label>Dry bushels<input type="number" min="0.01" step="0.01" value={dry} onChange={(event) => setDry(event.target.value)} disabled={!writable} required /></label><label>Paid bushels<input type="number" min="0" step="0.01" value={paidBushels} onChange={(event) => setPaidBushels(event.target.value)} disabled={!writable} required /></label><label>Price per dry bu ($)<input type="number" min="0" step="0.0001" value={price} onChange={(event) => setPrice(event.target.value)} disabled={!writable} required /></label><label>Checkoff ($)<input type="number" min="0" step="0.01" value={checkoff} onChange={(event) => setCheckoff(event.target.value)} disabled={!writable} /></label><label>Other discounts ($)<input type="number" min="0" step="0.01" value={discounts} onChange={(event) => setDiscounts(event.target.value)} disabled={!writable} /></label><label>Settlement date<input type="date" value={settledOn} onChange={(event) => setSettledOn(event.target.value)} disabled={!writable} required /></label><label>Payment due date<input type="date" value={dueOn} onChange={(event) => setDueOn(event.target.value)} disabled={!writable} /></label></div>
        <label>Note<input value={settlementNote} onChange={(event) => setSettlementNote(event.target.value)} maxLength={2000} disabled={!writable} /></label><button type="submit" disabled={!writable || busy || !selectedSource}>{busy ? 'Saving…' : 'Save settlement'}</button>
      </form></section>
      <section><h3>Record a buyer payment</h3><form onSubmit={recordPayment}>
        <label>Open settlement<select value={paymentId} onChange={(event) => setPaymentId(event.target.value)} disabled={!writable}><option value="">Choose a balance</option>{openSettlements.map((row) => <option key={row.id} value={row.id}>{sources.find((source) => source.loadId === row.grain_load_id || source.deliveryId === row.grain_contract_delivery_id)?.label ?? 'Settlement'} · {dollars(row.net_cents - paidBySettlement(row.id))} remaining</option>)}</select></label>
        <div className="grain-settlement-fields"><label>Payment amount ($)<input type="number" min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} disabled={!writable} required /></label><label>Payment date<input type="date" value={paidOn} onChange={(event) => setPaidOn(event.target.value)} disabled={!writable} required /></label><label>Type<select value={paymentKind} onChange={(event) => setPaymentKind(event.target.value as 'advance' | 'payment')} disabled={!writable}><option value="payment">Payment</option><option value="advance">Advance</option></select></label></div><label>Note<input value={paymentNote} onChange={(event) => setPaymentNote(event.target.value)} maxLength={2000} disabled={!writable} /></label><button type="submit" disabled={!writable || busy || !selectedSettlement}>{busy ? 'Saving…' : 'Save payment'}</button>
      </form></section>
    </div>
    <div className="grain-settlement-grid grain-settlement-lists"><section><h3>Weekly tasks and reminders</h3>{tasks.length === 0 ? <p>No upcoming grain tasks, pending settlements, or ticket reminders.</p> : <ul>{tasks.map((task, index) => <li key={`${task.kind}:${task.date}:${index}`}><time dateTime={task.date}>{task.date}</time><span>{task.label}</span><small>{task.kind}</small></li>)}</ul>}</section><section><h3>Delivery schedule</h3>{workspace.grain_contracts.filter((contract) => contract.farm_id === estimate.farm_id && contract.crop_year === estimate.crop_year && contract.commodity_id === estimate.commodity_id).length === 0 ? <p>No contracts in this position.</p> : <ul>{workspace.grain_contracts.filter((contract) => contract.farm_id === estimate.farm_id && contract.crop_year === estimate.crop_year && contract.commodity_id === estimate.commodity_id).map((contract) => { const deliveredBu = workspace.grain_contract_deliveries.filter((row) => row.grain_contract_id === contract.id).reduce((sum, row) => sum + row.bushels, 0); return <li key={contract.id}><time>{contract.delivery_start || 'Date open'}{contract.delivery_end ? ` – ${contract.delivery_end}` : ''}</time><span>{contract.buyer}: {deliveredBu.toLocaleString()} / {contract.bushels.toLocaleString()} bu delivered</span><small>{Math.max(0, contract.bushels - deliveredBu).toLocaleString()} bu remaining</small></li> })}</ul>}</section></div>
  </section>
}
