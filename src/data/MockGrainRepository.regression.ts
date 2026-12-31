import type { GrainData } from './grain'
import type { FieldsRepository } from './fields'
import { MockGrainRepository, mockFirmOfferIsExpired, readGrain, writeGrainEnvelope } from './MockGrainRepository'
import type { FirmOffer } from './grain'

function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }

/**
 * Exact #1 regression sequence: migrate v1 Fields, save Grain, edit Fields,
 * save Grain again. The current Fields edit must survive and grain must never
 * contain a nested Fields copy.
 */
export function regression_fieldsRemainAuthoritativeAfterGrainSave(grain: GrainData): void {
  const migratedV1 = { version: 2, fields: { fields: [{ id: 'field-1', name: 'Before edit' }] } }
  const staleWorkspace = { ...grain, fields: migratedV1.fields }
  const firstGrainSave = writeGrainEnvelope(JSON.stringify(migratedV1), staleWorkspace)
  const afterFieldEdit = JSON.parse(firstGrainSave) as { version: 2; fields: { fields: Array<{ id: string; name: string }> }; grain: GrainData }
  afterFieldEdit.fields.fields[0].name = 'Edited in Fields'
  const secondGrainSave = writeGrainEnvelope(JSON.stringify(afterFieldEdit), { ...grain, fields: migratedV1.fields })
  const result = JSON.parse(secondGrainSave) as { fields: { fields: Array<{ name: string }> }; grain: GrainData & { fields?: unknown } }
  assert(result.fields.fields[0].name === 'Edited in Fields', 'Grain save overwrote the authoritative Fields edit.')
  assert(!('fields' in result.grain), 'Grain payload contains a forbidden nested Fields copy.')
  assert(Array.isArray(result.grain.firm_offers), 'Mock grain persistence must retain the firm-offer slice.')
}

