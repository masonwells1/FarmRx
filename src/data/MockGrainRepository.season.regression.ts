import { MockGrainRepository, writeGrainEnvelope } from './MockGrainRepository'
import { fieldsSeedForRegression } from './MockFieldsRepository'
import { activeProductionForScope, type GrainContract, type GrainData, type GrainLoadDraft, type GrainSettlement, type GrainSettlementPayment, type PositionScope, type ProductionEstimate } from './grain'
import { deriveBinOnHand } from './binLedger'
import { marketingPlanRows } from './grainMarketingPlan'
import { settlementSummary } from './settlementSummary'
import { evaluateGrainAlerts } from './grainAlerts'
import type { FieldsRepository } from './fields'

function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }
const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`
const stamp = '2027-09-01T12:00:00.000Z'

async function run() {
  const storage = new Map<string, string>()
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, String(value)) }, removeItem: (key: string) => { storage.delete(key) }, clear: () => storage.clear(), key: () => null, length: 0 } })
  try {
    const fields = fieldsSeedForRegression()
    const template = fields.crop_assignments.find((row) => row.commodity_id === 'corn_yellow')!
    const crop = { ...template, id: id(9001), crop_year: 2027, planted_acres: 10, planting_sequence: 1, harvested_bushels: null }
    fields.crop_assignments = [...fields.crop_assignments.filter((row) => row.crop_year !== 2027 || row.commodity_id !== 'corn_yellow'), crop]
    const repository = new MockGrainRepository({ getData: async () => structuredClone(fields) } as unknown as FieldsRepository)
    const scope: PositionScope = { farm_id: fields.farm.id, crop_year: 2027, commodity_id: 'corn_yellow', operating_entity_id: null, enterprise_label: null }
    const seeded = await repository.getData()
    const { fields: _fields, ...seededGrain } = seeded
    const cleanSeason: GrainData = { ...seededGrain,
      production_estimates: seeded.production_estimates.filter((row) => row.crop_year !== 2027 || row.commodity_id !== 'corn_yellow'),
      grain_contracts: seeded.grain_contracts.filter((row) => row.crop_year !== 2027 || row.commodity_id !== 'corn_yellow'),
      marketing_plan_targets: seeded.marketing_plan_targets.filter((row) => row.crop_year !== 2027 || row.commodity_id !== 'corn_yellow'),
      cash_bids: [], insurance_units: seeded.insurance_units.filter((row) => row.crop_year !== 2027 || row.commodity_id !== 'corn_yellow'),
      grain_contract_deliveries: [], grain_loads: [], grain_settlements: [], grain_settlement_payments: [], bin_transactions: [],
    }
    localStorage.setItem('farm-rx-local-data', writeGrainEnvelope(null, cleanSeason))

    const estimate: ProductionEstimate = { ...scope, id: id(9002), planted_acres: 10, aph_yield: 190, expected_bushels: 1900, actual_bushels: null, drives_math: 'projected', notes: null, created_at: stamp, updated_at: stamp }
    await repository.saveProductionEstimate(estimate)
    let workspace = await repository.getData()
    let savedEstimate = workspace.production_estimates.find((row) => row.id === estimate.id)!
    assert(savedEstimate.planted_acres === 10 && savedEstimate.expected_bushels === 1900 && activeProductionForScope(workspace, scope) === 1900, 'Ten acres at 190 bu/ac must retain 1,900 projected bushels.')

    await repository.replaceMarketingPlanTargets(scope, [
      { ...scope, id: id(9003), target_month: '2027-10-01', target_pct_of_production: 60, target_price: 4.75, breakeven_relative_pct: null, deadline: null, notes: null, created_at: stamp, updated_at: stamp },
      { ...scope, id: id(9004), target_month: '2027-11-01', target_pct_of_production: 40, target_price: 5.125, breakeven_relative_pct: null, deadline: null, notes: null, created_at: stamp, updated_at: stamp },
    ])

    const binId = id(9007)
    await repository.upsertGrainBin({ id: binId, farm_id: fields.farm.id, name: '2027 Season Bin', capacity_bu: 2500, location_type: 'on_farm', location_name: 'North farm', notes: null, moisture_pct: null, moisture_checked_on: null, created_at: stamp, updated_at: stamp })
    const draft = (values: Partial<GrainLoadDraft>): GrainLoadDraft => ({ load_date: '2027-09-15', truck_equipment_id: '', truck_name: 'Season semi', origin_kind: 'field', origin_grain_bin_id: '', origin_crop_assignment_id: crop.id, origin_crop_year: '', origin_commodity_id: '', destination_kind: 'bin', destination_buyer: '', destination_grain_contract_id: '', destination_grain_bin_id: binId, sale_kind: 'storage', gross_lbs: '', tare_lbs: '', net_bushels: '', moisture_pct: '', ticket_number: '', notes: '', effect_bin_out: false, effect_bin_in: true, effect_contract_delivery: false, effect_harvest: true, ...values })
    const received = await repository.saveLoad(id(9008), draft({ net_bushels: '1000', ticket_number: 'FIELD-1000' }))
    await repository.saveLoad(id(9009), draft({ load_date: '2027-09-16', net_bushels: '800', ticket_number: 'FIELD-800' }))
    workspace = await repository.getData()
    assert(received.effect_bin_in && received.effect_harvest && deriveBinOnHand(undefined, workspace.bin_transactions.filter((row) => row.grain_bin_id === binId)).onHand === 1800, 'The two field tickets must add exactly 1,800 bushels to the 2027 bin lot.')

    await repository.reconcileHarvestActual(savedEstimate, 1800)
    workspace = await repository.getData()
    savedEstimate = workspace.production_estimates.find((row) => row.id === estimate.id)!
    assert(savedEstimate.expected_bushels === 1900 && savedEstimate.actual_bushels === 1800 && activeProductionForScope(workspace, scope) === 1800, 'Harvest actual must drive this season while preserving the 1,900-bu projection.')

    const targetBid = { id: id(9021), farm_id: fields.farm.id, commodity_id: scope.commodity_id, elevator: 'North Elevator',
      bid_date: '2027-10-01', basis: -0.20, cash_price: 4.75, delivery_start: '2027-10-01', delivery_end: '2027-10-31',
      notes: null, feed_source: null, feed_report_id: null, feed_geography: null, created_at: stamp, updated_at: stamp }
    await repository.saveCashBid(targetBid)
    const alerts = evaluateGrainAlerts(await repository.getData(), new Date('2027-10-01T15:00:00Z'))
    assert(alerts.some(alert => alert.targetId === id(9003) && alert.observationId === targetBid.id)
      && !alerts.some(alert => alert.targetId === id(9004)), 'The October bid meets the October target only.')

    const contract: GrainContract = { ...scope, id: id(9005), contract_type: 'forward_cash', buyer: 'North Elevator', bushels: 1000, futures_price: null, basis: null, cash_price: 4.75, delivery_start: '2027-10-01', delivery_end: '2027-11-30', contract_number: 'SEASON-2027-01', premium_cents_per_bu: 0, sale_date: '2027-10-01', futures_month: null, pricing_deadline: null, delivery_location: 'North scale', fee_cents: 0, marketing_type: null, minimum_price: null, deferred_payment_date: null, landlord_name: null, landlord_share_pct: null, notes: null, created_at: stamp, updated_at: stamp }
    await repository.saveContract(contract)
    const contractBeforeCorrection = (await repository.getData()).grain_contracts.find((row) => row.id === contract.id)!
    await repository.amendContract(contractBeforeCorrection, { id: id(9006), kind: 'correct', reason: 'Use the scale ticket sale date', crop_year: 2027, value: null, sale_date: '2027-10-02' })
    const amended = (await repository.getData()).grain_contracts.find((row) => row.id === contract.id)!
    assert(amended.sale_date === '2027-10-02' && amended.marketing_history?.length === 1, 'The contract amendment must retain its corrected October sale date and audit history.')

    const binDelivery = (bushels: string, date: string, ticket: string) => draft({ load_date: date, origin_kind: 'bin', origin_grain_bin_id: binId, origin_crop_assignment_id: '', origin_crop_year: '2027', origin_commodity_id: 'corn_yellow', destination_kind: 'contract', destination_buyer: '', destination_grain_contract_id: contract.id, destination_grain_bin_id: '', sale_kind: 'contract', net_bushels: bushels, ticket_number: ticket, effect_bin_out: true, effect_bin_in: false, effect_contract_delivery: true, effect_harvest: false })
    const firstDeliveryLoad = await repository.saveLoad(id(9010), binDelivery('600', '2027-10-02', 'CONTRACT-600'))
    await repository.saveLoad(id(9011), binDelivery('400', '2027-10-03', 'CONTRACT-400'))
    const replay = await repository.saveLoad(id(9010), binDelivery('600', '2027-10-02', 'CONTRACT-600'))
    assert(replay.id === firstDeliveryLoad.id, 'Retrying the same 600-bu ticket must return the saved ticket.')
    const sale = await repository.saveLoad(id(9012), draft({ load_date: '2027-11-05', origin_kind: 'bin', origin_grain_bin_id: binId, origin_crop_assignment_id: '', origin_crop_year: '2027', origin_commodity_id: 'corn_yellow', destination_kind: 'buyer', destination_buyer: 'North Elevator', destination_grain_contract_id: '', destination_grain_bin_id: '', sale_kind: 'sale', net_bushels: '800', ticket_number: 'SALE-800', effect_bin_out: true, effect_bin_in: false, effect_contract_delivery: false, effect_harvest: false }))
    workspace = await repository.getData()
    const deliveries = workspace.grain_contract_deliveries.filter((row) => row.grain_contract_id === contract.id)
    const inventory = deriveBinOnHand(undefined, workspace.bin_transactions.filter((row) => row.grain_bin_id === binId))
    assert(deliveries.length === 2 && deliveries.reduce((sum, row) => sum + row.bushels, 0) === 1000, 'The contract must have two unique partial deliveries totaling 1,000 bu.')
    assert(workspace.grain_loads.filter((row) => row.id === id(9010)).length === 1 && workspace.bin_transactions.filter((row) => row.grain_load_id === id(9010)).length === 1, 'The duplicate ticket must not duplicate its load or bin movement.')
    assert(inventory.onHand === 0 && inventory.movementDelta === 0, 'The 1,800-bu received lot must be fully removed by 600 + 400 contract deliveries and the 800-bu sale.')

    const settle = async (value: Omit<GrainSettlement, 'shrink_bushels' | 'gross_cents' | 'net_cents'>) => repository.saveSettlement({ ...value, shrink_bushels: 0, gross_cents: 0, net_cents: 0 })
    const common = { farm_id: fields.farm.id, settled_on: '2027-11-20', payment_due_on: '2027-12-01', note: null, created_at: stamp }
    const first = await settle({ ...common, id: id(9013), grain_load_id: null, grain_contract_delivery_id: deliveries.find((row) => row.bushels === 600)!.id, wet_bushels: 600, dry_bushels: 590, paid_bushels: 590, price_dollars_per_bu: 4.75, checkoff_cents: 0, discounts_cents: 250 })
    assert(first.gross_cents === 280250 && first.net_cents === 280000, 'The 600-wet / 590-paid settlement must net $2,800.00.')
    await repository.saveSettlement(first)
    const second = await settle({ ...common, id: id(9014), grain_load_id: null, grain_contract_delivery_id: deliveries.find((row) => row.bushels === 400)!.id, wet_bushels: 400, dry_bushels: 400, paid_bushels: 400, price_dollars_per_bu: 4.75, checkoff_cents: 0, discounts_cents: 1000 })
    assert(second.gross_cents === 190000 && second.net_cents === 189000, 'The 400-bu settlement must net $1,890.00.')
    const third = await settle({ ...common, id: id(9015), grain_load_id: sale.id, grain_contract_delivery_id: null, wet_bushels: 800, dry_bushels: 790, paid_bushels: 790, price_dollars_per_bu: 5.125, checkoff_cents: 0, discounts_cents: 875 })
    assert(third.gross_cents === 404875 && third.net_cents === 404000, 'The 800-wet / 790-paid direct sale must net $4,040.00.')

    const pay = async (payment: GrainSettlementPayment) => repository.saveSettlementPayment(payment)
    const payment = (value: number, settlement: GrainSettlement, amount_cents: number, kind: GrainSettlementPayment['payment_kind']): GrainSettlementPayment => ({ id: id(value), farm_id: fields.farm.id, grain_settlement_id: settlement.id, paid_on: '2027-11-25', amount_cents, payment_kind: kind, note: null, created_at: stamp })
    const payments = [payment(9016, first, 100000, 'advance'), payment(9017, first, 180000, 'payment'), payment(9018, second, 189000, 'payment'), payment(9019, third, 300000, 'advance'), payment(9020, third, 104000, 'payment')]
    for (const row of payments) await pay(row)
    await pay(payments[0])

    workspace = await repository.getData()
    const ledger = settlementSummary(workspace, scope, '2027-11-30')
    const harvest = await repository.listHarvestLoads()
    const fromLoads = harvest.loads.filter((row) => row.origin_crop_assignment_id === crop.id).reduce((sum, row) => sum + row.net_bushels, 0)
    const seasonContracts = workspace.grain_contracts.filter((row) => row.id === contract.id)
    const plan = marketingPlanRows(2027, activeProductionForScope(workspace, scope), workspace.marketing_plan_targets.filter((row) => row.crop_year === 2027 && row.commodity_id === 'corn_yellow'), seasonContracts, ledger.direct, ledger.settledContracts)
    const october = plan.rows.find((row) => row.targetMonth === '2027-10-01')!
    const november = plan.rows.find((row) => row.targetMonth === '2027-11-01')!
    assert(workspace.grain_settlements?.length === 3 && new Set(workspace.grain_settlements.map((row) => row.id)).size === 3 && workspace.grain_settlement_payments?.length === 5, 'Three unique settlements and five payments must remain after the idempotent replays.')
    assert(ledger.deliveredBushels === 1800 && ledger.wetBushels === 1800 && ledger.paidBushels === 1780, 'The season ledger must settle all 1,800 wet bushels once and record the 1,780 paid bushels.')
    assert(ledger.grossCents === 875125 && ledger.netCents === 873000 && ledger.paidCents === 873000 && ledger.receivableCents === 0, 'The season ledger must show $8,751.25 gross, $8,730.00 received, and no receivable.')
    assert(ledger.contracts.find((row) => row.contractId === contract.id)?.remainingBushels === 0, 'The 1,000-bu contract must be closed with no bushels owed.')
    assert(harvest.complete && fromLoads === 1800, 'The 1,000-bu and 800-bu field tickets must reload as 1,800 derived harvest bushels.')
    assert(plan.datedBushels === 1800 && plan.unknownDateBushels === 0 && plan.pricedRevenue === 8751.25, 'The report must count each sale once at its recorded sale value.')
    assert(october.plannedBushels === 1080 && october.actualBushels === 1000 && october.planShortfallBushels === 80 && november.plannedBushels === 720 && november.actualBushels === 800 && november.planShortfallBushels === 0, 'The 60% October / 40% November plan must reconcile against 1,000 contract and 800 direct-sale bushels.')
    assert(deriveBinOnHand(undefined, workspace.bin_transactions.filter((row) => row.grain_bin_id === binId)).onHand === 0 && workspace.grain_loads.filter((row) => row.crop_year === 2027 && row.voided_at === null).length === 5, 'All five tickets must remain persisted and the bin must finish empty.')
    console.log('Mock grain 2027 season regression passed (production, plan, corrected contract, loads, partial delivery, settlement, payments and empty bin).')
  } finally {
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage)
    else delete (globalThis as { localStorage?: unknown }).localStorage
  }
}

await run()
