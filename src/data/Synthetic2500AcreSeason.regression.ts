import { MockGrainRepository, writeGrainEnvelope } from './MockGrainRepository'
import { fieldsSeedForRegression } from './MockFieldsRepository'
import { activeProductionForScope, type GrainData, type GrainLoadDraft, type GrainSettlement, type GrainSettlementPayment, type GrainContract, type PositionScope, type ProductionEstimate } from './grain'
import type { FieldsRepository } from './fields'
import { deriveBinOnHand } from './binLedger'
import { settlementSummary } from './settlementSummary'
import { MockInventoryRepository, type ApplicationInput, type InventoryWorkspace, type ReceiptInput } from './inventory'
import { QueuedInventoryRepository } from './QueuedInventoryRepository'
import type { InventoryOperationWriter } from './SupabaseInventoryRepository'
import type { InventoryRepository } from './inventory'
import type { ApplicationBundleWrite, ReceiptBundleWrite } from './InventoryDataGateway'
import type { FarmOperationContext } from './farmOperationContext'
import type { StorageLike } from './writeQueue'

function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }
const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`
const stamp = '2027-09-01T12:00:00.000Z'

async function run() {
  const storage = new Map<string, string>()
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, String(value)) }, removeItem: (key: string) => { storage.delete(key) }, clear: () => storage.clear(), key: () => null, length: 0 } })
  try {
    const fields = fieldsSeedForRegression()
    const cornTemplate = fields.crop_assignments.find((row) => row.commodity_id === 'corn_yellow')!
    const soyTemplate = fields.crop_assignments.find((row) => row.commodity_id === 'soybeans')!
    const cornField = { ...fields.fields[0]!, id: id(9101), name: 'Synthetic Corn 1,500', total_acres: 1500 }
    const soyField = { ...fields.fields[1]!, id: id(9102), name: 'Synthetic Soy 1,000', total_acres: 1000 }
    fields.fields = [...fields.fields, cornField, soyField]
    const cornCrop = { ...cornTemplate, id: id(9111), field_id: cornField.id, crop_year: 2027, planted_acres: 1500, planting_sequence: 1, harvested_bushels: null }
    const soyCrop = { ...soyTemplate, id: id(9112), field_id: soyField.id, commodity_id: 'soybeans', crop_year: 2027, planted_acres: 1000, planting_sequence: 1, harvested_bushels: null }
    fields.crop_assignments = [...fields.crop_assignments.filter((row) => row.crop_year !== 2027), cornCrop, soyCrop]

    const repository = new MockGrainRepository({ getData: async () => structuredClone(fields) } as unknown as FieldsRepository)
    const cornScope: PositionScope = { farm_id: fields.farm.id, crop_year: 2027, commodity_id: 'corn_yellow', operating_entity_id: null, enterprise_label: null }
    const soyScope: PositionScope = { farm_id: fields.farm.id, crop_year: 2027, commodity_id: 'soybeans', operating_entity_id: null, enterprise_label: null }
    const seeded = await repository.getData()
    const { fields: _fields, ...seededGrain } = seeded
    const cleanSeason: GrainData = { ...seededGrain,
      production_estimates: seeded.production_estimates.filter((row) => row.crop_year !== 2027),
      grain_contracts: seeded.grain_contracts.filter((row) => row.crop_year !== 2027),
      marketing_plan_targets: seeded.marketing_plan_targets.filter((row) => row.crop_year !== 2027),
      insurance_units: seeded.insurance_units.filter((row) => row.crop_year !== 2027),
      grain_contract_deliveries: [], grain_loads: [], grain_settlements: [], grain_settlement_payments: [], bin_transactions: [],
    }
    localStorage.setItem('farm-rx-local-data', writeGrainEnvelope(null, cleanSeason))

    const estimate = (scope: PositionScope, cropId: string, acres: number, aph: number, value: number): ProductionEstimate => ({ ...scope, id: id(value), planted_acres: acres, aph_yield: aph, expected_bushels: acres * aph, actual_bushels: null, drives_math: 'projected', notes: `Synthetic 2027 ${cropId} plan`, created_at: stamp, updated_at: stamp })
    const cornEstimate = estimate(cornScope, cornCrop.id, 1500, 190, 9121)
    const soyEstimate = estimate(soyScope, soyCrop.id, 1000, 65, 9122)
    await repository.saveProductionEstimate(cornEstimate)
    await repository.saveProductionEstimate(soyEstimate)
    const januaryCornPlan = { ...cornScope, id: id(9123), target_month: '2027-01-01', target_pct_of_production: 5, target_price: 4.8, breakeven_relative_pct: null, deadline: '2027-01-31', notes: 'Synthetic January planning target.', created_at: stamp, updated_at: stamp }
    await repository.saveMarketingPlanTarget(januaryCornPlan)
    let workspace = await repository.getData()
    assert(workspace.production_estimates.find((row) => row.id === cornEstimate.id)?.expected_bushels === 285000
      && workspace.production_estimates.find((row) => row.id === soyEstimate.id)?.expected_bushels === 65000
      && cornCrop.planted_acres + soyCrop.planted_acres === 2500, 'The 1,500-acre corn plus 1,000-acre soybean setup must total 2,500 acres and retain crop-specific production estimates.')
    assert(workspace.marketing_plan_targets.some((row) => row.id === januaryCornPlan.id && row.target_month === '2027-01-01'), 'The January corn marketing target must persist in the same 2027 crop scope as its production estimate.')

    // Spring spray costs and application history use the inventory repository's real mock ledger.
    const inventoryStorage = new Map<string, string>()
    let inventoryRow = 9200
    const inventory = new MockInventoryRepository({ getData: async () => structuredClone(fields) } as unknown as FieldsRepository, {
      storage: { getItem: (key) => inventoryStorage.get(key) ?? null, setItem: (key, value) => { inventoryStorage.set(key, String(value)) }, removeItem: (key) => { inventoryStorage.delete(key) } } as Storage,
      createId: () => id(++inventoryRow), clock: () => '2027-04-01T12:00:00.000Z',
    })
    await inventory.receiveReceipt({ id: id(9211), product_id: 'inv-atrazine', quantity: 40, unit: 'gal', unit_cost: 23.75, date: '2027-03-20', status: 'received', vendor_name: 'Synthetic Supplier' })
    const spray = (applicationId: string, applicator: string, acres: number, date: string): ApplicationInput => ({
      id: applicationId, field_id: cornField.id, crop_assignment_id: cornCrop.id, status: 'completed', application_date: date,
      applied_acres: acres, target_pest: 'Synthetic spring weed control', applicator_name: applicator,
      products: [{ id: id(++inventoryRow), product_id: 'inv-atrazine', rate: 1, rate_unit: 'qt', rate_basis: 'acre', total_quantity: acres, total_unit: 'qt' }],
    })
    await inventory.saveApplication(spray(id(9212), 'Synthetic employee A', 50, '2027-04-10'))
    await inventory.saveApplication(spray(id(9213), 'Synthetic employee B', 50, '2027-04-10'))
    let inventoryWorkspace: InventoryWorkspace = await inventory.getWorkspace()
    const springApplications = inventoryWorkspace.applications.filter((row) => row.application_date === '2027-04-10' && row.crop_assignment_id === cornCrop.id)
    const latestSpringLine = inventoryWorkspace.application_products.find((line) => line.application_id === id(9213))
    assert(springApplications.length === 2 && springApplications.reduce((sum, row) => sum + row.applied_acres, 0) === 100
      && new Set(springApplications.map((row) => row.applicator_name_snapshot)).size === 2,
    'The two synthetic employees must retain distinct completed 50-acre application records on the corn crop assignment.')
    assert(latestSpringLine?.unit_cost_per_inventory_unit_snapshot === 23.75
      && inventoryWorkspace.on_hand.find((row) => row.product_id === 'inv-atrazine')?.quantity === 135,
    'The spring receipt cost must be snapshotted on the application product, and 25 gallons used across both employees must reduce 160 gallons to 135.')
    // A third planned pass is deliberately absent from the application ledger. The inventory domain
    // has no spray schedule or expected-pass model, so it cannot truthfully label this as overdue.
    assert(!inventoryWorkspace.applications.some((row) => row.id === id(9214)), 'An unrecorded spring pass must not be fabricated as a completed spray application.')

    // A separate queued repository uses the same mock domain writer to prove poor-signal receipt
    // visibility and replay. The adapter only forwards the queue's existing operation payloads.
    const queueStorageValues = new Map<string, string>()
    const queueStorage: StorageLike = { getItem: (key) => queueStorageValues.get(key) ?? null, setItem: (key, value) => { queueStorageValues.set(key, value) }, removeItem: (key) => { queueStorageValues.delete(key) } }
    const operationContext: FarmOperationContext = { projectRef: 'synthetic-season', userId: id(9221), farmId: fields.farm.id, generation: 1, token: 'synthetic-season-token-0001', serverEpoch: 1 }
    let offline = true
    const queuedInventoryWriter = {
      getWorkspace: () => inventory.getWorkspace(),
      getSnapshot: async () => ({ data: await inventory.getWorkspace(), source: 'live' as const, capturedAt: '2027-04-02T12:00:00.000Z' }),
      saveProductOperation: async () => { throw new Error('Unused synthetic writer operation.') },
      saveReceiptBundleOperation: async (write: ReceiptBundleWrite) => {
        const receipt = write.receipt; const line = write.lines[0]!
        await inventory.receiveReceipt({ id: String(receipt.id), source: receipt.source as ReceiptInput['source'], product_id: String(line.product_id), quantity: Number(line.entered_quantity), unit: line.entered_unit as ReceiptInput['unit'], package_factor: typeof line.inventory_units_per_entered_unit === 'number' ? line.inventory_units_per_entered_unit : undefined, unit_cost: typeof line.unit_cost_per_inventory_unit === 'number' ? line.unit_cost_per_inventory_unit : null, date: typeof receipt.purchase_date === 'string' ? receipt.purchase_date : '2027-04-02', status: receipt.status as ReceiptInput['status'], vendor_name: typeof receipt.vendor_name === 'string' ? receipt.vendor_name : null })
      },
      cancelReceiptOperation: async () => { throw new Error('Unused synthetic writer operation.') },
      addAdjustmentOperation: async () => { throw new Error('Unused synthetic writer operation.') },
      saveApplicationBundleOperation: async (write: ApplicationBundleWrite) => {
        const row = write.application
        await inventory.saveApplication({ id: String(row.id), field_id: String(row.field_id), crop_assignment_id: String(row.crop_assignment_id), status: row.status as ApplicationInput['status'], application_date: String(row.application_date), start_time: typeof row.start_time === 'string' ? row.start_time : null, applied_acres: Number(row.applied_acres), target_pest: typeof row.target_pest === 'string' ? row.target_pest : null, applicator_name: typeof row.applicator_name_snapshot === 'string' ? row.applicator_name_snapshot : null, applicator_license_number: typeof row.applicator_license_number_snapshot === 'string' ? row.applicator_license_number_snapshot : null, wind_speed_mph: typeof row.wind_speed_mph === 'number' ? row.wind_speed_mph : null, wind_direction: typeof row.wind_direction === 'string' ? row.wind_direction : null, temperature_f: typeof row.temperature_f === 'number' ? row.temperature_f : null, relative_humidity_pct: typeof row.relative_humidity_pct === 'number' ? row.relative_humidity_pct : null, products: write.products.map((line) => ({ id: String(line.id), product_id: String(line.product_id), rate: Number(line.rate), rate_unit: line.rate_unit as ApplicationInput['products'][number]['rate_unit'], rate_basis: line.rate_basis as ApplicationInput['products'][number]['rate_basis'], total_quantity: Number(line.total_quantity), total_unit: line.total_unit as ApplicationInput['products'][number]['total_unit'], package_factor: typeof line.inventory_units_per_total_unit === 'number' ? line.inventory_units_per_total_unit : undefined })) })
      },
      getAdjustmentOperation: async () => null,
    } as unknown as InventoryRepository & InventoryOperationWriter
    const queuedInventory = new QueuedInventoryRepository(queuedInventoryWriter, { getContext: async () => ({ userId: operationContext.userId, farmId: operationContext.farmId }), projectRef: operationContext.projectRef, storage: queueStorage, createId: () => id(++inventoryRow), clock: () => '2027-04-02T12:00:00.000Z', isOffline: () => offline })
    await queuedInventory.receiveReceipt({ id: id(9222), product_id: 'inv-atrazine', quantity: 10, unit: 'gal', unit_cost: 25, date: '2027-04-02', status: 'received', vendor_name: 'Synthetic Supplier' })
    inventoryWorkspace = await queuedInventory.getWorkspace()
    assert(inventoryWorkspace.on_hand.find((row) => row.product_id === 'inv-atrazine')?.quantity === 145, 'A queued 10-gallon spring receipt must appear in the device work view without being lost during poor signal.')
    offline = false
    await queuedInventory.replayCurrent()
    inventoryWorkspace = await queuedInventory.getWorkspace()
    assert(inventoryWorkspace.receipts.some((row) => row.id === id(9222) && row.status === 'received')
      && inventoryWorkspace.on_hand.find((row) => row.product_id === 'inv-atrazine')?.quantity === 145,
    'Replaying the queued receipt after connectivity returns must preserve one receipt and the same 145-gallon balance.')

    const cornBin = id(9131); const soyBin = id(9132)
    await repository.upsertGrainBin({ id: cornBin, farm_id: fields.farm.id, name: '2027 Corn', capacity_bu: 300000, location_type: 'on_farm', location_name: 'North', notes: null, moisture_pct: null, moisture_checked_on: null, created_at: stamp, updated_at: stamp })
    await repository.upsertGrainBin({ id: soyBin, farm_id: fields.farm.id, name: '2027 Soybeans', capacity_bu: 70000, location_type: 'on_farm', location_name: 'South', notes: null, moisture_pct: null, moisture_checked_on: null, created_at: stamp, updated_at: stamp })
    const draft = (crop: typeof cornCrop, binId: string, values: Partial<GrainLoadDraft>): GrainLoadDraft => ({ load_date: '2027-09-15', truck_equipment_id: '', truck_name: 'Synthetic semi', origin_kind: 'field', origin_grain_bin_id: '', origin_crop_assignment_id: crop.id, origin_crop_year: '', origin_commodity_id: '', destination_kind: 'bin', destination_buyer: '', destination_grain_contract_id: '', destination_grain_bin_id: binId, sale_kind: 'storage', gross_lbs: '', tare_lbs: '', net_bushels: '', moisture_pct: '', ticket_number: '', notes: '', effect_bin_out: false, effect_bin_in: true, effect_contract_delivery: false, effect_harvest: true, ...values })
    await repository.saveLoad(id(9141), draft(cornCrop, cornBin, { net_bushels: '150000', ticket_number: 'CORN-150000' }))
    await repository.saveLoad(id(9142), draft(cornCrop, cornBin, { load_date: '2027-09-16', net_bushels: '120000', ticket_number: 'CORN-120000' }))
    await repository.saveLoad(id(9143), draft(soyCrop, soyBin, { load_date: '2027-09-17', net_bushels: '58000', ticket_number: 'SOY-58000' }))
    await repository.reconcileHarvestActual(cornEstimate, 270000)
    await repository.reconcileHarvestActual(soyEstimate, 58000)
    workspace = await repository.getData()
    assert(activeProductionForScope(workspace, cornScope) === 270000 && activeProductionForScope(workspace, soyScope) === 58000, 'Harvest actuals must replace projected math for both commodities while preserving their separate scopes.')

    const contract: GrainContract = { ...cornScope, id: id(9151), contract_type: 'forward_cash', buyer: 'North Elevator', bushels: 120000, futures_price: null, basis: null, cash_price: 4.75, delivery_start: '2027-10-01', delivery_end: '2027-11-30', contract_number: 'CORN-2027-01', premium_cents_per_bu: 0, sale_date: '2027-10-01', futures_month: null, pricing_deadline: null, delivery_location: 'North scale', fee_cents: 0, marketing_type: null, minimum_price: null, deferred_payment_date: null, landlord_name: null, landlord_share_pct: null, notes: null, created_at: stamp, updated_at: stamp }
    await repository.saveContract(contract)
    const stale = (await repository.getData()).grain_contracts.find((row) => row.id === contract.id)!
    const corrected = await repository.editContract(contract.id, 'Correct the elevator name from the signed sheet', { buyer: 'North Valley Elevator' }, stale.updated_at, id(9152))
    assert(corrected.buyer === 'North Valley Elevator', 'A pre-delivery contract correction must preserve its reason and changed buyer.')
    const binDelivery = (bushels: string, date: string, ticket: string): GrainLoadDraft => draft(cornCrop, cornBin, { load_date: date, origin_kind: 'bin', origin_grain_bin_id: cornBin, origin_crop_assignment_id: '', origin_crop_year: '2027', origin_commodity_id: 'corn_yellow', destination_kind: 'contract', destination_buyer: '', destination_grain_contract_id: contract.id, destination_grain_bin_id: '', sale_kind: 'contract', net_bushels: bushels, ticket_number: ticket, effect_bin_out: true, effect_bin_in: false, effect_contract_delivery: true, effect_harvest: false })
    const firstDelivery = await repository.saveLoad(id(9161), binDelivery('60000', '2027-10-02', 'CORN-CONTRACT-60000'))
    const secondDelivery = await repository.saveLoad(id(9162), binDelivery('60000', '2027-10-03', 'CORN-CONTRACT-60000'))
    const replay = await repository.saveLoad(id(9161), binDelivery('60000', '2027-10-02', 'CORN-CONTRACT-60000'))
    const cornSale = await repository.saveLoad(id(9163), draft(cornCrop, cornBin, { load_date: '2027-11-05', origin_kind: 'bin', origin_grain_bin_id: cornBin, origin_crop_assignment_id: '', origin_crop_year: '2027', origin_commodity_id: 'corn_yellow', destination_kind: 'buyer', destination_buyer: 'North Valley Elevator', destination_grain_contract_id: '', destination_grain_bin_id: '', sale_kind: 'sale', net_bushels: '150000', ticket_number: 'CORN-CASH-150000', effect_bin_out: true, effect_bin_in: false, effect_contract_delivery: false, effect_harvest: false }))
    const soySale = await repository.saveLoad(id(9164), draft(soyCrop, soyBin, { load_date: '2027-11-06', origin_kind: 'bin', origin_grain_bin_id: soyBin, origin_crop_assignment_id: '', origin_crop_year: '2027', origin_commodity_id: 'soybeans', destination_kind: 'buyer', destination_buyer: 'South Elevator', destination_grain_contract_id: '', destination_grain_bin_id: '', sale_kind: 'sale', net_bushels: '58000', ticket_number: 'SOY-CASH-58000', effect_bin_out: true, effect_bin_in: false, effect_contract_delivery: false, effect_harvest: false }))
    workspace = await repository.getData()
    const cornDeliveries = workspace.grain_contract_deliveries.filter((row) => row.grain_contract_id === contract.id)
    assert(cornDeliveries.length === 2 && cornDeliveries.reduce((sum, row) => sum + row.bushels, 0) === 120000 && replay.id === firstDelivery.id && secondDelivery.id === id(9162), 'Two partial deliveries must close the corrected 120,000-bu corn contract; replaying a ticket must not duplicate the delivery.')
    assert(deriveBinOnHand(undefined, workspace.bin_transactions.filter((row) => row.grain_bin_id === cornBin)).onHand === 0 && deriveBinOnHand(undefined, workspace.bin_transactions.filter((row) => row.grain_bin_id === soyBin)).onHand === 0, 'The 270,000 corn and 58,000 soybean actuals must each reconcile to fully sold bin lots.')

    const settlement = async (value: Omit<GrainSettlement, 'shrink_bushels' | 'gross_cents' | 'net_cents'>) => repository.saveSettlement({ ...value, shrink_bushels: 0, gross_cents: 0, net_cents: 0 })
    const common = { farm_id: fields.farm.id, settled_on: '2027-11-20', payment_due_on: '2027-12-01', note: null, created_at: stamp }
    const settlements = [
      await settlement({ ...common, id: id(9171), grain_load_id: null, grain_contract_delivery_id: cornDeliveries.find((row) => row.bushels === 60000)!.id, wet_bushels: 60000, dry_bushels: 59000, paid_bushels: 59000, price_dollars_per_bu: 4.75, checkoff_cents: 0, discounts_cents: 250 }),
      await settlement({ ...common, id: id(9172), grain_load_id: null, grain_contract_delivery_id: cornDeliveries.find((row) => row.bushels === 60000 && row.id !== cornDeliveries[0]!.id)!.id, wet_bushels: 60000, dry_bushels: 60000, paid_bushels: 60000, price_dollars_per_bu: 4.75, checkoff_cents: 0, discounts_cents: 1000 }),
      await settlement({ ...common, id: id(9173), grain_load_id: cornSale.id, grain_contract_delivery_id: null, wet_bushels: 150000, dry_bushels: 148000, paid_bushels: 148000, price_dollars_per_bu: 5.125, checkoff_cents: 0, discounts_cents: 875 }),
      await settlement({ ...common, id: id(9174), grain_load_id: soySale.id, grain_contract_delivery_id: null, wet_bushels: 58000, dry_bushels: 58000, paid_bushels: 58000, price_dollars_per_bu: 10, checkoff_cents: 0, discounts_cents: 1000 }),
    ]
    const payment = (index: number, row: GrainSettlement, paidOn = '2027-11-25'): GrainSettlementPayment => ({ id: id(9180 + index), farm_id: fields.farm.id, grain_settlement_id: row.id, paid_on: paidOn, amount_cents: row.net_cents, payment_kind: 'payment', note: null, created_at: stamp })
    for (const [index, row] of settlements.entries()) if (index !== 0) await repository.saveSettlementPayment(payment(index, row))
    await repository.saveSettlementPayment(payment(1, settlements[1]!))
    workspace = await repository.getData()
    const cornAtNovemberClose = settlementSummary(workspace, cornScope, '2027-11-30')
    assert(cornAtNovemberClose.receivableCents === settlements[0]!.net_cents && cornAtNovemberClose.overdueCents === 0
      && cornAtNovemberClose.tasks.some((task) => task.kind === 'payment' && task.date === '2027-12-01' && task.cents === settlements[0]!.net_cents),
    'At the November 30 report, the December 1 corn payment must remain receivable, appear as due soon, and not count as overdue.')
    await repository.saveSettlementPayment(payment(0, settlements[0]!, '2027-12-02'))
    workspace = await repository.getData()
    const cornLedger = settlementSummary(workspace, cornScope, '2027-12-31')
    const soyLedger = settlementSummary(workspace, soyScope, '2027-12-31')
    assert(workspace.grain_settlements?.length === 4 && workspace.grain_settlement_payments?.length === 4, 'Four settlements and four unique payment rows must remain after idempotent payment retry.')
    assert(cornLedger.deliveredBushels === 270000 && cornLedger.wetBushels === 270000 && cornLedger.paidBushels === 267000 && cornLedger.receivableCents === 0, 'Corn deliveries, scale shrink, payments, and receivable must reconcile for the 1,500-acre crop.')
    assert(soyLedger.deliveredBushels === 58000 && soyLedger.wetBushels === 58000 && soyLedger.paidBushels === 58000 && soyLedger.receivableCents === 0, 'Soybean sale, settlement, and payment must reconcile for the 1,000-acre crop.')
    assert(cornLedger.netCents === 132372875 && soyLedger.netCents === 57999000, 'Crop-specific net proceeds must match the recorded scales, price, and discounts.')
    const decemberFinalCash = settlementSummary(workspace, cornScope, '2027-12-31')
    assert(decemberFinalCash.receivableCents === 0 && decemberFinalCash.overdueCents === 0 && decemberFinalCash.paidCents === cornLedger.netCents,
      'The December 31 final cash view must include the December 2 payment and close the remaining corn receivable without marking it overdue.')
    console.log('Synthetic 2,500-acre season regression passed (1,500 corn, 1,000 soy, harvest, correction, partial deliveries, duplicate retries, settlement and payment).')
  } finally {
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage)
    else delete (globalThis as { localStorage?: unknown }).localStorage
  }
}

await run()
