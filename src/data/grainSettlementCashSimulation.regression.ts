import { fieldsSeedForRegression } from './MockFieldsRepository'
import type { FieldsRepository } from './fields'
import type { GrainContract, GrainContractDelivery, GrainSettlement, GrainSettlementPayment, PositionScope } from './grain'
import { MockGrainRepository, writeGrainEnvelope } from './MockGrainRepository'
import { settlementSummary } from './settlementSummary'
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }
async function rejects(action: () => Promise<unknown>, message: string) { try { await action() } catch { return } throw new Error(message) }

const storage = new Map<string, string>()
const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, String(value)) }, removeItem: (key: string) => storage.delete(key), clear: () => storage.clear(), key: () => null, length: 0 } })
try {
  const fields = fieldsSeedForRegression()
  const repo = new MockGrainRepository({ getData: async () => fields } as unknown as FieldsRepository)
  const initial = await repo.getData()
  const scope: PositionScope = { farm_id: fields.farm.id, crop_year: 2026, commodity_id: 'corn_yellow', operating_entity_id: null, enterprise_label: null }
  const contract: GrainContract = { ...scope, id: '00000000-0000-4000-8000-000000000901', contract_type: 'forward_cash', buyer: 'Synthetic Elevator', bushels: 2000, futures_price: null, basis: null, cash_price: 4.75, delivery_start: '2026-10-01', delivery_end: '2026-11-30', contract_number: 'SE-901', premium_cents_per_bu: 0, sale_date: null, futures_month: null, pricing_deadline: null, delivery_location: 'North', fee_cents: 0, marketing_type: null, minimum_price: null, deferred_payment_date: null, landlord_name: null, landlord_share_pct: null, notes: null, created_at: '2026-10-01T12:00:00.000Z', updated_at: '2026-10-01T12:00:00.000Z' }
  const delivery: GrainContractDelivery = { id: '00000000-0000-4000-8000-000000000902', farm_id: fields.farm.id, grain_contract_id: contract.id, bushels: 1000, delivered_on: '2026-10-05', note: 'synthetic 1,000 bu delivery', created_at: '2026-10-05T12:00:00.000Z', grain_load_id: null }
  localStorage.setItem('farm-rx-local-data', writeGrainEnvelope(localStorage.getItem('farm-rx-local-data'), { ...initial, grain_contracts: [contract], grain_contract_deliveries: [delivery], grain_settlements: [], grain_settlement_payments: [] }))
  const settlement = (id: string, wet: number, dry: number, paid: number, price: number, checkoff: number, discounts: number): GrainSettlement => ({ id, farm_id: fields.farm.id, grain_load_id: null, grain_contract_delivery_id: delivery.id, settled_on: id.endsWith('903') ? '2026-10-06' : '2026-10-20', wet_bushels: wet, dry_bushels: dry, paid_bushels: paid, shrink_bushels: wet - dry, price_dollars_per_bu: price, gross_cents: 0, checkoff_cents: checkoff, discounts_cents: discounts, net_cents: 0, payment_due_on: '2026-11-15', note: 'synthetic scale statement', created_at: '2026-10-20T12:00:00.000Z' })
  const first = settlement('00000000-0000-4000-8000-000000000903', 600, 575, 570, 4.7525, 570, 1233)
  for (const price of [NaN, Infinity, -1, 4.75251, 100_000_000, Number.MAX_SAFE_INTEGER]) {
    await rejects(() => repo.saveSettlement({ ...first, price_dollars_per_bu: price }), 'An invalid price was persisted.')
  }
  assert((await repo.getData()).grain_settlements?.length === 0, 'Rejected prices must leave the full delivery unsettled.')
  const firstSaved = await repo.saveSettlement(first)
  const retry = await repo.saveSettlement(first)
  assert(retry.id === firstSaved.id && (await repo.getData()).grain_settlements?.length === 1, 'An identical settlement retry must return one stored row.')
  const second = settlement('00000000-0000-4000-8000-000000000904', 400, 390, 385, 4.8, 385, 1000)
  await repo.saveSettlement(second)
  await rejects(() => repo.saveSettlement(settlement('00000000-0000-4000-8000-000000000905', 0.01, 0.01, 0.01, 4.8, 0, 0)), 'Wet settlements over the 1,000 bu delivery were accepted.')
  const payment = (id: string, settlementId: string, amount: number, kind: 'advance' | 'payment'): GrainSettlementPayment => ({ id, farm_id: fields.farm.id, grain_settlement_id: settlementId, paid_on: '2026-10-25', amount_cents: amount, payment_kind: kind, note: null, created_at: '2026-10-25T12:00:00.000Z' })
  const payments = [
    payment('00000000-0000-4000-8000-000000000906', first.id, 100_000, 'advance'),
    payment('00000000-0000-4000-8000-000000000907', first.id, 50_000, 'payment'),
    payment('00000000-0000-4000-8000-000000000908', second.id, 100_000, 'advance'),
  ]
  const savedAdvance = await repo.saveSettlementPayment(payments[0]!)
  const advanceRetry = await repo.saveSettlementPayment(payments[0]!)
  assert(advanceRetry.id === savedAdvance.id && (await repo.getData()).grain_settlement_payments?.length === 1, 'An identical advance retry must return one stored row.')
  await repo.saveSettlementPayment(payments[1]!); await repo.saveSettlementPayment(payments[2]!)
  const open = settlementSummary(await repo.getData(), scope, '2026-10-30')
  assert(open.deliveredBushels === 1000 && open.contracts[0]?.deliveredBushels === 1000 && open.contracts[0]?.remainingBushels === 1000, 'The partial contract delivery must count once and leave the undelivered half open.')
  assert(open.wetBushels === 1000 && open.dryBushels === 965 && open.paidBushels === 955, 'Wet, dry and paid quantities must remain distinct across partial statements.')
  assert(open.grossCents === 455_693 && open.checkoffCents === 955 && open.discountsCents === 2_233 && open.netCents === 452_505, 'Gross and itemized deductions must reconcile across both statements.')
  assert(open.paidCents === 250_000 && open.receivableCents === 202_505, 'Partial advances and payment must leave the exact amount owed.')
  await rejects(() => repo.saveSettlementPayment(payment('00000000-0000-4000-8000-000000000909', second.id, 83_416, 'payment')), 'A payment one cent above the remaining balance was accepted.')
  await repo.saveSettlementPayment(payment('00000000-0000-4000-8000-00000000090a', first.id, 119_090, 'payment'))
  await repo.saveSettlementPayment(payment('00000000-0000-4000-8000-00000000090b', second.id, 83_415, 'payment'))
  const closed = settlementSummary(await repo.getData(), scope, '2026-11-16')
  assert(closed.deliveredBushels === 1000 && closed.grossCents === 455_693 && closed.netCents === 452_505, 'Final payments must not duplicate delivery or settlement money.')
  assert(closed.paidCents === 452_505 && closed.receivableCents === 0 && closed.overdueCents === 0, 'The final payment must close the receivable exactly.')
  console.log('Synthetic cash settlement and delivery simulation passed.')
} finally {
  if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage); else delete (globalThis as { localStorage?: unknown }).localStorage
}
