import { useRef, useState, type FormEvent } from 'react'
import { sameScope, type GrainSettlement, type GrainSettlementPayment, type GrainServices, type GrainWorkspace, type PositionScope, type ProductionEstimate } from './data/grain'
import { farmCalendarDate } from './data/farmDates'
import { scopeLabel } from './data/grainScopeLabel'
import { buyerSales, settlementGross, settlementSummary, type SettlementSummaryTask } from './data/settlementSummary'

type Source = { id: string; label: string; date: string; bushels: number; loadId: string | null; deliveryId: string | null }
type PanelTask = Omit<SettlementSummaryTask, 'kind'> & { kind: string }
const dollars = (cents: number) => (cents / 100).toLocaleString(undefined, { style: 'currency', currency: 'USD' })
const numberValue = (value: string) => value.trim() === '' ? NaN : Number(value)
function centsFromInput(value: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim())
  if (!match) return null
  const cents = BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0') || '0')
  return cents <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(cents) : null
}
function stableRequest<T>(ref: { current: { signature: string; value: T } | null }, signature: string, create: () => T): T {
  if (ref.current?.signature === signature) return ref.current.value
  const value = create()
  ref.current = { signature, value }
  return value
}

export interface GrainSettlementsProps { workspace: GrainWorkspace; services: GrainServices; onSaved: () => Promise<void>; estimate: ProductionEstimate; canWrite: boolean }

