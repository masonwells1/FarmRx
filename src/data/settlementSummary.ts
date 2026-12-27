import { sameScope, type GrainLoad, type GrainWorkspace, type PositionScope } from './grain'

export interface SettlementSummaryTask { kind: 'delivery' | 'settlement' | 'payment' | 'offer'; date: string | null; label: string; bushels: number | null; cents: number | null }
export interface GrainSettlementSummary {
  deliveredBushels: number; wetBushels: number; dryBushels: number; paidBushels: number
  grossCents: number; checkoffCents: number; discountsCents: number; netCents: number; paidCents: number; receivableCents: number; overdueCents: number; deliveredUnpricedBushels: number
  salesByDate: Array<{ date: string; kind: 'sale' | 'contract' | 'delayed_pricing'; bushels: number }>
  contracts: Array<{ contractId: string; buyer: string; cropYear: number; commodityId: string; contractedBushels: number; deliveredBushels: number; remainingBushels: number; wetBushels: number; dryBushels: number; paidBushels: number; receivableCents: number; overdueCents: number; deliveryEnd: string | null }>
  tasks: SettlementSummaryTask[]
}

const roundBushels = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100
const withinNextWeek = (date: string, today: string) => date >= today && date <= new Date(Date.parse(today + 'T00:00:00Z') + 7 * 86_400_000).toISOString().slice(0, 10)
const scopedLoad = (load: GrainLoad, workspace: GrainWorkspace, scope: PositionScope) => {
  if (load.farm_id !== scope.farm_id || load.commodity_id !== scope.commodity_id || load.crop_year !== scope.crop_year || load.voided_at !== null) return false
  if (scope.operating_entity_id === null && scope.enterprise_label === null) return true
  const assignment = load.origin_crop_assignment_id ? workspace.fields.crop_assignments.find((row) => row.id === load.origin_crop_assignment_id) : undefined
  return assignment ? scope.operating_entity_id === null && scope.enterprise_label === null && assignment.farm_id === scope.farm_id && assignment.crop_year === scope.crop_year && assignment.commodity_id === scope.commodity_id : false
}