regression_fieldsRemainAuthoritativeAfterGrainSave({ production_estimates: [], grain_contracts: [], grain_contract_deliveries: [], grain_loads: [], marketing_plan_targets: [], insurance_units: [], grain_bins: [], bin_inventory: [], bin_transactions: [], cash_bids: [], usda_market_reports: [], usda_report_dates: [], marketing_alert_rules: [], firm_offers: [], grain_alert_settings: null, grain_sale_limits: [], grain_carry_settings: null, grain_carry_grids: [] })
const oldGrain = { production_estimates: [{ id: 'kept-estimate' }], grain_contracts: [{ id: 'kept-contract' }], marketing_plan_targets: [], insurance_units: [], grain_bins: [], bin_inventory: [], cash_bids: [], marketing_alert_rules: [] }
const migratedOldGrain = readGrain(oldGrain)
assert(migratedOldGrain?.production_estimates[0]?.id === 'kept-estimate' && migratedOldGrain.grain_contracts[0]?.id === 'kept-contract' && migratedOldGrain.firm_offers.length === 0, 'An older local Grain envelope without firm_offers must retain its existing data and add an empty offer list.')
assert(typeof MockGrainRepository.prototype.upsertGrainBin === 'function' && typeof MockGrainRepository.prototype.appendBinTransaction === 'function', 'Mock grain repository must expose the bin and append-only movement seam.')
assert(!mockFirmOfferIsExpired({ expires_on: '2026-07-13' } as FirmOffer, new Date(2026, 6, 13, 23, 30)) && mockFirmOfferIsExpired({ expires_on: '2026-07-13' } as FirmOffer, new Date(2026, 6, 14, 0, 1)), 'Mock firm-offer expiry must use the device-local calendar day, including at 11:30 PM.')
// Grain usability (remove one month of a plan): there is no single-target delete. The plan is replaced with every other month of
// the same crop and year, and only the month left out is removed; other crops' plans are untouched.
{
  const storage = new Map<string, string>()
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, String(value)) }, removeItem: (key: string) => { storage.delete(key) }, clear: () => storage.clear(), key: () => null, length: 0 } })
  try {
    const { fieldsSeedForRegression } = await import('./MockFieldsRepository')
    const fields = fieldsSeedForRegression()
    const repo = new MockGrainRepository({ getData: async () => fields } as unknown as FieldsRepository)
    const before = await repo.getData()
    const remembered = await repo.saveElevatorCost(fields.farm.id, 'town mill', 0.000001, null)
    assert((await repo.getData()).grain_elevator_costs?.[0]?.cost_per_bushel === 0.000001, 'A saved cost must survive reload.')
    const cleared = await repo.saveElevatorCost(fields.farm.id, 'town mill', null, remembered.updated_at)
    assert(cleared.updated_at !== remembered.updated_at && (await repo.getData()).grain_elevator_costs?.[0]?.cost_per_bushel === null, 'Reset must clear the cost and invalidate old edits.')
    const cornTargets = before.marketing_plan_targets.filter((row) => row.commodity_id === 'corn_yellow')
    assert(cornTargets.length >= 2, 'The mock seed must carry at least two corn plan months for the remove-one-month check.')
    const scope = { farm_id: cornTargets[0].farm_id, crop_year: cornTargets[0].crop_year, commodity_id: cornTargets[0].commodity_id, operating_entity_id: cornTargets[0].operating_entity_id, enterprise_label: cornTargets[0].enterprise_label }
    assert(before.capabilities?.marketing_plan_settings, 'Mock workspaces must allow saving the plan checks.')
    const settings = await repo.saveMarketingPlanSettings(scope, { harvest_month: 10, pre_harvest_limit_pct: 40, cash_needed_by: null,
      cash_need_amount: null, storage_capacity_bushels: 100000, timing_by_month: {} }, null)
    const reloadedChecks = await repo.getData()
    assert(reloadedChecks.capabilities?.marketing_plan_settings && reloadedChecks.marketing_plan_settings?.[0].id === settings.id &&
      reloadedChecks.marketing_plan_settings[0].pre_harvest_limit_pct === 40, 'Mock plan checks must survive a workspace reload.')
    const sameScopeRows = before.marketing_plan_targets.filter((row) => row.farm_id === scope.farm_id && row.crop_year === scope.crop_year && row.commodity_id === scope.commodity_id && row.operating_entity_id === scope.operating_entity_id && row.enterprise_label === scope.enterprise_label)
    const freshSettings = reloadedChecks.marketing_plan_settings!.find(row => row.id === settings.id)!
    const keptTargets = await repo.saveMarketingPlan(scope, { harvest_month: 10, pre_harvest_limit_pct: 40, cash_needed_by: null, cash_need_amount: null, storage_capacity_bushels: 120000, timing_by_month: {} }, freshSettings.updated_at,
      sameScopeRows, [])
    const targetsOnlySaved = await repo.getData()
    assert(keptTargets.targets.length === 0 && keptTargets.settings.storage_capacity_bushels === 120000 && sameScopeRows.every(row => targetsOnlySaved.marketing_plan_targets.some(item => item.id === row.id)), 'An atomic settings-only save must leave existing month targets intact.')
    const beforeConflict = keptTargets.settings
    const duplicateTargets = sameScopeRows.map(() => sameScopeRows[0])
    let duplicateRejected = false
    try {
      await repo.saveMarketingPlan(scope, { harvest_month: 10, pre_harvest_limit_pct: 40, cash_needed_by: null, cash_need_amount: null, storage_capacity_bushels: 150000, timing_by_month: {} }, beforeConflict.updated_at, duplicateTargets, [])
    } catch (error) { duplicateRejected = error instanceof Error && error.message === 'MARKETING_PLAN_TARGETS_CHANGED' }
    assert(duplicateRejected && (await repo.getData()).marketing_plan_settings?.find(row => row.id === beforeConflict.id)?.storage_capacity_bushels === 120000, 'Duplicate target IDs must not hide a missing month or overwrite settings.')
    const staleTargets = sameScopeRows
    await repo.replaceMarketingPlanTargets(scope, sameScopeRows.map(row => row.id === sameScopeRows[0].id ? { ...row, notes: 'Updated in another view' } : row))
    let staleRejected = false
    try { await repo.saveMarketingPlan(scope, { harvest_month: 10, pre_harvest_limit_pct: 40, cash_needed_by: null, cash_need_amount: null, storage_capacity_bushels: 150000, timing_by_month: {} }, beforeConflict.updated_at, staleTargets, []) } catch { staleRejected = true }
    assert(staleRejected && (await repo.getData()).marketing_plan_settings?.find(row => row.id === beforeConflict.id)?.storage_capacity_bushels === 120000, 'A concurrent target edit must refuse the settings write completely.')
    await repo.replaceMarketingPlanTargets(scope, sameScopeRows)
    const removed = sameScopeRows[0]
    await repo.replaceMarketingPlanTargets(scope, sameScopeRows.filter((row) => row.id !== removed.id))
    const after = await repo.getData()
    for (const invalid of [[removed, { ...removed, id: '00000000-0000-4000-8000-000000000999' }], [{ ...removed, target_pct_of_production: 100 }]]) {
      let rejected = false
      try { await repo.appendMarketingPlanTargets(scope, invalid) } catch { rejected = true }
      assert(rejected, 'An append accepted duplicate months or more than 100% of the crop.')
    }
    await repo.appendMarketingPlanTargets(scope, [removed])
    const restored = await repo.getData()
    assert(restored.marketing_plan_targets.length === before.marketing_plan_targets.length && before.marketing_plan_targets.every(row => restored.marketing_plan_targets.some(kept => row.id === kept.id)), 'An append must preserve all other months and crops.')
    assert(!after.marketing_plan_targets.some((row) => row.id === removed.id), 'Replacing a plan without one month must remove that month.')
    assert(sameScopeRows.slice(1).every((row) => after.marketing_plan_targets.some((kept) => kept.id === row.id && kept.target_pct_of_production === row.target_pct_of_production)), 'Every other month of the same plan must stay as it was.')
    assert(after.marketing_plan_targets.length === before.marketing_plan_targets.length - 1, 'Other crops\' plans must be untouched when one month is removed.')
  } finally {
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage); else delete (globalThis as { localStorage?: unknown }).localStorage
  }
}
await import('./MockGrainRepository.season.regression')
await import('./grainSettlementCashSimulation.regression')
console.log('MockGrainRepository regressions passed.')