export function GrainSettlements({ workspace, services, onSaved, estimate, canWrite }: GrainSettlementsProps) {
  const scope: PositionScope = estimate
  const today = farmCalendarDate(new Date(), workspace.fields.farm.time_zone)
  const summary = settlementSummary(workspace, scope, today)
  const scopedContracts = workspace.grain_contracts.filter((contract) => sameScope(contract, scope))
  const contractIds = new Set(scopedContracts.map((contract) => contract.id))
  const contractDeliveries = workspace.grain_contract_deliveries.filter((delivery) => contractIds.has(delivery.grain_contract_id))
  const directSales = buyerSales(workspace, scope)
  const sources: Source[] = [
    ...directSales.map((load) => ({ id: `load:${load.id}`, label: `${load.destination_buyer || 'Buyer sale'} · ${load.sale_kind === 'delayed_pricing' ? 'Delayed pricing' : 'Sale'} · ${load.load_date} · ${load.ticket_number?.trim() ? `Ticket ${load.ticket_number.trim()} · Load ${load.id.slice(-6)}` : `Load ${load.id.slice(-6)}`}`, date: load.load_date, bushels: load.net_bushels, loadId: load.id, deliveryId: null })),
    ...contractDeliveries.map((delivery) => {
      const contract = scopedContracts.find((row) => row.id === delivery.grain_contract_id)!
      const ticket = delivery.grain_load_id ? workspace.grain_loads.find(load => load.id === delivery.grain_load_id)?.ticket_number?.trim() : null
      const reference = ticket ? `Ticket ${ticket}` : `Delivery #${delivery.id.slice(-6)}`
      return { id: `delivery:${delivery.id}`, label: `${contract.contract_number?.trim() ? `${contract.contract_number.trim()} · ` : ''}${contract.buyer} · contract delivery · ${delivery.delivered_on} · ${reference}`, date: delivery.delivered_on, bushels: delivery.bushels, loadId: null, deliveryId: delivery.id }
    }),
  ]
  const bySource = new Map(sources.map(source => [source.id, source]))
  const sourceFor = (row: GrainSettlement) => bySource.get(row.grain_load_id ? `load:${row.grain_load_id}` : `delivery:${row.grain_contract_delivery_id}`)
  const settlements = (workspace.grain_settlements ?? []).filter((row) => row.farm_id === estimate.farm_id && sourceFor(row))
  const settlementIds = new Set(settlements.map((row) => row.id))
  const payments = (workspace.grain_settlement_payments ?? []).filter((row) => row.farm_id === estimate.farm_id && settlementIds.has(row.grain_settlement_id))
  const settlementsForSource = (source: Source) => settlements.filter((row) => sourceFor(row) === source)
  const settledWet = (source: Source) => settlementsForSource(source).reduce((sum, row) => sum + row.wet_bushels, 0)
  const paymentsFor = (settlementId: string) => payments.filter((payment) => payment.grain_settlement_id === settlementId)
  const paidFor = (settlementId: string) => paymentsFor(settlementId).reduce((sum, payment) => sum + payment.amount_cents, 0)
  const availableSources = sources.filter((source) => source.bushels - settledWet(source) > 0.004)
  const openSettlements = settlements.filter((row) => row.net_cents > paidFor(row.id))
  const summaryTasks: PanelTask[] = summary.tasks
  const scopedContractLoadIds = new Set(contractDeliveries.flatMap((delivery) => delivery.grain_load_id ? [delivery.grain_load_id] : []))
  const tasks = [
    ...summaryTasks,
    ...contractDeliveries.flatMap((delivery) => { const load = delivery.grain_load_id ? workspace.grain_loads.find((row) => row.id === delivery.grain_load_id) : undefined; return load && Math.abs(load.net_bushels - delivery.bushels) > 0.01 ? [{ date: delivery.delivered_on, label: `Check ticket mismatch: ${load.net_bushels.toLocaleString()} load bu vs ${delivery.bushels.toLocaleString()} contract bu`, kind: 'delivery_mismatch', bushels: delivery.bushels, cents: null }] : [] }),
    ...workspace.grain_loads.filter((load) => !load.voided_at && load.farm_id === estimate.farm_id && load.crop_year === estimate.crop_year && load.commodity_id === estimate.commodity_id && !load.ticket_number?.trim() && (directSales.includes(load) || scopedContractLoadIds.has(load.id))).map((load) => ({ date: load.load_date, label: `${load.destination_buyer || 'Buyer'} load has no scale ticket number`, kind: 'ticket_reminder', bushels: load.net_bushels, cents: null })),
  ].sort((a, b) => (a.date ?? '9999-12-31').localeCompare(b.date ?? '9999-12-31'))
  const settlementById = new Map(settlements.map((row) => [row.id, row]))
  const settlementsAvailable = workspace.capabilities?.grain_settlements === true
  const writable = canWrite && settlementsAvailable && !!services.grainRepository.saveSettlement && !!services.grainRepository.saveSettlementPayment

  const [sourceId, setSourceId] = useState('')
  const [wet, setWet] = useState('')
  const [dry, setDry] = useState('')
  const [paidBushels, setPaidBushels] = useState('')
  const [price, setPrice] = useState('')
  const [checkoff, setCheckoff] = useState('0')
  const [discounts, setDiscounts] = useState('0')
  const [settledOn, setSettledOn] = useState(today)
  const [dueOn, setDueOn] = useState('')
  const [settlementNote, setSettlementNote] = useState('')
  const [paymentId, setPaymentId] = useState('')
  const [amount, setAmount] = useState('')
  const [paidOn, setPaidOn] = useState(today)
  const [paymentKind, setPaymentKind] = useState<'advance' | 'payment'>('payment')
  const [paymentNote, setPaymentNote] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submitLock = useRef(false)
  const settlementRequest = useRef<{ signature: string; value: GrainSettlement } | null>(null)
  const paymentRequest = useRef<{ signature: string; value: GrainSettlementPayment } | null>(null)
  const selectedSource = availableSources.find((source) => source.id === sourceId)
  const selectedSettlement = openSettlements.find(row => row.id === paymentId)
  const remainingCents = selectedSettlement ? selectedSettlement.net_cents - paidFor(selectedSettlement.id) : 0
  const [paymentError, setPaymentError] = useState('')
  const chooseSource = (id: string) => {
    setSourceId(id)
    setWet(''); setDry(''); setPaidBushels(''); setPrice('')
    setCheckoff('0'); setDiscounts('0'); setDueOn(''); setSettlementNote('')
    setSettledOn(today); setError('')
  }
  const choosePayment = (id: string) => {
    setPaymentId(id)
    setAmount(''); setPaymentNote(''); setPaymentKind('payment'); setPaidOn(today)
    setPaymentError('')
  }

  const recordSettlement = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError('')
    if (!writable || !selectedSource || submitLock.current) return
    const wetN = numberValue(wet), dryN = numberValue(dry), paidN = numberValue(paidBushels), priceN = numberValue(price)
    const checkCents = centsFromInput(checkoff), discountCents = centsFromInput(discounts)
    if (![wetN, dryN, paidN, priceN].every(Number.isFinite) || wetN <= 0 || dryN <= 0 || dryN > wetN || paidN < 0 || paidN > dryN || priceN < 0 || checkCents === null || discountCents === null || wetN > selectedSource.bushels - settledWet(selectedSource) + 0.005) {
      setError('Check the settlement amounts. Wet bushels must fit the remaining delivered amount, dry bushels cannot exceed wet bushels, and paid bushels cannot exceed dry bushels. Dollar deductions must use cents.'); return
    }
    let gross: number
    try { gross = settlementGross(paidN, priceN) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Check paid bushels and price.'); return }
    if (Math.round(wetN * 100) / 100 !== wetN || Math.round(dryN * 100) / 100 !== dryN || checkCents + discountCents > gross) {
      setError('Use up to two decimal places for bushels. Checkoff and discounts cannot exceed the gross amount.'); return
    }
    const input = { sourceId, settledOn, dueOn, wetN, dryN, paidN, priceN, checkCents, discountCents, note: settlementNote.trim() || null }
    const signature = JSON.stringify(input)
    const payload = stableRequest(settlementRequest, signature, () => ({ id: services.createGrainId(), farm_id: estimate.farm_id, grain_load_id: selectedSource.loadId, grain_contract_delivery_id: selectedSource.deliveryId, settled_on: settledOn, wet_bushels: wetN, dry_bushels: dryN, paid_bushels: paidN, shrink_bushels: Math.round((wetN - dryN) * 100) / 100, price_dollars_per_bu: priceN, gross_cents: gross, checkoff_cents: checkCents, discounts_cents: discountCents, net_cents: gross - checkCents - discountCents, payment_due_on: dueOn || null, note: input.note, created_at: new Date().toISOString() }))
    submitLock.current = true; setBusy(true)
    try { await services.grainRepository.saveSettlement!(payload); await onSaved(); settlementRequest.current = null; chooseSource('') }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Settlement did not save. Retry the same entry to safely finish it.') }
    finally { submitLock.current = false; setBusy(false) }
  }

  const recordPayment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setPaymentError('')
    if (!writable || !selectedSettlement || submitLock.current) return
    const amountCents = centsFromInput(amount)
    if (amountCents === null || amountCents <= 0 || amountCents > remainingCents) {
      setPaymentError(`Enter a payment above $0 and no more than ${dollars(remainingCents)}.`)
      return
    }
    const input = { paymentId, paidOn, amountCents, paymentKind, note: paymentNote.trim() || null }
    const payload = stableRequest(paymentRequest, JSON.stringify(input), () => ({ id: services.createGrainId(), farm_id: estimate.farm_id, grain_settlement_id: selectedSettlement.id, paid_on: paidOn, amount_cents: amountCents, payment_kind: paymentKind, note: input.note, created_at: new Date().toISOString() }))
    submitLock.current = true; setBusy(true)
    try { await services.grainRepository.saveSettlementPayment!(payload); await onSaved(); paymentRequest.current = null; choosePayment('') }
    catch (cause) { setPaymentError(cause instanceof Error ? cause.message : 'Payment did not save. Retry the same entry to safely finish it.') }
    finally { submitLock.current = false; setBusy(false) }
  }

  return <section className="grain-settlements" aria-labelledby="grain-settlements-title">
    <header><h2 id="grain-settlements-title" tabIndex={-1}>Settlements and delivery schedule</h2><p>{scopeLabel(workspace, scope)}</p></header>
    <dl className="grain-settlement-summary"><div><dt>Delivered</dt><dd>{summary.deliveredBushels.toLocaleString()} bu</dd></div><div><dt>Net settled</dt><dd>{settlementsAvailable ? dollars(summary.netCents) : '—'}</dd></div><div><dt>Payments received</dt><dd>{settlementsAvailable ? dollars(summary.paidCents) : '—'}</dd></div><div><dt>Still owed</dt><dd>{settlementsAvailable ? dollars(summary.receivableCents) : '—'}</dd></div><div><dt>Overdue</dt><dd>{settlementsAvailable ? dollars(summary.overdueCents) : '—'}</dd></div></dl>
    {settlements.length > 0 && <details className="grain-history">
      <summary>Settlement history ({settlements.length})</summary>
      {settlements.map(row => {
        const source = sourceFor(row)
        return <article key={row.id}><h4>{row.settled_on} · {source?.label} · Settlement #${row.id.slice(-6)}</h4>
          <p>{row.wet_bushels} wet bu · {row.shrink_bushels} bu shrink · {row.dry_bushels} dry bu · {row.paid_bushels} paid bu at {row.price_dollars_per_bu}/bu</p>
          <p>Gross {dollars(row.gross_cents)} · Checkoff {dollars(row.checkoff_cents)} · Discounts {dollars(row.discounts_cents)} · Net {dollars(row.net_cents)}</p>
          <p>{dollars(row.net_cents - paidFor(row.id))} remaining {row.payment_due_on && <> · Due {row.payment_due_on}</>}</p>
          {row.dry_bushels !== row.paid_bushels && <strong>Check the difference of {Math.round((row.dry_bushels - row.paid_bushels) * 100) / 100} bu between dry and paid quantities.</strong>}
          {row.note && <p>{row.note}</p>}</article>
      })}
    </details>}
    <div className="grain-settlement-grid">
      <section><details><summary>Record a settlement</summary>{!writable && <p className="grain-settlement-note">Settlement entry is unavailable until this farm’s settlement capability and write access are enabled.</p>}<form onSubmit={recordSettlement}>
        <label>Delivered sale or contract delivery<select value={sourceId} onChange={(event) => chooseSource(event.target.value)} disabled={!writable}><option value="">Choose delivered grain</option>{availableSources.map((source) => <option key={source.id} value={source.id}>{source.label} · {(source.bushels - settledWet(source)).toLocaleString()} bu remaining</option>)}</select></label>
        {selectedSource && <p className="grain-balance">{selectedSource.label} · <strong>{(selectedSource.bushels - settledWet(selectedSource)).toLocaleString()} bu remaining</strong></p>}
        <div className="grain-settlement-fields"><label>Wet bushels<input type="number" min="0.01" step="0.01" value={wet} onChange={(event) => setWet(event.target.value)} disabled={!writable} required /></label><label>Dry bushels<input type="number" min="0.01" step="0.01" value={dry} onChange={(event) => setDry(event.target.value)} disabled={!writable} required /></label><label>Paid bushels<input type="number" min="0" step="0.01" value={paidBushels} onChange={(event) => setPaidBushels(event.target.value)} disabled={!writable} required /></label><label>Price per paid bu ($)<input type="number" min="0" step="0.0001" value={price} onChange={(event) => setPrice(event.target.value)} disabled={!writable} required /></label><label>Checkoff ($)<input inputMode="decimal" value={checkoff} onChange={(event) => setCheckoff(event.target.value)} disabled={!writable} /></label><label>Other discounts ($)<input inputMode="decimal" value={discounts} onChange={(event) => setDiscounts(event.target.value)} disabled={!writable} /></label><label>Settlement date<input type="date" value={settledOn} onChange={(event) => setSettledOn(event.target.value)} disabled={!writable} required /></label><label>Payment due date<input type="date" value={dueOn} onChange={(event) => setDueOn(event.target.value)} disabled={!writable} /></label></div>
        <label>Note<input value={settlementNote} onChange={(event) => setSettlementNote(event.target.value)} maxLength={2000} disabled={!writable} /></label>
        {error && <p className="grain-settlement-error" role="alert">{error}</p>}
        <button type="submit" disabled={!writable || busy || !selectedSource}>{busy ? 'Saving…' : 'Save settlement'}</button>
      </form></details></section>
      <section><details><summary>Record a buyer payment</summary><form onSubmit={recordPayment}>
        <label>Open settlement<select value={paymentId} onChange={(event) => choosePayment(event.target.value)} disabled={!writable}><option value="">Choose a balance</option>{openSettlements.map((row) => <option key={row.id} value={row.id}>{sourceFor(row)?.label ?? 'Settlement'} · Balance #{row.id.slice(-6)} · {row.settled_on} · {dollars(row.net_cents - paidFor(row.id))} remaining</option>)}</select></label>
        {selectedSettlement && <p className="grain-balance">{sourceFor(selectedSettlement)?.label} · {selectedSettlement.settled_on} · <strong>{dollars(remainingCents)} remaining</strong></p>}
        <div className="grain-settlement-fields"><label>Payment amount ($)<input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} disabled={!writable} required /></label>{selectedSettlement && <button type="button" className="text-action" disabled={!writable || busy} onClick={() => setAmount((remainingCents / 100).toFixed(2))}>Use remaining balance</button>}<label>Payment date<input type="date" value={paidOn} onChange={(event) => setPaidOn(event.target.value)} disabled={!writable} required /></label><label>Type<select value={paymentKind} onChange={(event) => setPaymentKind(event.target.value as 'advance' | 'payment')} disabled={!writable}><option value="payment">Payment</option><option value="advance">Advance</option></select></label></div><label>Note<input value={paymentNote} onChange={(event) => setPaymentNote(event.target.value)} maxLength={2000} disabled={!writable} /></label>
        {paymentError && <p className="grain-settlement-error" role="alert">{paymentError}</p>}
        <button type="submit" disabled={!writable || busy || !selectedSettlement}>{busy ? 'Saving…' : 'Save payment'}</button>
      </form></details>
      <h4>Recorded payment history</h4>{payments.length === 0 ? <p>No payments recorded in this position.</p> : <div className="grain-settlement-history-wrap"><table className="grain-settlement-history"><thead><tr><th>Date</th><th>Buyer / settlement</th><th>Type</th><th>Amount</th><th>Note</th></tr></thead><tbody>{payments.slice().sort((a, b) => b.paid_on.localeCompare(a.paid_on)).map((payment) => { const settlement = settlementById.get(payment.grain_settlement_id); const source = settlement ? sourceFor(settlement) : undefined; return <tr key={payment.id}><td>{payment.paid_on}</td><td>{source?.label ?? 'Settlement'} · #{payment.grain_settlement_id.slice(-6)}</td><td>{payment.payment_kind === 'advance' ? 'Advance' : 'Payment'}</td><td>{dollars(payment.amount_cents)}</td><td>{payment.note || '—'}</td></tr> })}</tbody></table></div>}</section>
    </div>
    <div className="grain-settlement-grid grain-settlement-lists"><section><h3>Weekly tasks and reminders</h3>{tasks.length === 0 ? <p>No grain tasks or reminders.</p> : <ul>{tasks.map((task, index) => <li key={`${task.kind}:${task.date}:${index}`}><time dateTime={task.date ?? undefined}>{task.date ?? 'Date not set'}</time><span>{task.label}</span><small>{task.kind.replaceAll('_', ' ')}</small></li>)}</ul>}</section><section><h3>Delivery schedule</h3>{scopedContracts.length === 0 ? <p>No contracts in this position.</p> : <ul>{scopedContracts.slice().sort((a,b) => (a.delivery_end ?? '9999').localeCompare(b.delivery_end ?? '9999')).map((contract) => { const deliveredBu = summary.contracts.find((row) => row.contractId === contract.id)?.deliveredBushels ?? 0; return <li key={contract.id}><time>{contract.delivery_start || 'Date open'}{contract.delivery_end ? ` – ${contract.delivery_end}` : ''}</time><span>{contract.buyer}: {deliveredBu.toLocaleString()} / {contract.bushels.toLocaleString()} bu delivered</span><small>{Math.max(0, contract.bushels - deliveredBu).toLocaleString()} bu remaining</small></li> })}</ul>}</section></div>
  </section>
}