export function settlementSummary(workspace: GrainWorkspace, scope: PositionScope, asOf: string): GrainSettlementSummary {
  const loads = (workspace.grain_loads ?? []).filter((load) => scopedLoad(load, workspace, scope))
  const directSales = loads.filter((load) => load.destination_kind === 'buyer' && (load.sale_kind === 'sale' || load.sale_kind === 'delayed_pricing'))
  const contracts = workspace.grain_contracts.filter((contract) => sameScope(contract, scope))
  const contractIds = new Set(contracts.map((contract) => contract.id))
  const deliveries = workspace.grain_contract_deliveries.filter((delivery) => contractIds.has(delivery.grain_contract_id))
  const settlements = (workspace.grain_settlements ?? []).filter((row) => row.farm_id === scope.farm_id && (row.grain_load_id
    ? directSales.some((load) => load.id === row.grain_load_id)
    : deliveries.some((delivery) => delivery.id === row.grain_contract_delivery_id)))
  const payments = (workspace.grain_settlement_payments ?? []).filter((row) => row.farm_id === scope.farm_id)
  const paymentBySettlement = new Map<string, number>()
  for (const row of settlements) paymentBySettlement.set(row.id, payments.filter((payment) => payment.grain_settlement_id === row.id).reduce((sum, payment) => sum + payment.amount_cents, 0))
  const sourceRecords = [
    ...directSales.map((load) => ({ load, delivery: null as (typeof deliveries)[number] | null, date: load.load_date, kind: load.sale_kind as 'sale' | 'delayed_pricing', bushels: load.net_bushels })),
    ...deliveries.map((delivery) => ({ load: null as GrainLoad | null, delivery, date: delivery.delivered_on, kind: 'contract' as const, bushels: delivery.bushels })),
  ]
  const forSource = (loadId: string | null, deliveryId: string | null) => settlements.filter((row) => row.grain_load_id === loadId && loadId !== null || row.grain_contract_delivery_id === deliveryId && deliveryId !== null)
  const deliveredBushels = sourceRecords.reduce((sum, row) => sum + row.bushels, 0)
  const wetBushels = settlements.reduce((sum, row) => sum + row.wet_bushels, 0)
  const dryBushels = settlements.reduce((sum, row) => sum + row.dry_bushels, 0)
  const paidBushels = settlements.reduce((sum, row) => sum + row.paid_bushels, 0)
  const grossCents = settlements.reduce((sum, row) => sum + row.gross_cents, 0)
  const checkoffCents = settlements.reduce((sum, row) => sum + row.checkoff_cents, 0)
  const discountsCents = settlements.reduce((sum, row) => sum + row.discounts_cents, 0)
  const netCents = settlements.reduce((sum, row) => sum + row.net_cents, 0)
  const paidCents = settlements.reduce((sum, row) => sum + (paymentBySettlement.get(row.id) ?? 0), 0)
  const receivableCents = Math.max(0, netCents - paidCents)
  const overdueCents = settlements.reduce((sum, row) => row.payment_due_on && row.payment_due_on < asOf ? sum + Math.max(0, row.net_cents - (paymentBySettlement.get(row.id) ?? 0)) : sum, 0)
  const deliveredUnpricedBushels = sourceRecords.reduce((sum, source) => {
    const settledWet = forSource(source.load?.id ?? null, source.delivery?.id ?? null).reduce((total, row) => total + row.wet_bushels, 0)
    const contract = source.delivery ? contracts.find((row) => row.id === source.delivery!.grain_contract_id) : undefined
    const unpriced = source.kind === 'delayed_pricing' || (contract !== undefined && contract.cash_price === null)
    return sum + (unpriced ? Math.max(0, source.bushels - settledWet) : 0)
  }, 0)

  const tasks: SettlementSummaryTask[] = []
  for (const contract of contracts) {
    const contractDeliveries = deliveries.filter((row) => row.grain_contract_id === contract.id)
    const delivered = contractDeliveries.reduce((sum, row) => sum + row.bushels, 0)
    const remaining = Math.max(0, contract.bushels - delivered)
    if (remaining > 0 && contract.delivery_end) tasks.push({ kind: 'delivery', date: contract.delivery_end, label: 'Deliver ' + roundBushels(remaining) + ' bu to ' + contract.buyer, bushels: remaining, cents: null })
  }
  for (const source of sourceRecords) {
    const settledWet = forSource(source.load?.id ?? null, source.delivery?.id ?? null).reduce((sum, row) => sum + row.wet_bushels, 0)
    if (source.bushels > settledWet) tasks.push({ kind: 'settlement', date: source.date, label: 'Finish settlement for ' + roundBushels(source.bushels - settledWet) + ' delivered bu', bushels: source.bushels - settledWet, cents: null })
  }
  for (const row of settlements) {
    const balance = Math.max(0, row.net_cents - (paymentBySettlement.get(row.id) ?? 0))
    if (balance > 0 && row.payment_due_on && withinNextWeek(row.payment_due_on, asOf)) tasks.push({ kind: 'payment', date: row.payment_due_on, label: 'Payment due for $' + (balance / 100).toFixed(2), bushels: null, cents: balance })
  }
  for (const offer of workspace.firm_offers) if (offer.farm_id === scope.farm_id && offer.commodity_id === scope.commodity_id && offer.crop_year === scope.crop_year && offer.status === 'open' && offer.expires_on && withinNextWeek(offer.expires_on, asOf)) tasks.push({ kind: 'offer', date: offer.expires_on, label: 'Firm offer expires at ' + offer.buyer, bushels: offer.bushels, cents: null })

  const contractSummary = contracts.map((contract) => {
    const contractDeliveries = deliveries.filter((row) => row.grain_contract_id === contract.id)
    const contractDeliveryIds = new Set(contractDeliveries.map((row) => row.id))
    const linked = settlements.filter((row) => row.grain_contract_delivery_id !== null && contractDeliveryIds.has(row.grain_contract_delivery_id))
    const contractPaid = linked.reduce((sum, row) => sum + (paymentBySettlement.get(row.id) ?? 0), 0)
    const contractNet = linked.reduce((sum, row) => sum + row.net_cents, 0)
    return { contractId: contract.id, buyer: contract.buyer, cropYear: contract.crop_year, commodityId: contract.commodity_id, contractedBushels: contract.bushels,
      deliveredBushels: contractDeliveries.reduce((sum, row) => sum + row.bushels, 0),
      remainingBushels: Math.max(0, contract.bushels - contractDeliveries.reduce((sum, row) => sum + row.bushels, 0)),
      wetBushels: linked.reduce((sum, row) => sum + row.wet_bushels, 0), dryBushels: linked.reduce((sum, row) => sum + row.dry_bushels, 0), paidBushels: linked.reduce((sum, row) => sum + row.paid_bushels, 0),
      receivableCents: Math.max(0, contractNet - contractPaid), overdueCents: linked.reduce((sum, row) => row.payment_due_on && row.payment_due_on < asOf ? sum + Math.max(0, row.net_cents - (paymentBySettlement.get(row.id) ?? 0)) : sum, 0), deliveryEnd: contract.delivery_end }
  })
  return { deliveredBushels: roundBushels(deliveredBushels), wetBushels: roundBushels(wetBushels), dryBushels: roundBushels(dryBushels), paidBushels: roundBushels(paidBushels), grossCents, checkoffCents, discountsCents, netCents, paidCents, receivableCents, overdueCents, deliveredUnpricedBushels: roundBushels(deliveredUnpricedBushels),
    salesByDate: sourceRecords.map((row) => ({ date: row.date, kind: row.kind, bushels: roundBushels(row.bushels) })).sort((a, b) => a.date.localeCompare(b.date)), contracts: contractSummary, tasks: tasks.sort((a, b) => (a.date ?? '9999-12-31').localeCompare(b.date ?? '9999-12-31')) }
}
