import { expect, test, type BrowserContext, type Page, type Request, type Route } from '@playwright/test'
import { readFileSync } from 'node:fs'

const projectRef = 'agvsozfbstpekuqxpqjr'
const userId = '00000000-0000-4000-8000-000000000001'
const userBId = '00000000-0000-4000-8000-000000000002'
const farmA = '00000000-0000-4000-8000-000000000010'
const farmB = '00000000-0000-4000-8000-000000000020'
const entityA = '00000000-0000-4000-8000-000000000011'
const entityB = '00000000-0000-4000-8000-000000000021'
const fieldA = '00000000-0000-4000-8000-000000000012'
const fieldB = '00000000-0000-4000-8000-000000000022'
const arrangementA = '00000000-0000-4000-8000-000000000013'
const arrangementB = '00000000-0000-4000-8000-000000000023'
const commodityId = 'corn_yellow'
const notificationA = '00000000-0000-4000-8000-000000000041'
const notificationB = '00000000-0000-4000-8000-000000000042'
const now = '2026-07-15T12:00:00.000Z'

type FarmFixture = { id: string; name: string; entityId: string; fieldId: string; fieldName: string; arrangementId: string }
const farms: FarmFixture[] = [
  { id: farmA, name: 'Prairie View', entityId: entityA, fieldId: fieldA, fieldName: 'North Forty', arrangementId: arrangementA },
  { id: farmB, name: 'River Bend', entityId: entityB, fieldId: fieldB, fieldName: 'South Bottom', arrangementId: arrangementB },
]

test('login blocks empty credentials and keeps the login brand legible on dark green', async ({ page }) => {
  await page.goto('/login')
  const email = page.locator('#email')
  const password = page.locator('#password')
  await expect(email).toHaveAttribute('required', '')
  await expect(password).toHaveAttribute('required', '')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(email).toBeFocused()
  expect(await email.evaluate((input) => (input as HTMLInputElement).validity.valueMissing)).toBe(true)
  await expect(page.locator('.slogan')).toHaveCSS('color', 'rgb(188, 239, 207)')
  if (process.env.VITE_PASSWORD_EMAIL_DELIVERY_ENABLED === 'true') {
    await page.getByRole('button', { name: 'Forgot password?' }).click()
    await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible()
    await expect(page.locator('#reset-email')).toHaveAttribute('required', '')
  } else {
    await expect(page.getByRole('button', { name: 'Forgot password?' })).toHaveCount(0)
    await expect(page.getByText('Need password help? Contact your Crop RX representative.')).toBeVisible()
  }
})

test('password recovery reports a failed storage preflight without claiming an email was sent', async ({ page }) => {
  test.skip(process.env.VITE_PASSWORD_EMAIL_DELIVERY_ENABLED !== 'true', 'This journey requires the guarded email-delivery configuration.')
  const resetRequests: string[] = []
  page.on('request', (request) => { if (request.url().includes('/auth/v1/recover')) resetRequests.push(request.url()) })
  await page.addInitScript(({ key }) => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function guardedSetItem(storageKey: string, value: string) {
      if (storageKey === key) throw new DOMException('Storage denied', 'QuotaExceededError')
      return setItem.call(this, storageKey, value)
    }
  }, { key: `farm-rx-password-recovery-cleanup:v1:${projectRef}` })
  await page.goto('/login?forgotPassword=1')
  await page.getByLabel('Email address').fill('farmer@example.test')
  await page.getByRole('button', { name: 'Send reset link' }).click()
  await expect(page.getByRole('alert')).toContainText('cannot safely start password recovery in this browser')
  await expect(page.getByRole('status')).toHaveCount(0)
  expect(resetRequests).toEqual([])
})

function session(id = userId, lineage = `session-${id}`) {
  const expiresAt = Math.floor(Date.now() / 1000) + 86_400
  const payload = btoa(JSON.stringify({ sub: id, aud: 'authenticated', exp: expiresAt, session_id: lineage })).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
  return {
    access_token: `eyJhbGciOiJub25lIn0.${payload}.c2lnbmF0dXJl`, refresh_token: `offline-test-refresh-${id}`, expires_in: 86_400, expires_at: expiresAt, token_type: 'bearer',
    user: { id, aud: 'authenticated', role: 'authenticated', email: id === userId ? 'farmer@example.test' : 'other-farmer@example.test', app_metadata: {}, user_metadata: {}, identities: [], created_at: now },
  }
}

async function seedSession(context: BrowserContext) {
  await context.addInitScript(({ sessionKey, intentKey, value, intent }) => {
    if (window !== window.top) return
    localStorage.setItem(intentKey, JSON.stringify(intent))
    localStorage.setItem(sessionKey, JSON.stringify(value))
  }, {
    sessionKey: `farm-rx-auth:${projectRef}`,
    intentKey: `farm-rx-auth-intent:v1:${projectRef}`,
    value: session(),
    intent: { version: 1, nonce: 'playwright-session-a', phase: 'accepted', userId, sessionLineage: `session-${userId}`, startedAtMs: Date.now() },
  })
}

async function seedPendingWriteQueues(context: BrowserContext) {
  const fieldsKey = `farm-rx-write-queue:v1:${projectRef}:${userId}:${farmA}`
  const equipmentKey = `farm-rx-equipment-tasks-queue:v1:${projectRef}:${userId}:${farmA}`
  const fenceKey = `farm-rx-revocation-fence:v1:${projectRef}:${userId}:${farmA}`
  const generationKey = `farm-rx-revocation-generation:v1:${projectRef}:${userId}:${farmA}`
  const grantToken = '00000000-0000-4000-8000-000000000099'
  const fieldsQueue = { version: 1, entries: [{ version: 1, module: 'fields', kind: 'saveField', operationId: '00000000-0000-4000-8000-000000000061', userId, farmId: farmA, enqueuedAt: now, draft: { id: fieldA, name: 'North Forty queued edit', operating_entity_id: entityA, total_acres: 80, county: 'McLean', state: 'IL', legal_description: null, fsa_farm_number: null, fsa_tract_number: null, soil_productivity_index: 134, arrangement: { id: arrangementA, arrangement_type: 'owned', landlord_name: null, landlord_phone: null, landlord_contact_notes: null, effective_from: '2026-01-01', cash_rent_per_acre: null, flex_bonus_formula: null, landlord_crop_pct: null, landlord_seed_pct: 0, landlord_fertilizer_pct: 0, landlord_chemical_pct: 0, landlord_fuel_pct: 0, landlord_labor_custom_pct: 0, landlord_crop_insurance_pct: 0, landlord_equipment_pct: 0, landlord_interest_pct: 0, landlord_other_input_pct: 0, notes: null }, crop_assignments: [] } }] }
  const equipmentQueue = { version: 1, entries: [{ version: 1, module: 'equipment_tasks', kind: 'saveEquipment', operationId: '00000000-0000-4000-8000-000000000062', userId, farmId: farmA, enqueuedAt: now, value: { id: '00000000-0000-4000-8000-000000000063', farm_id: farmA, name: 'Queued tractor', category: 'tractor', make: null, model: null, model_year: null, serial_or_vin: null, purchase_date: null, purchase_price: null, meter_unit: 'hours', warranty_expires_on: null, warranty_notes: null, status: 'active', notes: null } }] }
  const fence = { version: 2, generation: 2, token: grantToken, serverEpoch: 1, revoked: false, changedAt: now }
  const generation = { version: 2, generation: 2, token: grantToken, serverEpoch: 1, changedAt: now }
  await context.addInitScript(({ values }) => { for (const [key, value] of Object.entries(values)) localStorage.setItem(key, JSON.stringify(value)) }, { values: { [fieldsKey]: fieldsQueue, [equipmentKey]: equipmentQueue, [fenceKey]: fence, [generationKey]: generation } })
  return { fieldsKey, equipmentKey }
}

type AccessProfileFixture = { memberRole: 'owner' | 'manager' | 'worker' | 'read_only' | null; canViewFinancials: boolean; namedRep: boolean }
const ownerProfile: AccessProfileFixture = { memberRole: 'owner', canViewFinancials: false, namedRep: false }
const farmPatches: Array<Record<string, unknown>> = []
const farmRegions: Record<string, string | null> = {}
function farmRow(farm: FarmFixture, shareWithRep = false, marketRegion: string | null = null) { return { id: farm.id, name: farm.name, share_with_rep: shareWithRep, time_zone: 'America/Chicago', market_region: marketRegion, created_by: userId, created_at: now, updated_at: now } }
function membershipRow(farm: FarmFixture, memberId = userId, profile = ownerProfile) { return profile.memberRole === null ? null : { farm_id: farm.id, user_id: memberId, role: profile.memberRole, status: 'active', can_view_financials: profile.canViewFinancials } }
function rowsFor(table: string, farm: FarmFixture) {
  if (table === 'entities') return [{ id: farm.entityId, farm_id: farm.id, name: `${farm.name} LLC`, entity_type: 'llc', is_active: true, created_at: now, updated_at: now }]
  if (table === 'fields') return [{ id: farm.fieldId, farm_id: farm.id, operating_entity_id: farm.entityId, name: farm.fieldName, legal_description: null, county: 'McLean', state: 'IL', total_acres: 80, fsa_farm_number: null, fsa_tract_number: null, soil_productivity_index: 134, latitude: null, longitude: null, location_source: null, is_active: true, created_at: now, updated_at: now }]
  if (table === 'arrangements') return [{ id: farm.arrangementId, farm_id: farm.id, field_id: farm.fieldId, arrangement_type: 'owned', landlord_name: null, landlord_phone: null, landlord_contact_notes: null, effective_from: '2026-01-01', effective_to: null, cash_rent_per_acre: null, flex_bonus_formula: null, landlord_crop_pct: null, landlord_seed_pct: 0, landlord_fertilizer_pct: 0, landlord_chemical_pct: 0, landlord_fuel_pct: 0, landlord_labor_custom_pct: 0, landlord_crop_insurance_pct: 0, landlord_equipment_pct: 0, landlord_interest_pct: 0, landlord_other_input_pct: 0, notes: null, created_at: now, updated_at: now }]
  if (table === 'crop_assignments') return [{ id: `${farm.fieldId.slice(0, -2)}31`, farm_id: farm.id, field_id: farm.fieldId, crop_year: 2026, commodity_id: commodityId, planting_sequence: 1, planted_acres: 80, variety: null, planting_date: '2026-04-20', harvest_date: null, harvested_bushels: null, expected_yield_per_acre: 190, expected_price_per_bu: 4.5, actual_price_per_bu: null, notes: null, created_at: now, updated_at: now }]
  if (table === 'commodities') return [{ id: commodityId, name: 'Corn', crop_family: 'corn', traits: {}, is_active: true, created_at: now, updated_at: now }]
  return []
}

function requestedFarm(url: URL) {
  const raw = url.searchParams.get('farm_id') ?? url.searchParams.get('id')
  const id = raw?.startsWith('eq.') ? raw.slice(3) : farmA
  return farms.find((farm) => farm.id === id) ?? farms[0]
}

function exactQuery(url: URL, expected: Record<string, string>) {
  const actual = [...url.searchParams.entries()].sort(([leftKey, leftValue], [rightKey, rightValue]) => leftKey.localeCompare(rightKey) || leftValue.localeCompare(rightValue))
  const wanted = Object.entries(expected).sort(([leftKey, leftValue], [rightKey, rightValue]) => leftKey.localeCompare(rightKey) || leftValue.localeCompare(rightValue))
  return JSON.stringify(actual) === JSON.stringify(wanted)
}

// Exact read shapes for the Equipment & Tasks workspace and the Field Log (FD-1: Today reads them through the pure snapshot path).
const equipmentReadQueries: Record<string, (farm: FarmFixture) => Record<string, string>> = {
  equipment: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'name.asc' }),
  equipment_meter_readings: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'read_on.asc,id.asc' }),
  equipment_service_intervals: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'name.asc' }),
  equipment_service_log: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'service_date.desc,id.asc' }),
  equipment_service_due: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'equipment_id.asc' }),
  farm_member_names: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'display_name.asc' }),
  farm_tasks: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'due_on.asc,id.asc' }),
  field_log_entries: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'observed_on.desc,created_at.desc,id.asc' }),
  scouting_notes: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'observed_on.desc,created_at.desc,id.asc' }),
  scouting_photos: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'created_at.asc,id.asc' }),
  inventory_products: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'name.asc,id.asc' }),
  inventory_receipts: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'created_at.asc,id.asc' }),
  inventory_receipt_lines: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'receipt_id.asc,id.asc' }),
  inventory_adjustments: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'adjusted_at.asc,id.asc' }),
  application_records: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'application_date.asc,id.asc' }),
  application_products: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'application_id.asc,id.asc' }),
  program_application_products: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'application_record_id.asc,sequence.asc' }),
  inventory_on_hand: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'product_id.asc' }),
  rup_application_completeness: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'application_id.asc,application_product_id.asc' }),
}
const equipmentA = '00000000-0000-4000-8000-000000000201'
const intervalA = '00000000-0000-4000-8000-000000000301'
const taskA = '00000000-0000-4000-8000-000000000401'
const passA = '00000000-0000-4000-8000-000000000601'
const passTaskA = '00000000-0000-4000-8000-000000000408'
// The pass's generated task is dated on the farm's current day (the fixture farm keeps Chicago time), so the journeys prove the
// due-today tile against the real clock; a task dated earlier would list the pass as overdue and earn no tile (FD-029).
const farmToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const productA = '00000000-0000-4000-8000-000000000701'
function todayRows(farm: FarmFixture): Readonly<Partial<Record<string, unknown[]>>> {
  return {
    // FD-2 grain line: 5,320 of the 15,200 bu estimate signed (35%); a plan whose cumulative percent is 40% from March on; two
    // farmer-entered Cargill bids (4.07 then 4.12, for October 2026 delivery, so they speak for the 2026 crop) and a newer USDA
    // feed row that must never count as a local bid.
    grain_contracts: [{ id: '00000000-0000-4000-8000-000000000061', farm_id: farm.id, crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null, contract_type: 'forward_cash', buyer: 'Cargill Olney', bushels: 5320, futures_price: null, basis: null, cash_price: 4.2, delivery_start: '2026-10-01', delivery_end: '2026-11-30', contract_number: null, premium_cents_per_bu: 0, notes: null, created_at: now, updated_at: now }],
    marketing_plan_targets: [['00000000-0000-4000-8000-000000000071', '2026-01-01', 10], ['00000000-0000-4000-8000-000000000072', '2026-02-01', 15], ['00000000-0000-4000-8000-000000000073', '2026-03-01', 15]].map(([id, target_month, target_pct_of_production]) => ({ id, farm_id: farm.id, crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null, target_month, target_pct_of_production, target_price: null, breakeven_relative_pct: null, deadline: null, notes: null, created_at: now, updated_at: now })),
    cash_bids: [
      { id: '00000000-0000-4000-8000-000000000081', farm_id: farm.id, elevator: 'Cargill Olney', commodity_id: commodityId, bid_date: '2026-07-10', basis: -0.35, cash_price: 4.07, delivery_start: '2026-10-01', delivery_end: '2026-10-31', notes: null, created_at: now, updated_at: now },
      { id: '00000000-0000-4000-8000-000000000082', farm_id: farm.id, elevator: 'Cargill Olney', commodity_id: commodityId, bid_date: '2026-07-14', basis: -0.3, cash_price: 4.12, delivery_start: '2026-10-01', delivery_end: '2026-10-31', notes: null, created_at: now, updated_at: now },
      { id: '00000000-0000-4000-8000-000000000083', farm_id: farm.id, elevator: 'Cedar Rapids', commodity_id: commodityId, bid_date: '2026-07-15', basis: -0.1, cash_price: 4.5, delivery_start: null, delivery_end: null, notes: '[USDA MARS 2850 · Iowa] basis range -0.15 to -0.05', feed_source: 'usda_mars', feed_report_id: '2850', feed_geography: 'IA', created_at: now, updated_at: now },
    ],
    equipment: [{ id: equipmentA, farm_id: farm.id, name: 'John Deere 8R 340', category: 'tractor', make: null, model: null, model_year: null, serial_or_vin: null, purchase_date: null, purchase_price: null, meter_unit: 'hours', warranty_expires_on: null, warranty_notes: null, status: 'active', notes: null, created_by: userId, created_at: now, updated_at: now }],
    equipment_meter_readings: [{ id: '00000000-0000-4000-8000-000000000901', farm_id: farm.id, equipment_id: equipmentA, reading: 262, read_on: '2026-07-14', source: 'manual', notes: null, created_by: userId, created_at: now, updated_at: now }],
    equipment_service_intervals: [{ id: intervalA, farm_id: farm.id, equipment_id: equipmentA, name: 'Engine oil', every_meter: 250, every_months: null, last_done_on: null, last_done_reading: 0, is_active: true, created_by: userId, created_at: now, updated_at: now }],
    equipment_service_due: [{ farm_id: farm.id, equipment_id: equipmentA, interval_id: intervalA, reason: 'meter', overdue_amount: 12 }],
    farm_tasks: [
      { id: taskA, farm_id: farm.id, title: 'Fix the planter', details: null, status: 'todo', priority: 'normal', assigned_to: null, due_on: '2026-07-13', field_id: null, equipment_id: null, source: 'manual', interval_id: null, interval_cycle_key: null, program_assigned_pass_id: null, program_cycle_key: null, completed_by: null, completed_at: null, created_by: userId, created_at: now, updated_at: now },
      // The due-generation function's own task for the overdue interval: the same work as the service-due row, never listed twice.
      { id: '00000000-0000-4000-8000-000000000402', farm_id: farm.id, title: 'Engine oil · John Deere 8R 340', details: null, status: 'todo', priority: 'normal', assigned_to: null, due_on: '2026-07-14', field_id: null, equipment_id: equipmentA, source: 'service_interval', interval_id: intervalA, interval_cycle_key: 'meter:1', program_assigned_pass_id: null, program_cycle_key: null, completed_by: null, completed_at: null, created_by: userId, created_at: now, updated_at: now },
      { id: passTaskA, farm_id: farm.id, title: 'Corn pass 2', details: null, status: 'todo', priority: 'normal', assigned_to: null, due_on: farmToday(), field_id: null, equipment_id: null, source: 'program', interval_id: null, interval_cycle_key: null, program_assigned_pass_id: passA, program_cycle_key: 'corn-pass-2-cycle', completed_by: null, completed_at: null, created_by: userId, created_at: now, updated_at: now },
    ],
    // The Inventory shelf's own low-on-hand rule (five units or fewer) is what Today lists as Low inventory.
    inventory_products: [{ id: productA, farm_id: farm.id, product_kind: 'chemical', name: 'Atrazine 4L', inventory_unit: 'gal', epa_registration_number: null, is_restricted_use: false, signal_word: null, restricted_entry_interval_hours: null, preharvest_interval_hours: null, max_label_rate: null, max_label_rate_unit: null, max_label_rate_basis: null, commodity_id: null, variety_name: null, fertilizer_analysis: null, manufacturer: null, is_active: true, created_at: now, updated_at: now }],
    inventory_on_hand: [{ farm_id: farm.id, product_id: productA, product_kind: 'chemical', inventory_unit: 'gal', received_quantity: 4, adjusted_quantity: 0, used_quantity: 0, on_hand_quantity: 4, weighted_known_receipt_cost_per_inventory_unit: null }],
  }
}
function todayNotifications(farm: FarmFixture, recipient = userId) {
  return [
    { id: '00000000-0000-4000-8000-000000000501', farm_id: farm.id, user_id: recipient, category: 'task', title: 'Corn pass 2 is due', body: null, link: `/programs?pass=${passA}`, dedupe_key: null, read_at: null, created_by: recipient, created_at: now },
    { id: '00000000-0000-4000-8000-000000000502', farm_id: farm.id, user_id: recipient, category: 'general', title: 'Corn hit your $4.60 target', body: null, link: '/grain', dedupe_key: null, read_at: null, created_by: recipient, created_at: '2026-07-15T11:00:00.000Z' },
    { id: '00000000-0000-4000-8000-000000000503', farm_id: farmB, user_id: recipient, category: 'general', title: 'River Bend corn hit $4.80', body: null, link: '/grain', dedupe_key: null, read_at: null, created_by: recipient, created_at: '2026-07-15T11:30:00.000Z' },
  ]
}
const fieldsReadQueries: Record<string, (farm: FarmFixture) => Record<string, string>> = {
  entities: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'name.asc' }),
  fields: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'name.asc' }),
  arrangements: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'effective_from.asc' }),
  crop_assignments: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'crop_year.asc,planting_sequence.asc' }),
  commodities: () => ({ select: '*', is_active: 'eq.true', order: 'name.asc' }),
}
// Exact read shapes for the Programs workspace (FD-2: the "Pass due today" tile lands on Programs). Passes and products are read
// only when a program exists, so an empty farm never requests them. Three tables Programs shares with other modules are read
// through a narrower select and are accepted by shape in their own branches below.
const programsReadQueries: Record<string, (farm: FarmFixture) => Record<string, string>> = {
  programs: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'name.asc,id.asc' }),
  program_assignment_tracker: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'field_name.asc,crop_year.asc,planting_sequence.asc,program_name_snapshot.asc' }),
  program_assignment_costs: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'assignment_id.asc' }),
  program_crop_cost_rollups: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'crop_assignment_id.asc' }),
  program_inventory_matches: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'assigned_product_id.asc,inventory_product_id.asc' }),
}
const programsSharedShapes: Record<string, (farm: FarmFixture) => Record<string, string>> = {
  crop_assignments: (farm) => ({ select: 'id,farm_id,field_id,commodity_id,crop_year,planting_sequence,planting_date,planted_acres,fields!inner(name,latitude,longitude,is_active),commodities!inner(name)', farm_id: `eq.${farm.id}`, 'fields.is_active': 'eq.true', order: 'crop_year.asc,planting_sequence.asc' }),
  application_records: (farm) => ({ select: 'id,farm_id,crop_assignment_id,application_date,applied_acres,status', farm_id: `eq.${farm.id}`, status: 'neq.voided', order: 'application_date.desc,id.asc' }),
  inventory_products: (farm) => ({ select: 'id,farm_id,name,inventory_unit,is_active', farm_id: `eq.${farm.id}`, order: 'name.asc,id.asc' }),
}
const grainReadQueries: Record<string, (farm: FarmFixture) => Record<string, string> | Array<Record<string, string>>> = {
  production_estimates: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'crop_year.asc,commodity_id.asc,id.asc' }),
  // Summed reads page by id (readAllPages): the first page of each is the first 1,000 rows in id order, with the exact
  // count asked for, so a capped reply is never a short total. The repository restores the display order.
  grain_contracts: (farm) => ([
    { select: '*', farm_id: 'eq.' + farm.id, order: 'id.asc', limit: '1000' },
    { select: 'sale_date,futures_month,pricing_deadline,delivery_location,fee_cents,marketing_type,minimum_price,deferred_payment_date,landlord_name,landlord_share_pct', farm_id: 'eq.' + farm.id, limit: '1' },
    { select: 'delivery_cost_per_bushel', farm_id: 'eq.' + farm.id, limit: '1' },
  ] as Record<string, string>[]),
  grain_contract_attachments: (farm) => ({ select: '*', farm_id: 'eq.' + farm.id }),
  grain_contract_deliveries: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'id.asc', limit: '1000' }),
  marketing_plan_settings: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'crop_year.asc,commodity_id.asc,id.asc' }),
  marketing_plan_targets: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'crop_year.asc,commodity_id.asc,target_month.asc,id.asc' }),
  insurance_units: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'crop_year.asc,commodity_id.asc,unit_name.asc,id.asc' }),
  grain_bins: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'name.asc,id.asc' }),
  bin_inventory: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'crop_year.asc,commodity_id.asc,id.asc' }),
  bin_transactions: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'id.asc', limit: '1000' }),
  // GL-2 repair: two bounded slices, newest first -- the recent window, and the farm's own bids so they
  // survive however much USDA feed history sits in front of them.
  cash_bids: (farm) => ([
    { select: '*', farm_id: `eq.${farm.id}`, order: 'bid_date.desc,id.desc', limit: '750' },
    { select: '*', farm_id: `eq.${farm.id}`, feed_source: 'is.null', or: '(notes.is.null,notes.not.like."[USDA MARS %")', order: 'bid_date.desc,id.desc', limit: '250' },
  ] as Record<string, string>[]),
  // GL-3b capability probe: one indexed read of at most one row, whose contents are not used.
  grain_contract_audit: (farm) => ({ select: 'id', farm_id: `eq.${farm.id}`, limit: '1' }),
  grain_settlements: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'id.asc', limit: '1000' }),
  grain_settlement_payments: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'id.asc', limit: '1000' }),
  // LD-1: newest first and bounded, and its own capability probe -- the table's absence is the one
  // truthful signal that the Loads tab cannot save anything.
  // LD-2 adds a second, narrower read for the "from loads" harvest figure. Both shapes are listed
  // rather than the table being claimed by name: matching by name would let any future grain_loads
  // query pass unexamined, which is the mock defect LD-1 recorded against `equipment`.
  grain_loads: (farm) => ([
    { select: '*', farm_id: `eq.${farm.id}`, order: 'id.asc', limit: '1000' },
    { select: '*', farm_id: `eq.${farm.id}`, order: 'load_date.desc,created_at.desc,id.desc', limit: '500' },
    { select: '*', farm_id: `eq.${farm.id}`, effect_harvest: 'eq.true', voided_at: 'is.null', order: 'id.asc', limit: '1000' },
    // LD-2's capability probe: it has to name a column the migration adds, because select('*') on
    // this table succeeds against an LD-1 database and tells the client nothing.
    { select: 'id,effect_harvest', farm_id: `eq.${farm.id}`, limit: '1' },
  ] as Record<string, string>[]),


  grain_elevator_costs: (farm) => ({ select: '*', farm_id: 'eq.' + farm.id, order: 'elevator_key.asc', limit: '1000' }),
  usda_report_dates: () => ({ select: '*', order: 'report_date.asc,id.asc' }),
  usda_market_reports: () => ({ select: '*', order: 'report_id.asc' }),
  marketing_alert_rules: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'crop_year.asc,commodity_id.asc,created_at.asc,id.asc' }),
  firm_offers: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'id.asc', limit: '1000' }),
  grain_alert_settings: (farm) => ({ select: 'farm_id,alert_emails,updated_at,recipient_owner_id,recipient_access_epoch', farm_id: `eq.${farm.id}` }),
  grain_sale_limits: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'crop_year.asc,commodity_id.asc,id.asc' }),
  grain_carry_settings: (farm) => ({ select: '*', farm_id: `eq.${farm.id}` }),
  grain_carry_grids: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'production_estimate_id.asc' }),
}
const profitabilityReadQueries: Record<string, (farm: FarmFixture) => Record<string, string>> = {
  crop_budgets: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'crop_year.asc,commodity_id.asc,id.asc' }),
  budget_cost_lines: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'budget_id.asc,sort_order.asc' }),
  profitability_matrix_steps: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'budget_id.asc,axis.asc,step_order.asc' }),
  budget_field_allocations: (farm) => ({ select: '*', farm_id: `eq.${farm.id}`, order: 'budget_id.asc,crop_assignment_id.asc' }),
  equipment: (farm) => ({ select: 'id,farm_id,name,status', farm_id: `eq.${farm.id}`, order: 'name.asc,id.asc' }),
}
// GL-3b: what the browser actually asked the server to change, so a journey can prove the payload
// rather than only the screen. Cleared by the test that reads it.
const contractRepairCalls: Array<{ rpc: string; body: Record<string, unknown> }> = []
// LD-1: what the browser actually asked the server to record, so a journey can prove the payload --
// in particular that it sends no commodity and no crop year, because the origin decides both.
const loadRecordCalls: Array<{ rpc: string; body: Record<string, unknown> }> = []
const settlementRecordCalls: Array<{ rpc: string; body: Record<string, unknown> }> = []
const elevatorCostCalls: Array<Record<string, unknown>> = []
const staleElevatorCostCalls: Array<Record<string, unknown>> = []
let elevatorCostRevision = 0

function grainRows(table: string, farm: FarmFixture) {
  if (table === 'production_estimates') return [{ id: '00000000-0000-4000-8000-000000000051', farm_id: farm.id, crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null, planted_acres: 80, aph_yield: 190, expected_bushels: 15_200, actual_bushels: null, drives_math: 'projected', notes: null, created_at: now, updated_at: now }]
  return table === 'grain_alert_settings' || table === 'grain_carry_settings' ? null : []
}

async function fulfillJson(route: Route, body: unknown) {
  await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) })
}

function bearerUserId(request: Request): string | null {
  const bearer = /^Bearer ([^.]+\.([^.]+)\.[^.]+)$/i.exec(request.headers().authorization ?? '')
  if (!bearer) return null
  try { const payload = JSON.parse(Buffer.from(bearer[2]!, 'base64url').toString('utf8')) as { sub?: unknown; aud?: unknown }; return payload.aud === 'authenticated' && typeof payload.sub === 'string' ? payload.sub : null } catch { return null }
}

async function mockSupabase(page: Page, accessible = farms, notifications: unknown[] = [], emptyUnknownReads = false, accessEpoch = 1, profile = ownerProfile, activeUser: string | (() => string) = userId, removedFarmEpochs: Readonly<Record<string, Readonly<Record<string, number>>>> = {}, moduleRows: Partial<Record<string, unknown[]>> = {}) {
  const unexpected: string[] = []
  elevatorCostCalls.length = 0
  staleElevatorCostCalls.length = 0
  elevatorCostRevision = 0
  // GL-1: a saved market region lives only for the test that saved it.
  for (const key of Object.keys(farmRegions)) delete farmRegions[key]
  farmPatches.length = 0
  await page.route('https://*.supabase.co/**', async (route) => {
    const url = new URL(route.request().url())
    const rest = url.pathname.match(/^\/rest\/v1\/([^/]+)$/)?.[1]
    const activeUserId = typeof activeUser === 'function' ? activeUser() : activeUser
    const rejectShape = async (label: string) => { unexpected.push(`INVALID ${label}`); await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: `Invalid mocked ${label}` }) }) }
    if (rest === 'farms') {
      // GL-1: the Farm settings page saves the market region with an update fenced on the row's updated_at (like the privacy toggle).
      if (route.request().method() === 'PATCH') {
        const farm = requestedFarm(url); const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>
        if (!exactQuery(url, { id: `eq.${farm.id}`, updated_at: `eq.${now}`, select: '*' }) || Object.keys(body).join() !== 'market_region' || !route.request().headers()['x-farm-rx-expected-user-id']) { await rejectShape('farms patch'); return }
        farmPatches.push(body)
        farmRegions[farm.id] = typeof body.market_region === 'string' ? body.market_region : null
        await fulfillJson(route, { ...farmRow(farm, profile.namedRep, farmRegions[farm.id]), updated_at: '2026-07-15T12:30:00.000Z' })
        return
      }
      if (route.request().method() !== 'GET') { await rejectShape('farms method'); return }
      if (url.searchParams.has('id')) { const farm = requestedFarm(url); if (!exactQuery(url, { select: '*', id: `eq.${farm.id}` })) { await rejectShape('farms selected query'); return }; await fulfillJson(route, farmRow(farm, profile.namedRep, farmRegions[farm.id] ?? null)) }
      else { if (!exactQuery(url, { select: '*', order: 'name.asc,id.asc' })) { await rejectShape('farms list query'); return }; await fulfillJson(route, accessible.map((farm) => farmRow(farm, profile.namedRep, farmRegions[farm.id] ?? null))) }
      return
    }
    if (rest === 'farm_memberships' && url.searchParams.get('select') === 'user_id') {
      const farm = requestedFarm(url)
      if (route.request().method() !== 'GET' || !exactQuery(url, { select: 'user_id', farm_id: 'eq.' + farm.id, role: 'eq.owner', status: 'eq.active', order: 'user_id.asc', limit: '1' })) {
        await rejectShape('grain alert owner query')
        return
      }
      await fulfillJson(route, [{ user_id: activeUserId }])
      return
    }
    if (rest === 'farm_memberships' && url.searchParams.get('select') === 'role') { const farm = requestedFarm(url); if (route.request().method() !== 'GET' || !exactQuery(url, { select: 'role', farm_id: `eq.${farm.id}`, user_id: `eq.${activeUserId}` })) { await rejectShape('farm_memberships viewer query'); return }; await fulfillJson(route, profile.memberRole === null ? null : { role: profile.memberRole }); return }
    if (rest === 'farm_memberships') { const farm = requestedFarm(url); if (route.request().method() !== 'GET' || !exactQuery(url, { select: 'farm_id,user_id,role,status,can_view_financials', farm_id: `eq.${farm.id}`, user_id: `eq.${activeUserId}` })) { await rejectShape('farm_memberships query'); return }; await fulfillJson(route, membershipRow(farm, activeUserId, profile)); return }
    if (rest === 'farm_rep_access') { const farm = requestedFarm(url); if (route.request().method() !== 'GET' || !exactQuery(url, { select: 'farm_id,rep_user_id,enabled,revoked_at', farm_id: `eq.${farm.id}`, rep_user_id: `eq.${activeUserId}` })) { await rejectShape('farm_rep_access query'); return }; await fulfillJson(route, profile.namedRep ? { farm_id: farm.id, rep_user_id: activeUserId, enabled: true, revoked_at: null } : null); return }
    if (emptyUnknownReads && rest && Object.hasOwn(programsSharedShapes, rest) && route.request().method() === 'GET' && exactQuery(url, programsSharedShapes[rest]!(requestedFarm(url)))) { await fulfillJson(route, []); return }
    if (emptyUnknownReads && rest && Object.hasOwn(programsReadQueries, rest)) { const farm = requestedFarm(url); if (route.request().method() !== 'GET' || !exactQuery(url, programsReadQueries[rest]!(farm))) { await rejectShape(`${rest} query`); return }; await fulfillJson(route, moduleRows[rest] ?? []); return }
    if (rest && Object.hasOwn(fieldsReadQueries, rest)) { const farm = requestedFarm(url); if (route.request().method() !== 'GET' || !exactQuery(url, fieldsReadQueries[rest]!(farm))) { await rejectShape(`${rest} query`); return }; const rows = moduleRows[rest] ?? rowsFor(rest, farm); await fulfillJson(route, rest === 'commodities' ? rows : rows.filter(row => (row as { farm_id: string }).farm_id === farm.id)); return }
    // LD-1: the farm's trucks, read only while the Loads form is open -- never as part of the grain
    // workspace, because Today serves its front door from that load and a named rep's Today must make
    // no equipment read at all. Matched by exact shape rather than by table name: Equipment and
    // Profitability read this table too, so it has to sit ahead of the handler that claims it by name.
    if (rest === 'equipment' && route.request().method() === 'GET' && exactQuery(url, { select: 'id,name', farm_id: `eq.${requestedFarm(url).id}`, category: 'eq.truck', status: 'eq.active', order: 'name.asc,id.asc' })) { await fulfillJson(route, moduleRows.load_trucks ?? []); return }
    if (rest && Object.hasOwn(equipmentReadQueries, rest)) {
      const farm = requestedFarm(url)
      // Profitability reads equipment names through a narrower exact shape than the Equipment workspace.
      const profitabilityEquipment = rest === 'equipment' && exactQuery(url, { select: 'id,farm_id,name,status', farm_id: `eq.${farm.id}`, order: 'name.asc,id.asc' })
      if (route.request().method() !== 'GET' || !(profitabilityEquipment || exactQuery(url, equipmentReadQueries[rest]!(farm)))) { await rejectShape(`${rest} query`); return }
      await fulfillJson(route, moduleRows[rest] ?? []); return
    }
    if (rest === 'notifications') { if (route.request().method() !== 'GET' || !exactQuery(url, { select: '*', order: 'created_at.desc,id.desc' })) { await rejectShape('notifications query'); return }; await fulfillJson(route, notifications); return }
    if (url.pathname === '/rest/v1/rpc/save_grain_elevator_cost') {
      let body: unknown = null; try { body = route.request().postDataJSON() } catch { /* rejected below */ }
      const value = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null
      const expected = ['p_cost_per_bushel','p_elevator_key','p_expected_updated_at','p_farm_id'].sort()
      if (route.request().method() !== 'POST' || !value || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(expected) ||
          typeof value.p_farm_id !== 'string' || !accessible.some(farm => farm.id === value.p_farm_id) ||
          typeof value.p_elevator_key !== 'string' || value.p_elevator_key !== value.p_elevator_key.trim().toLowerCase().replace(/ +/g, ' ') ||
          (value.p_cost_per_bushel !== null && (typeof value.p_cost_per_bushel !== 'number' || !Number.isFinite(value.p_cost_per_bushel) || value.p_cost_per_bushel < 0)) ||
          (value.p_expected_updated_at !== null && typeof value.p_expected_updated_at !== 'string')) {
        await rejectShape('save_grain_elevator_cost body'); return
      }
      const rows = moduleRows.grain_elevator_costs ?? []
      const existing = rows.find(row => (row as { farm_id?: unknown; elevator_key?: unknown }).farm_id === value.p_farm_id &&
        (row as { elevator_key?: unknown }).elevator_key === value.p_elevator_key) as Record<string, unknown> | undefined
      if ((existing?.updated_at ?? null) !== value.p_expected_updated_at) {
        staleElevatorCostCalls.push({ ...value })
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'PT409', message: 'FARM_RX_ELEVATOR_COST_CHANGED' }) })
        return
      }
      elevatorCostCalls.push({ ...value })
      const saved = { farm_id: value.p_farm_id, elevator_key: value.p_elevator_key, cost_per_bushel: value.p_cost_per_bushel, updated_at: new Date(Date.parse(now) + (++elevatorCostRevision * 60_000)).toISOString() }
      if (existing) Object.assign(existing, saved)
      else rows.push(saved)
      moduleRows.grain_elevator_costs = rows
      await fulfillJson(route, saved); return
    }
    if (url.pathname === '/rest/v1/rpc/get_current_farm_access_epochs') {
      let body: unknown = null; try { body = route.request().postDataJSON() } catch { /* rejected below */ }
      if (route.request().method() !== 'POST' || !body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body as Record<string, unknown>).length !== 0) { await rejectShape('get_current_farm_access_epochs body'); return }
      await fulfillJson(route, accessible.map((farm) => ({ farm_id: farm.id, access_epoch: accessEpoch })))
      return
    }
    if (url.pathname === '/rest/v1/rpc/get_removed_farm_access_epoch') {
      let body: unknown = null; try { body = route.request().postDataJSON() } catch { /* rejected below */ }
      const value = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null
      const targetFarmId = value?.target_farm_id
      const callerId = bearerUserId(route.request())
      const callerEpochs = callerId && Object.hasOwn(removedFarmEpochs, callerId) ? removedFarmEpochs[callerId] : undefined
      const removedEpoch = typeof targetFarmId === 'string' && callerEpochs ? callerEpochs[targetFarmId] : undefined
      if (route.request().method() !== 'POST' || !value || Object.keys(value).length !== 1 || typeof targetFarmId !== 'string' || !farms.some((farm) => farm.id === targetFarmId) || accessible.some((farm) => farm.id === targetFarmId) || !callerId || !callerEpochs || !Object.hasOwn(callerEpochs, targetFarmId) || typeof removedEpoch !== 'number' || !Number.isSafeInteger(removedEpoch) || removedEpoch < 1) { await rejectShape('get_removed_farm_access_epoch body'); return }
      await fulfillJson(route, [{ farm_id: targetFarmId, access_epoch: removedEpoch }])
      return
    }
    if (['can_access_farm', 'is_active_farm_member', 'can_edit_farm', 'can_manage_farm', 'can_read_private_financials', 'has_explicit_rep_access'].some((name) => url.pathname === `/rest/v1/rpc/${name}`)) {
      let body: unknown = null; try { body = route.request().postDataJSON() } catch { /* rejected below */ }
      const value = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null
      if (route.request().method() !== 'POST' || !value || Object.keys(value).length !== 1 || !accessible.some((farm) => farm.id === value.target_farm_id)) { await rejectShape(`${url.pathname} body`); return }
      const helper = url.pathname.split('/').at(-1)
      const activeMember = profile.memberRole !== null
      const canEdit = activeMember && profile.memberRole !== 'read_only'
      const canManage = activeMember && (profile.memberRole === 'owner' || profile.memberRole === 'manager')
      const canReadPrivate = profile.namedRep || activeMember && (profile.memberRole === 'owner' || profile.memberRole === 'manager' || profile.canViewFinancials)
      const answers: Record<string, boolean> = { can_access_farm: activeMember || profile.namedRep, is_active_farm_member: activeMember, can_edit_farm: canEdit, can_manage_farm: canManage, can_read_private_financials: canReadPrivate, has_explicit_rep_access: profile.namedRep }
      await fulfillJson(route, answers[helper!] ?? false); return
    }
    if (['program_due_generation_status', 'service_due_generation_status'].some((name) => url.pathname === `/rest/v1/rpc/${name}`)) { const value = route.request().postDataJSON() as Record<string, unknown>; if (route.request().method() !== 'POST' || Object.keys(value).length !== 1 || !accessible.some((farm) => farm.id === value.p_farm_id)) { await rejectShape('due status body'); return }; await fulfillJson(route, { has_due: false, task_needed: false, notification_needed: false, local_date: '2026-07-12' }); return }
    if (['generate_due_program_items_v2', 'generate_due_service_tasks_v2'].some((name) => url.pathname === `/rest/v1/rpc/${name}`)) throw new Error(`False due preflight unexpectedly called ${url.pathname}`)
    // GL-2 repair: the newest bid per commodity, fetched exactly rather than hoped for inside a cap.
    // Row-level security applies to it, so the mock answers only for a farm this member can reach and
    // serves the same rows the windowed reads do; the merge de-duplicates them by id.
    if (url.pathname === '/rest/v1/rpc/latest_cash_bids_per_commodity') { let body: unknown = null; try { body = route.request().postDataJSON() } catch { /* rejected below */ }; const value = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null; if (route.request().method() !== 'POST' || !value || Object.keys(value).length !== 1 || typeof value.p_farm_id !== 'string' || !accessible.some((farm) => farm.id === value.p_farm_id)) { await rejectShape('latest_cash_bids_per_commodity body'); return }; const perCommodityFarm = accessible.find((item) => item.id === value.p_farm_id)!; await fulfillJson(route, moduleRows.cash_bids ?? grainRows('cash_bids', perCommodityFarm)); return }
    if (url.pathname === '/rest/v1/rpc/edit_grain_contract' || url.pathname === '/rest/v1/rpc/delete_grain_contract') {
      let body: unknown = null; try { body = route.request().postDataJSON() } catch { /* rejected below */ }
      const value = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null
      if (route.request().method() !== 'POST' || !value || typeof value.p_farm_id !== 'string' || typeof value.p_contract_id !== 'string' || typeof value.p_reason !== 'string') { await rejectShape(`${url.pathname.split('/').pop()} body`); return }
      contractRepairCalls.push({ rpc: url.pathname.split('/').pop()!, body: value })
      await fulfillJson(route, url.pathname.endsWith('edit_grain_contract') ? { id: value.p_contract_id } : { deleted: true, reopened_firm_offer_id: null, already_deleted: false }); return
    }
    // LD-5: a hand-entered bin movement. Recorded with the load calls so a journey can read exactly
    // what the browser sent, and applied to the declared lots the way append_bin_movement applies it,
    // so the next bin_lots read agrees with the database rather than with the browser.
    if (url.pathname === '/rest/v1/rpc/append_bin_movement') {
      let body: unknown = null; try { body = route.request().postDataJSON() } catch { /* rejected below */ }
      const value = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null
      const movement = value?.p_transaction as Record<string, unknown> | undefined
      if (route.request().method() !== 'POST' || !value || typeof value.p_farm_id !== 'string' || !movement || typeof movement !== 'object') { await rejectShape('append_bin_movement body'); return }
      loadRecordCalls.push({ rpc: 'append_bin_movement', body: value })
      const declaredLots = moduleRows.bin_lots as Record<string, unknown>[] | undefined
      if (declaredLots && typeof movement.crop_year === 'number') {
        const signed = movement.direction === 'in' ? Number(movement.bushels) : -Number(movement.bushels)
        const lot = declaredLots.find((row) => row.grain_bin_id === movement.grain_bin_id && row.commodity_id === movement.commodity_id && row.crop_year === movement.crop_year)
        if (lot) lot.bushels = Number(lot.bushels) + signed
        else declaredLots.push({ grain_bin_id: movement.grain_bin_id, commodity_id: movement.commodity_id, crop_year: movement.crop_year, bushels: signed })
      }
      await fulfillJson(route, { ...movement, farm_id: value.p_farm_id, grain_load_id: null, created_at: now }); return
    }
    if (url.pathname === '/rest/v1/rpc/save_grain_load' || url.pathname === '/rest/v1/rpc/void_grain_load') {
      let body: unknown = null; try { body = route.request().postDataJSON() } catch { /* rejected below */ }
      const value = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null
      if (route.request().method() !== 'POST' || !value || typeof value.p_farm_id !== 'string') { await rejectShape(`${url.pathname.split('/').pop()} body`); return }
      loadRecordCalls.push({ rpc: url.pathname.split('/').pop()!, body: value })
      if (url.pathname.endsWith('save_grain_load')) {
        const draft = value.p_load as Record<string, unknown>
        // The server derives the lot; the fixture answers with one the browser never sent.
        // LD-4: a confirmed bin-out really does take those bushels out of that lot, so a fixture
        // that declares lots has to reflect it -- otherwise the next read hands the form balances
        // the database would not agree with, and a test could pass against a bin that never empties.
        const declaredLots = moduleRows.bin_lots as Record<string, unknown>[] | undefined
        let savedYear = typeof draft.crop_year === 'number' ? draft.crop_year : 2026
        if (declaredLots && draft.origin_kind === 'bin' && draft.effect_bin_out) {
          const candidates = declaredLots.filter((lot) => lot.grain_bin_id === draft.origin_grain_bin_id && Number(lot.bushels) > 0)
          const target = typeof draft.crop_year === 'number'
            ? candidates.find((lot) => lot.crop_year === draft.crop_year)
            : (candidates.length === 1 ? candidates[0] : undefined)
          if (target) { savedYear = target.crop_year as number; target.bushels = Number(target.bushels) - Number(draft.net_bushels) }
        }
        const saved = { id: draft.id, farm_id: value.p_farm_id, load_date: draft.load_date, truck_equipment_id: draft.truck_equipment_id ?? null, truck_name: draft.truck_name ?? null, origin_kind: draft.origin_kind, origin_grain_bin_id: draft.origin_grain_bin_id ?? null, origin_crop_assignment_id: draft.origin_crop_assignment_id ?? null, destination_kind: draft.destination_kind, destination_buyer: draft.destination_buyer ?? null, destination_grain_contract_id: draft.destination_grain_contract_id ?? null, destination_grain_bin_id: draft.destination_grain_bin_id ?? null, commodity_id: commodityId, crop_year: savedYear, gross_lbs: draft.gross_lbs ?? null, tare_lbs: draft.tare_lbs ?? null, net_bushels: draft.net_bushels, moisture_pct: draft.moisture_pct ?? null, ticket_number: draft.ticket_number ?? null, photo_path: null, notes: draft.notes ?? null, voided_at: null, void_reason: null, created_at: now, updated_at: now }
        await fulfillJson(route, saved); return
      }
      // LD-4 repair: the void fixture answers like void_grain_load, which it did not. It used to
      // return `voided` for moduleRows.grain_loads[0] whatever load id was asked for, always with
      // an empty blocked_by -- so no journey could reach the BLOCKED branch at all, and the round
      // that repaired the blocked path's lot refresh had no browser coverage for it. Fifth and last
      // stand-in on this tranche found disagreeing with the server.
      {
        const loads = (moduleRows.grain_loads ?? []) as Record<string, unknown>[]
        const target = loads.find((row) => row.id === value.p_load_id)
        // The farm fence, which the server raises and section 10j asserts against the real function.
        if (!target) { await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'that load does not belong to this farm', code: 'P0001', details: null, hint: null }) }); return }
        // A blocked void changes NOTHING -- not the ledger, not the lots. Declared by the fixture
        // rather than re-derived here: simulating the server's blocking rule would be a fourth
        // evaluator of it, which is the mistake this tranche keeps paying for.
        const blockers = (moduleRows.void_blocked_by ?? []) as Record<string, unknown>[]
        if (blockers.length) { await fulfillJson(route, { status: 'blocked', load: target, blocked_by: blockers }); return }
        // A successful void puts the bushels back, so a fixture that declares lots has to reflect
        // it -- the same reason the save decrements them.
        const declaredLots = moduleRows.bin_lots as Record<string, unknown>[] | undefined
        if (declaredLots && target.origin_kind === 'bin' && target.effect_bin_out) {
          const restored = declaredLots.find((lot) => lot.grain_bin_id === target.origin_grain_bin_id && lot.crop_year === target.crop_year)
          if (restored) restored.bushels = Number(restored.bushels) + Number(target.net_bushels)
        }
        target.voided_at = now; target.void_reason = value.p_reason as string
        await fulfillJson(route, { status: 'voided', load: target, blocked_by: [] }); return
      }
    }
    if (url.pathname === '/rest/v1/rpc/save_grain_settlement' || url.pathname === '/rest/v1/rpc/save_grain_settlement_payment') {
      let body: unknown = null; try { body = route.request().postDataJSON() } catch { /* rejected below */ }
      const value = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null
      const isSettlement = url.pathname.endsWith('save_grain_settlement')
      const key = isSettlement ? 'p_settlement' : 'p_payment'
      const row = value?.[key] && typeof value[key] === 'object' && !Array.isArray(value[key]) ? value[key] as Record<string, unknown> : null
      if (route.request().method() !== 'POST' || !value || value.p_farm_id !== farmA || !row || typeof row.id !== 'string') { await rejectShape(`${url.pathname.split('/').pop()} body`); return }
      settlementRecordCalls.push({ rpc: url.pathname.split('/').pop()!, body: value })
      if (isSettlement) {
        const expected = ['checkoff_cents','discounts_cents','dry_bushels','grain_contract_delivery_id','grain_load_id','id','note','paid_bushels','payment_due_on','price_dollars_per_bu','settled_on','wet_bushels'].sort()
        if (JSON.stringify(Object.keys(row).sort()) !== JSON.stringify(expected) || row.grain_load_id !== null || typeof row.grain_contract_delivery_id !== 'string') { await rejectShape('save_grain_settlement payload'); return }
        const gross = Math.round(Number(row.paid_bushels) * Number(row.price_dollars_per_bu) * 100)
        const saved = { ...row, farm_id: value.p_farm_id, gross_cents: gross, shrink_bushels: Number(row.wet_bushels) - Number(row.dry_bushels), net_cents: gross - Number(row.checkoff_cents) - Number(row.discounts_cents), created_at: now }
        const rows = (moduleRows.grain_settlements ?? []) as Record<string, unknown>[]; rows.push(saved); moduleRows.grain_settlements = rows
        await new Promise((resolve) => setTimeout(resolve, 120))
        await fulfillJson(route, saved); return
      }
      const expected = ['amount_cents','grain_settlement_id','id','note','paid_on','payment_kind'].sort()
      if (JSON.stringify(Object.keys(row).sort()) !== JSON.stringify(expected)) { await rejectShape('save_grain_settlement_payment payload'); return }
      const saved = { ...row, farm_id: value.p_farm_id, created_at: now }
      const rows = (moduleRows.grain_settlement_payments ?? []) as Record<string, unknown>[]; rows.push(saved); moduleRows.grain_settlement_payments = rows
      await fulfillJson(route, saved); return
    }
    // LD-4: the capability probe asking whether public.bin_lots is installed. Declared by shape
    // rather than matched by name, so a future call with a different body is still rejected.
    // LD-4: the capability probe uses the nil bin id and reads nothing. The lot picker calls the
    // same function with a real bin id, and the rows it gets back are the fixture's own -- NOT
    // derived from bin_transactions here, because deriving them in the mock would make the test
    // agree with the browser by construction and prove nothing about the repair.
    if (url.pathname === '/rest/v1/rpc/bin_lots') { let body: unknown = null; try { body = route.request().postDataJSON() } catch { /* rejected below */ }; const value = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null; if (route.request().method() !== 'POST' || !value || Object.keys(value).length !== 2 || typeof value.p_farm_id !== 'string' || typeof value.p_grain_bin_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(value.p_grain_bin_id)) { await rejectShape('bin_lots body'); return }; if (value.p_grain_bin_id === '00000000-0000-0000-0000-000000000000') { await fulfillJson(route, []); return }; const declared = (moduleRows.bin_lots ?? (moduleRows.bin_inventory ?? []).map((entry) => entry as Record<string, unknown>)) as Record<string, unknown>[]; await fulfillJson(route, declared.filter((lot) => lot.grain_bin_id === value.p_grain_bin_id).map((lot) => ({ commodity_id: lot.commodity_id, crop_year: lot.crop_year, bushels: lot.bushels }))); return }
    if (url.pathname === '/rest/v1/rpc/operational_integrity_capability_probe') { let body: unknown = null; try { body = route.request().postDataJSON() } catch { /* rejected below */ }; const value = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null; if (route.request().method() !== 'POST' || !value || Object.keys(value).length !== 1 || typeof value.p_farm_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(value.p_farm_id)) { await rejectShape('operational_integrity_capability_probe body'); return }; await fulfillJson(route, true); return }
    if (url.pathname === '/rest/v1/rpc/generate_due_service_tasks' || url.pathname === '/rest/v1/rpc/generate_due_program_items') throw new Error(`False due preflight unexpectedly called legacy ${url.pathname}`)
    if (url.pathname === '/auth/v1/user') { await fulfillJson(route, session(activeUserId).user); return }
    if (url.pathname === '/auth/v1/logout') { await fulfillJson(route, {}); return }
    if (rest && Object.hasOwn(grainReadQueries, rest)) { const farm = requestedFarm(url); const expected = grainReadQueries[rest]!(farm); const shapes = Array.isArray(expected) ? expected : [expected]; if (route.request().method() !== 'GET' || !shapes.some((shape) => exactQuery(url, shape))) { await rejectShape(`${rest} query`); return }; const rows = moduleRows[rest] ?? grainRows(rest, farm); await fulfillJson(route, rest === 'grain_elevator_costs' ? rows.filter(row => (row as { farm_id?: unknown }).farm_id === farm.id) : rows); return }
    // The profitability workspace load probes for the U of I badge column when the farm has no cost lines (an undefined column answers 42703 live); the mock's schema has it.
    if (emptyUnknownReads && rest === 'budget_cost_lines' && route.request().method() === 'GET' && exactQuery(url, { select: 'university_default_amount', farm_id: `eq.${requestedFarm(url).id}`, limit: '1' })) { await fulfillJson(route, []); return }
    // Today can request an owner's two budget tables even in the strict sign-in and farm-switch fixtures.
    const todayBudget = (rest === 'crop_budgets' || rest === 'budget_cost_lines') && profile.memberRole === 'owner'
      && accessible.some(farm => farm.id === requestedFarm(url).id) && ['/', '/today'].includes(new URL(page.url()).pathname)
    if ((emptyUnknownReads || todayBudget) && rest && Object.hasOwn(profitabilityReadQueries, rest)) { const farm = requestedFarm(url); if (route.request().method() !== 'GET' || !exactQuery(url, profitabilityReadQueries[rest]!(farm))) { await rejectShape(`${rest} query`); return }; await fulfillJson(route, moduleRows[rest] ?? []); return }
    unexpected.push(`${route.request().method()} ${url.pathname}`)
    await route.abort('blockedbyclient')
  })
  return unexpected
}

test.beforeEach(async ({ page }) => {
  await page.route('https://*.supabase.co/**', async (route) => route.abort('blockedbyclient'))
})

test('built login route is usable and does not require a live data request', async ({ page }) => {
  const liveRequests: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('.supabase.co/')) liveRequests.push(request.url())
  })
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Farm Rx' })).toBeVisible()
  await expect(page.getByLabel('Email address')).toBeVisible()
  await expect(page.getByLabel('Password')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  expect(liveRequests).toEqual([])
})

test('password recovery fails closed after a page refresh or missing current-link event', async ({ page }) => {
  await page.goto('/update-password')
  await expect(page.getByRole('alert')).toContainText('interrupted when the page closed or refreshed')
  await expect(page.getByText('Request a fresh link or contact your Crop RX representative.')).toBeVisible()
  if (process.env.VITE_PASSWORD_EMAIL_DELIVERY_ENABLED === 'true') {
    await page.getByRole('link', { name: 'Request a new link' }).click()
    await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible()
  } else {
    await expect(page.getByRole('link', { name: 'Request a new link' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Return to sign in' })).toHaveAttribute('href', 'http://127.0.0.1:4173/login')
  }
})

test('the dedicated recovery origin is outside an installed main-app worker scope', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'One real cross-origin service-worker boundary is sufficient.')
  await page.goto('/login')
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) await new Promise<void>((resolve) => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }))
  })
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)

  await page.goto('http://recovery.localhost:4173/update-password')
  await expect(page.getByRole('alert')).toContainText('interrupted when the page closed or refreshed')
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(false)
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0)

  const exitLink = page.getByRole('link', { name: process.env.VITE_PASSWORD_EMAIL_DELIVERY_ENABLED === 'true' ? 'Request a new link' : 'Return to sign in' })
  const expectedExitUrl = process.env.VITE_PASSWORD_EMAIL_DELIVERY_ENABLED === 'true'
    ? 'http://127.0.0.1:4173/login?forgotPassword=1'
    : 'http://127.0.0.1:4173/login'
  await expect(exitLink).toHaveAttribute('href', expectedExitUrl)
  await exitLink.click()
  await expect(page).toHaveURL(expectedExitUrl)
  if (process.env.VITE_PASSWORD_EMAIL_DELIVERY_ENABLED === 'true') {
    await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible()
  }

  await page.goto('http://recovery.localhost:4173/login')
  await expect(page).toHaveURL('http://127.0.0.1:4173/login')
})

test('requesting a new link survives recovery-origin handoff with an ordinary session', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'One real cross-origin session boundary is sufficient.')
  test.skip(process.env.VITE_PASSWORD_EMAIL_DELIVERY_ENABLED !== 'true', 'This journey requires the guarded email-delivery configuration.')
  const unexpected = await mockSupabase(page)
  await page.goto('/login')
  const ordinarySession = session()
  await page.evaluate(({ sessionKey, intentKey, value, intent }) => {
    localStorage.setItem(intentKey, JSON.stringify(intent))
    localStorage.setItem(sessionKey, JSON.stringify(value))
  }, {
    sessionKey: `farm-rx-auth:${projectRef}`,
    intentKey: `farm-rx-auth-intent:v1:${projectRef}`,
    value: ordinarySession,
    intent: { version: 1, nonce: 'recovery-retry-existing-session', phase: 'accepted', userId, sessionLineage: `session-${userId}`, startedAtMs: Date.now() },
  })

  await page.goto('http://recovery.localhost:4173/update-password')
  await page.getByRole('link', { name: 'Request a new link' }).click()
  await expect(page).toHaveURL('http://127.0.0.1:4173/login?forgotPassword=1')
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible()
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.user?.id, `farm-rx-auth:${projectRef}`)).toBe(userId)
  expect(unexpected).toEqual([])
})


async function mockRecoveryAuth(page: Page) {
  const recovery = session()
  let passwordUpdates = 0
  const unexpected: string[] = []
  await page.unroute('https://*.supabase.co/**')
  await page.route('https://*.supabase.co/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PUT,OPTIONS' } })
      return
    }
    if (url.pathname === '/auth/v1/user' && ['GET', 'PUT'].includes(request.method())) {
      if (request.method() === 'PUT') passwordUpdates += 1
      await fulfillJson(route, recovery.user)
      return
    }
    if (url.pathname === '/auth/v1/logout') { await fulfillJson(route, {}); return }
    unexpected.push(`${request.method()} ${url.pathname}`)
    await route.abort('blockedbyclient')
  })
  const fragment = new URLSearchParams({
    access_token: recovery.access_token,
    refresh_token: recovery.refresh_token,
    expires_at: String(recovery.expires_at),
    expires_in: String(recovery.expires_in),
    token_type: recovery.token_type,
    type: 'recovery',
  })
  await page.goto(`http://recovery.localhost:4173/update-password#${fragment}`)
  await expect(page.getByRole('textbox', { name: 'New password', exact: true })).toBeVisible()
  return { unexpected, passwordUpdates: () => passwordUpdates }
}

test('recovery cancellation returns to the canonical app origin', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'One real cross-origin recovery cancellation is sufficient.')
  const cancelled = await mockRecoveryAuth(page)
  await page.getByRole('button', { name: 'Cancel and return to sign in' }).click()
  await expect(page).toHaveURL('http://127.0.0.1:4173/login')
  expect(cancelled.passwordUpdates()).toBe(0)
  expect(cancelled.unexpected).toEqual([])
})

test('successful recovery returns to the canonical app origin', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'One real cross-origin recovery completion is sufficient.')
  const completed = await mockRecoveryAuth(page)
  await page.getByRole('textbox', { name: 'New password', exact: true }).fill('A secure recovery passphrase 2027!')
  await page.getByRole('textbox', { name: 'Confirm new password', exact: true }).fill('A secure recovery passphrase 2027!')
  await page.getByRole('button', { name: 'Update password' }).click()
  await expect(page).toHaveURL('http://127.0.0.1:4173/login')
  await expect(page.getByLabel('Email address')).toBeVisible()
  expect(completed.passwordUpdates()).toBe(1)
  expect(completed.unexpected).toEqual([])
})

test('successful recovery with a local cleanup warning still returns automatically', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'One real terminal warning handoff is sufficient.')
  const completed = await mockRecoveryAuth(page)
  await page.evaluate(() => {
    const originalRemoveItem = Storage.prototype.removeItem
    let failedRecoveryFenceCleanup = false
    Storage.prototype.removeItem = function removeItem(key: string) {
      if (!failedRecoveryFenceCleanup && key.includes('farm-rx-password-recovery:v2:')) {
        failedRecoveryFenceCleanup = true
        throw new Error('controlled recovery-fence cleanup warning')
      }
      originalRemoveItem.call(this, key)
    }
  })
  await page.getByRole('textbox', { name: 'New password', exact: true }).fill('A secure recovery passphrase 2027!')
  await page.getByRole('textbox', { name: 'Confirm new password', exact: true }).fill('A secure recovery passphrase 2027!')
  await page.getByRole('button', { name: 'Update password' }).click()
  await expect(page).toHaveURL('http://127.0.0.1:4173/login')
  await expect(page.getByLabel('Email address')).toBeVisible()
  expect(completed.passwordUpdates()).toBe(1)
  expect(completed.unexpected).toEqual([])
})

test('completed recovery clears an older canonical session before route adoption', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'One real cross-origin session cleanup is sufficient.')
  await page.goto('/login')
  const authSessionKey = `farm-rx-auth:${projectRef}`
  await page.evaluate(({ sessionKey, intentKey, cleanupKey, value, intent, cleanup }) => {
    localStorage.setItem(intentKey, JSON.stringify(intent))
    localStorage.setItem(sessionKey, JSON.stringify(value))
    localStorage.setItem(cleanupKey, JSON.stringify(cleanup))
  }, {
    sessionKey: authSessionKey,
    intentKey: `farm-rx-auth-intent:v1:${projectRef}`,
    cleanupKey: `farm-rx-password-recovery-cleanup:v1:${projectRef}`,
    value: session(),
    intent: { version: 1, nonce: 'pre-recovery-ordinary-session', phase: 'accepted', userId, sessionLineage: `session-${userId}`, startedAtMs: Date.now() },
    cleanup: { version: 1, requestId: 'playwright-recovery-request', email: 'farmer@example.test', sessionLineage: `session-${userId}`, requestedAtMs: Date.now() },
  })

  const completed = await mockRecoveryAuth(page)
  await page.getByRole('textbox', { name: 'New password', exact: true }).fill('A secure recovery passphrase 2027!')
  await page.getByRole('textbox', { name: 'Confirm new password', exact: true }).fill('A secure recovery passphrase 2027!')
  await page.getByRole('button', { name: 'Update password' }).click()
  await expect(page).toHaveURL('http://127.0.0.1:4173/login')
  await expect(page.getByRole('heading', { name: 'Farm Rx' })).toBeVisible()
  await expect(page.getByLabel('Email address')).toBeVisible()
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), authSessionKey)).toBeNull()
  expect(completed.passwordUpdates()).toBe(1)
  expect(completed.unexpected).toEqual([])
  await page.goto('/fields')
  await expect(page).toHaveURL('http://127.0.0.1:4173/login')
})

test('a forged recovery-completion URL cannot clear an ordinary canonical session', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'One real canonical-origin authorization boundary is sufficient.')
  const unexpected = await mockSupabase(page)
  await page.goto('/login')
  const authSessionKey = `farm-rx-auth:${projectRef}`
  await page.evaluate(({ sessionKey, intentKey, value, intent }) => {
    localStorage.setItem(intentKey, JSON.stringify(intent))
    localStorage.setItem(sessionKey, JSON.stringify(value))
  }, {
    sessionKey: authSessionKey,
    intentKey: `farm-rx-auth-intent:v1:${projectRef}`,
    value: session(),
    intent: { version: 1, nonce: 'ordinary-session-without-reset-request', phase: 'accepted', userId, sessionLineage: `session-${userId}`, startedAtMs: Date.now() },
  })

  await page.goto('/login?recoveryComplete=1')
  await expect(page).toHaveURL('http://127.0.0.1:4173/today')
  await expect(page.getByRole('heading', { name: 'Choose a farm' })).toBeVisible()
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.user?.id, authSessionKey)).toBe(userId)
  expect(unexpected).toEqual([])
})

test('an older recovery request cannot clear a newer accepted same-user session', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'One real same-user lineage boundary is sufficient.')
  const unexpected = await mockSupabase(page)
  await page.goto('/login')
  const authSessionKey = `farm-rx-auth:${projectRef}`
  const newerLineage = 'newer-same-user-session'
  await page.evaluate(({ sessionKey, intentKey, cleanupKey, value, intent, cleanup }) => {
    localStorage.setItem(intentKey, JSON.stringify(intent))
    localStorage.setItem(sessionKey, JSON.stringify(value))
    localStorage.setItem(cleanupKey, JSON.stringify(cleanup))
  }, {
    sessionKey: authSessionKey,
    intentKey: `farm-rx-auth-intent:v1:${projectRef}`,
    cleanupKey: `farm-rx-password-recovery-cleanup:v1:${projectRef}`,
    value: session(userId, newerLineage),
    intent: { version: 1, nonce: 'newer-same-user-intent', phase: 'accepted', userId, sessionLineage: newerLineage, startedAtMs: Date.now() },
    cleanup: { version: 1, requestId: 'older-reset-request', email: 'farmer@example.test', sessionLineage: `session-${userId}`, requestedAtMs: Date.now() },
  })

  await page.goto('/login?recoveryComplete=1')
  await expect(page).toHaveURL('http://127.0.0.1:4173/today')
  await expect(page.getByRole('heading', { name: 'Choose a farm' })).toBeVisible()
  const storedLineage = await page.evaluate((key) => {
    const token = JSON.parse(localStorage.getItem(key) ?? 'null')?.access_token as string | undefined
    if (!token) return null
    return JSON.parse(atob(token.split('.')[1]!.replaceAll('-', '+').replaceAll('_', '/'))).session_id as string
  }, authSessionKey)
  expect(storedLineage).toBe(newerLineage)
  expect(unexpected).toEqual([])
})

test('cancelling recovery preserves an older canonical session', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'One real cross-origin cancellation boundary is sufficient.')
  await page.goto('/login')
  const authSessionKey = `farm-rx-auth:${projectRef}`
  await page.evaluate(({ sessionKey, intentKey, value, intent }) => {
    localStorage.setItem(intentKey, JSON.stringify(intent))
    localStorage.setItem(sessionKey, JSON.stringify(value))
  }, {
    sessionKey: authSessionKey,
    intentKey: `farm-rx-auth-intent:v1:${projectRef}`,
    value: session(),
    intent: { version: 1, nonce: 'pre-cancel-ordinary-session', phase: 'accepted', userId, sessionLineage: `session-${userId}`, startedAtMs: Date.now() },
  })

  await mockRecoveryAuth(page)
  await page.getByRole('button', { name: 'Cancel and return to sign in' }).click()
  await expect(page).toHaveURL('http://127.0.0.1:4173/today')
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.user?.id, authSessionKey)).toBe(userId)
})

test('two-tab sign-in falls back to a fail-closed storage lease when Web Locks are unavailable', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'One real desktop browser context proves the shared two-tab fallback path.')

  const authSessionKey = `farm-rx-auth:${projectRef}`
  const authIntentKey = `farm-rx-auth-intent:v1:${projectRef}`
  const authLeaseKey = `${authIntentKey}:lease`
  await context.addInitScript(({ intentKey, leaseKey, sessionKey }) => {
    type LeaseAudit = { type: 'claim' | 'remove' | 'foreign-claim' | 'foreign-remove' | 'intent' | 'session-set' | 'session-remove'; tabId: string; token: string | null; value?: string }
    const currentTabId = window.name === 'farm-rx-fallback-test-tab' ? 'older-tab' : 'newer-tab'
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined })
    const audit: LeaseAudit[] = []
    Object.defineProperty(window, '__farmRxFallbackLeaseAudit', { configurable: true, value: audit })
    Object.defineProperty(window, '__farmRxHideForeignLeaseOnce', { configurable: true, writable: true, value: false })
    const token = (serialized: string | null) => {
      try { const value = JSON.parse(serialized ?? 'null') as { token?: unknown } | null; return typeof value?.token === 'string' ? value.token : null } catch { return null }
    }
    const originalGetItem = Storage.prototype.getItem
    const originalSetItem = Storage.prototype.setItem
    const originalRemoveItem = Storage.prototype.removeItem
    Storage.prototype.getItem = function getItem(key: string) {
      const value = originalGetItem.call(this, key)
      const harness = window as unknown as Window & { __farmRxHideForeignLeaseOnce: boolean }
      if (this === localStorage && key === leaseKey && value !== null && harness.__farmRxHideForeignLeaseOnce) {
        // Model the exact non-atomic localStorage race: tab B observed no lease
        // just before tab A's claim became visible, so B also attempts a claim.
        harness.__farmRxHideForeignLeaseOnce = false
        return null
      }
      return value
    }
    Storage.prototype.setItem = function setItem(key: string, value: string) {
      originalSetItem.call(this, key, value)
      if (this !== localStorage) return
      if (key === leaseKey) {
        const claimedToken = token(value)
        audit.push({ type: 'claim', tabId: currentTabId, token: claimedToken })
      }
      if (key === intentKey) audit.push({ type: 'intent', tabId: currentTabId, token: token(localStorage.getItem(leaseKey)), value })
      if (key === sessionKey) audit.push({ type: 'session-set', tabId: currentTabId, token: token(localStorage.getItem(leaseKey)), value })
    }
    Storage.prototype.removeItem = function removeItem(key: string) {
      const removedToken = this === localStorage && key === leaseKey ? token(localStorage.getItem(leaseKey)) : null
      const removedSession = this === localStorage && key === sessionKey ? originalGetItem.call(this, key) : null
      originalRemoveItem.call(this, key)
      if (this === localStorage && key === leaseKey) audit.push({ type: 'remove', tabId: currentTabId, token: removedToken })
      if (this === localStorage && key === sessionKey) audit.push({ type: 'session-remove', tabId: currentTabId, token: token(localStorage.getItem(leaseKey)), value: removedSession ?? undefined })
    }
    window.addEventListener('storage', (event) => {
      if (event.key !== leaseKey) return
      audit.push({ type: event.newValue === null ? 'foreign-remove' : 'foreign-claim', tabId: currentTabId, token: token(event.newValue) })
    })
  }, { intentKey: authIntentKey, leaseKey: authLeaseKey, sessionKey: authSessionKey })

  let authoritativeUserId = userId
  const newerUnexpected = await mockSupabase(page, [farms[0]], [], false, 1, ownerProfile, () => authoritativeUserId)
  await page.goto('/login')
  const popupOpened = context.waitForEvent('page')
  await page.evaluate(() => {
    const popup = window.open('/login?fallback-tab=older', 'farm-rx-fallback-test-tab')
    if (!popup) throw new Error('The fallback test tab could not be opened.')
    ;(window as Window & { __farmRxFallbackTestTab?: Window }).__farmRxFallbackTestTab = popup
  })
  const olderTab = await popupOpened
  const olderUnexpected = await mockSupabase(olderTab, [farms[0]], [], false, 1, ownerProfile, () => authoritativeUserId)
  await expect(olderTab.getByRole('button', { name: 'Sign in' })).toBeVisible()
  const olderSession = session(userBId)
  const newerSession = session(userId)
  let olderRequestStarted = false
  let newerRequestStarted = false
  let releaseOlderRequest = () => {}
  let releaseNewerRequest = () => {}
  const olderRequestGate = new Promise<void>((resolve) => { releaseOlderRequest = resolve })
  const newerRequestGate = new Promise<void>((resolve) => { releaseNewerRequest = resolve })

  await olderTab.route('https://*.supabase.co/auth/v1/token**', async (route) => {
    olderRequestStarted = true
    await olderRequestGate
    await fulfillJson(route, olderSession)
  })
  await page.route('https://*.supabase.co/auth/v1/token**', async (route) => {
    newerRequestStarted = true
    await newerRequestGate
    await fulfillJson(route, newerSession)
  })

  expect(await Promise.all([olderTab.evaluate(() => navigator.locks), page.evaluate(() => navigator.locks)])).toEqual([undefined, undefined])

  await olderTab.getByLabel('Email address').fill('other-farmer@example.test')
  await olderTab.getByLabel('Password').fill('older-password')
  await page.getByLabel('Email address').fill('farmer@example.test')
  await page.getByLabel('Password').fill('newer-password')

  // Both real tabs are same-origin, so the opener can dispatch both form
  // submissions in one JavaScript task. Tab B's one-time stale read above
  // injects localStorage's real non-atomic race, forcing both module realms to
  // claim before either 30-49ms arbitration wait can finish.
  await olderTab.evaluate(() => { (window as unknown as Window & { __farmRxHideForeignLeaseOnce: boolean }).__farmRxHideForeignLeaseOnce = true })
  await page.evaluate(() => {
    const popup = (window as Window & { __farmRxFallbackTestTab?: Window }).__farmRxFallbackTestTab
    if (!popup) throw new Error('The fallback test tab is unavailable.')
    ;(document.querySelector('form') as HTMLFormElement).requestSubmit()
    ;(popup.document.querySelector('form') as HTMLFormElement).requestSubmit()
  })
  await expect.poll(() => [olderRequestStarted, newerRequestStarted], { timeout: 10_000 }).toEqual([true, true])
  const authoritativePending = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null') as { phase?: string; email?: string } | null, authIntentKey)
  expect(authoritativePending?.phase).toBe('pending')
  expect(['farmer@example.test', 'other-farmer@example.test']).toContain(authoritativePending?.email)
  const newerRequestIsAuthoritative = authoritativePending?.email === 'farmer@example.test'
  authoritativeUserId = newerRequestIsAuthoritative ? userId : userBId
  const authoritativeSession = newerRequestIsAuthoritative ? newerSession : olderSession
  const supersededSession = newerRequestIsAuthoritative ? olderSession : newerSession
  const supersededTab = newerRequestIsAuthoritative ? olderTab : page
  const authoritativeTab = newerRequestIsAuthoritative ? page : olderTab
  const releaseSupersededRequest = newerRequestIsAuthoritative ? releaseOlderRequest : releaseNewerRequest
  const releaseAuthoritativeRequest = newerRequestIsAuthoritative ? releaseNewerRequest : releaseOlderRequest
  expect(await page.evaluate((key) => localStorage.getItem(key), authLeaseKey)).toBeNull()

  type LeaseAudit = { type: 'claim' | 'remove' | 'foreign-claim' | 'foreign-remove' | 'intent' | 'session-set' | 'session-remove'; tabId: string; token: string | null; value?: string }
  const readAudits = () => Promise.all([olderTab, page].map((tab) => tab.evaluate(() => (window as unknown as Window & { __farmRxFallbackLeaseAudit: LeaseAudit[] }).__farmRxFallbackLeaseAudit)))
  const acquisitionAudits = await readAudits()
  const lostClaimWasReclaimed = acquisitionAudits.some((entries) => entries.some((entry, claimIndex) => {
    if (entry.type !== 'claim' || !entry.token) return false
    const overwrittenAt = entries.findIndex((candidate, index) => index > claimIndex && candidate.type === 'foreign-claim' && candidate.token !== entry.token)
    return overwrittenAt > claimIndex && entries.some((candidate, index) => index > overwrittenAt && candidate.type === 'claim' && candidate.token === entry.token)
  }))
  expect(lostClaimWasReclaimed, JSON.stringify(acquisitionAudits)).toBe(true)

  releaseSupersededRequest()
  await expect(supersededTab.getByRole('alert')).toHaveText('Farm Rx could not sign you in right now. Please try again.')
  await expect(supersededTab).toHaveURL(/\/login(?:\?.*)?$/)
  await expect(authoritativeTab.getByRole('button', { name: 'Signing in…' })).toBeDisabled()
  const protectedPendingState = await page.evaluate(({ sessionKey, intentKey }) => ({
    session: JSON.parse(localStorage.getItem(sessionKey) ?? 'null') as { user?: { id?: string }; access_token?: string } | null,
    intent: JSON.parse(localStorage.getItem(intentKey) ?? 'null') as { phase?: string; email?: string },
  }), { sessionKey: authSessionKey, intentKey: authIntentKey })
  expect(protectedPendingState.intent).toMatchObject({ phase: 'pending', email: authoritativePending?.email })
  expect(protectedPendingState.intent.phase).not.toBe('accepted')
  expect(protectedPendingState.session?.user?.id).not.toBe(supersededSession.user.id)
  expect(protectedPendingState.session?.access_token).not.toBe(supersededSession.access_token)
  const supersededSessionWasPublished = (await readAudits()).flat().filter((entry) => entry.type === 'session-set').some((entry) => {
    const published = JSON.parse(entry.value ?? 'null') as { user?: { id?: string }; access_token?: string } | null
    return published?.user?.id === supersededSession.user.id || published?.access_token === supersededSession.access_token
  })
  expect(supersededSessionWasPublished).toBe(false)
  expect(await page.evaluate((key) => localStorage.getItem(key), authLeaseKey)).toBeNull()

  releaseAuthoritativeRequest()
  await Promise.all([
    expect(page.getByRole('heading', { name: 'What are you recording?' })).toBeVisible(),
    expect(olderTab.getByRole('heading', { name: 'What are you recording?' })).toBeVisible(),
  ])
  const finalState = await page.evaluate(({ sessionKey, intentKey, leaseKey }) => ({
    session: JSON.parse(localStorage.getItem(sessionKey) ?? 'null') as { user?: { id?: string }; access_token?: string },
    intent: JSON.parse(localStorage.getItem(intentKey) ?? 'null') as { phase?: string; userId?: string; sessionLineage?: string },
    lease: localStorage.getItem(leaseKey),
  }), { sessionKey: authSessionKey, intentKey: authIntentKey, leaseKey: authLeaseKey })
  expect(finalState.session.user?.id).toBe(authoritativeUserId)
  expect(finalState.session.access_token).toBe(authoritativeSession.access_token)
  expect(finalState.intent).toMatchObject({ phase: 'accepted', userId: authoritativeUserId, sessionLineage: `session-${authoritativeUserId}` })
  expect(finalState.lease).toBeNull()

  const intentWrites = (await readAudits()).flat().filter((entry) => entry.type === 'intent')
  const tokenOwners = new Map((await readAudits()).flat().filter((entry) => entry.type === 'claim' && entry.token).map((entry) => [entry.token!, entry.tabId]))
  expect(intentWrites.length).toBeGreaterThanOrEqual(3)
  expect(intentWrites.every((entry) => entry.token !== null && tokenOwners.get(entry.token) === entry.tabId)).toBe(true)
  expect(intentWrites.some((entry) => (JSON.parse(entry.value!) as { phase?: string }).phase === 'accepted')).toBe(true)
  expect(olderUnexpected).toEqual([])
  expect(newerUnexpected).toEqual([])
  await olderTab.close()
})

test('strict Supabase mocks reject unknown tables, extra parameters, wrong methods, and wrong RPC bodies', async ({ page }) => {
  const unexpected = await mockSupabase(page, [farms[0]], [], true)
  await page.goto('/login')
  await page.evaluate(async ({ base, farmId }) => {
    await Promise.allSettled([
      fetch(`${base}/rest/v1/misspelled_table?select=*`),
      fetch(`${base}/rest/v1/production_estimates?select=*&farm_id=eq.${farmId}&order=crop_year.asc%2Ccommodity_id.asc%2Cid.asc&extra=bad`),
      fetch(`${base}/rest/v1/grain_contracts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
      fetch(`${base}/rest/v1/rpc/operational_integrity_capability_probe`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unexpected: true }) }),
      fetch(`${base}/rest/v1/rpc/operational_integrity_capability_probe`),
    ])
  }, { base: `https://${projectRef}.supabase.co`, farmId: farmA })
  expect(unexpected).toContain('GET /rest/v1/misspelled_table')
  expect(unexpected).toContain('INVALID production_estimates query')
  expect(unexpected).toContain('INVALID grain_contracts query')
  expect(unexpected.filter((value) => value === 'INVALID operational_integrity_capability_probe body')).toHaveLength(2)
})

test('PWA shell reopens offline after the service worker controls it', async ({ page, context }) => {
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Farm Rx' })).toBeVisible()
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) await new Promise<void>((resolve) => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }))
  })
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Farm Rx' })).toBeVisible()
})

test('login has no horizontal overflow on a phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/login')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
})

test('multi-farm access requires an explicit choice and keeps both farms usable', async ({ page, context }) => {
  await seedSession(context)
  const unexpected = await mockSupabase(page)
  await page.goto('/fields')
  await expect(page.getByRole('heading', { name: 'Choose a farm' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Prairie View' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'River Bend' })).toBeVisible()
  await page.getByRole('button', { name: 'Prairie View' }).click()
  await expect(page).toHaveURL('http://127.0.0.1:4173/today')
  await expect(page.getByRole('heading', { name: 'What are you recording?' })).toBeVisible()
  await page.goto('/fields')
  await expect(page.getByText('North Forty')).toBeVisible()
  await expect(page.getByLabel('Active farm')).toHaveValue(farmA)
  await page.getByLabel('Active farm').selectOption(farmB)
  // Switching farms reopens the app on Today for the new farm; the field names live on Fields.
  await expect(page).toHaveURL('http://127.0.0.1:4173/today')
  await page.goto('/fields')
  await expect(page.getByText('South Bottom')).toBeVisible()
  await expect(page.getByLabel('Active farm')).toHaveValue(farmB)
  const cacheKeys = await page.evaluate(async (name) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open(name); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
    try { return await new Promise<IDBValidKey[]>((resolve, reject) => { const request = database.transaction('workspaces').objectStore('workspaces').getAllKeys(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) }) } finally { database.close() }
  }, `farm-rx-offline-v1-${projectRef}`)
  expect(cacheKeys.some((key) => String(key).includes(`:${userId}:${farmA}:fields`))).toBeTruthy()
  expect(cacheKeys.some((key) => String(key).includes(`:${userId}:${farmB}:fields`))).toBeTruthy()
  expect(unexpected).toEqual([])
})

test('Grade Rx stays out of navigation and Fields outside the pilot', async ({ page, context }, testInfo) => {
  test.skip(process.env.VITE_GRADE_RX_PILOT_USER_ID === userId, 'The pilot uses the in-app workspace.')
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]])
  await page.goto('/fields')
  await expect(page.getByText('North Forty')).toBeVisible()
  await expect(page.getByText(/Grade Rx/)).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  if (testInfo.project.name === 'chromium-phone') {
    await page.getByRole('navigation', { name: 'Farm Rx navigation' }).getByRole('button', { name: 'More' }).click()
    await expect(page.getByRole('region', { name: 'More Farm Rx destinations' }).getByRole('link', { name: 'Alerts' })).toBeVisible()
  }
  await expect(page.getByRole('link', { name: 'Grade Rx' })).toHaveCount(0)
  await page.goto('/fields/grade-rx')
  await expect(page).toHaveURL(/\/fields$/)
  await expect(page.getByTitle('Grade Rx drainage workspace')).toHaveCount(0)
  expect(unexpected).toEqual([])
})

test('the sidebar opens Grade Rx with the configured Farm Rx account', async ({ page, context }, testInfo) => {
  test.skip(process.env.VITE_GRADE_RX_PILOT_USER_ID !== userId, 'Enable the Grade Rx build with the synthetic pilot user.')
  const phone = testInfo.project.name === 'chromium-phone'
  const path = '/fields/grade-rx'
  const workspace = page.getByTitle('Grade Rx drainage workspace')
  const fieldsLink = page.getByRole('link', { name: 'Fields', exact: true })
  // Grade Rx sits near the bottom of the desktop sidebar and under More on a phone.
  const launch = async () => {
    if (phone) await page.getByRole('navigation', { name: 'Farm Rx navigation' }).getByRole('button', { name: 'More' }).click()
    const link = (phone ? page.getByRole('region', { name: 'More Farm Rx destinations' }) : page.locator('.sidebar')).getByRole('link', { name: 'Grade Rx' })
    await expect(link).toHaveAttribute('href', path)
    expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(48)
    await link.click()
  }
  await page.goto(path)
  await expect(page).toHaveURL(/\/login/)
  await expect(workspace).toHaveCount(0)

  // Navigating during the initial claim can leave the next page without a controller.
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
  await seedSession(context)
  const unexpected = await mockSupabase(page)
  await page.goto('/fields')
  await page.getByRole('button', { name: 'Prairie View' }).click()
  await expect(page).toHaveURL(/\/today$/)
  await page.goto('/fields')
  await expect(page.getByText('North Forty')).toBeVisible()
  await expect(page.locator('main').getByText(/Grade Rx/)).toHaveCount(0)
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await launch()
  await expect(page).toHaveURL(/\/fields\/grade-rx$/)
  await expect(workspace).toHaveAttribute('data-grade-scope', `${userId}:${farmA}`)
  await expect(workspace.contentFrame().getByRole('heading', { name: 'Your fields' })).toBeVisible()
  await expect(fieldsLink).not.toHaveAttribute('aria-current', 'page')
  if (phone) await expect(page.getByRole('navigation', { name: 'Farm Rx navigation' }).getByRole('button', { name: 'More' })).toHaveClass(/active/)
  else await expect(page.locator('.sidebar').getByRole('link', { name: 'Grade Rx' })).toHaveAttribute('aria-current', 'page')
  expect(context.pages()).toHaveLength(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({ path: testInfo.outputPath('grade-rx-page.png') })

  await fieldsLink.click()
  await expect(page).toHaveURL(/\/fields$/)
  await expect(workspace).toHaveCount(0)
  await launch()
  await expect(workspace.contentFrame().getByRole('heading', { name: 'Your fields' })).toBeVisible()
  await page.getByLabel('Active farm').selectOption(farmB)
  await expect(page).toHaveURL(/\/today$/)
  await expect(workspace).toHaveCount(0)
  await launch()
  await expect(workspace).toHaveAttribute('data-grade-scope', `${userId}:${farmB}`)
  await expect(workspace.contentFrame().getByRole('heading', { name: 'Your fields' })).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login/)
  await expect(workspace).toHaveCount(0)
  expect(unexpected).toEqual([])
})

test('a long valid farm name keeps the phone farm switcher inside its summary', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-phone', 'Phone layout proof runs in the phone browser project.')
  await page.setViewportSize({ width: 390, height: 844 })
  await seedSession(context)
  const longName = 'North Prairie Conservation Partnership Family Farm Operations and Stewardship Cooperative Holdings and Central Illinois Multigenerational Agricultural Partners.'
  expect(longName).toHaveLength(160)
  const longFarm = { ...farms[1], name: longName }
  const unexpected = await mockSupabase(page, [farms[0], longFarm])
  await page.goto('/fields')
  await page.getByRole('button', { name: 'Prairie View' }).click()
  await expect(page).toHaveURL('http://127.0.0.1:4173/today')
  await page.goto('/fields')
  await expect(page.getByText('North Forty')).toBeVisible()
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) await new Promise<void>((resolve) => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }))
  })
  await context.setOffline(true)
  try {
    await page.reload()
    await expect(page.getByText('North Forty')).toBeVisible()
    await expect(page.getByText('Offline access')).toBeVisible()
    const select = page.getByLabel('Active farm')
    await expect(select).toBeVisible()
    expect(await select.locator('option').allTextContents()).toContain(longName)
    const widths = await page.locator('.farm-summary').evaluate((summary) => {
      const wrapper = summary.querySelector<HTMLElement>('.farm-switcher-wrap')
      const control = summary.querySelector<HTMLElement>('select')
      if (!wrapper || !control) throw new Error('Farm switcher layout nodes are missing.')
      const summaryBox = summary.getBoundingClientRect()
      const wrapperBox = wrapper.getBoundingClientRect()
      const controlBox = control.getBoundingClientRect()
      return {
        summary: Number.parseFloat(getComputedStyle(summary).width),
        wrapper: Number.parseFloat(getComputedStyle(wrapper).width),
        control: Number.parseFloat(getComputedStyle(control).width),
        controlHeight: controlBox.height,
        wrapperRight: wrapperBox.right,
        controlRight: controlBox.right,
        summaryRight: summaryBox.right,
        documentOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
    })
    expect(widths.wrapper).toBeLessThanOrEqual(widths.summary + 1)
    expect(widths.control).toBeLessThanOrEqual(widths.wrapper + 1)
    expect(widths.controlHeight).toBeGreaterThanOrEqual(44)
    expect(widths.wrapperRight).toBeLessThanOrEqual(widths.summaryRight + 1)
    expect(widths.controlRight).toBeLessThanOrEqual(widths.summaryRight + 1)
    expect(widths.documentOverflow).toBeLessThanOrEqual(1)
    expect(unexpected).toEqual([])
  } finally {
    await context.setOffline(false)
  }
})

test('a named rep receives only proven rep-safe navigation and direct routes', async ({ page, context }, testInfo) => {
  await seedSession(context)
  const pendingKeys = await seedPendingWriteQueues(context)
  // The rep may open Grain, so the Today landing at the end reads the grain tables through the exact-shape mock.
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, { memberRole: null, canViewFinancials: false, namedRep: true })
  await page.goto('/fields')
  await expect(page.getByText('North Forty')).toBeVisible()
  const navigation = testInfo.project.name === 'chromium-phone' ? page.getByRole('navigation', { name: 'Farm Rx navigation' }) : page.locator('.sidebar')
  if (testInfo.project.name === 'chromium-phone') {
    for (const label of ['Today', 'Fields', 'Grain']) await expect(navigation.getByRole('link', { name: label })).toBeVisible()
    await expect(navigation.getByRole('button', { name: 'Record' })).toHaveCount(0)
    // FD-2: a bar with fewer targets still fills the width; the last target ends at the bar's right edge and all four share it.
    const bar = (await navigation.boundingBox())!
    const targets = await Promise.all((await navigation.locator('.nav-link').all()).map((target) => target.boundingBox()))
    expect(targets).toHaveLength(4)
    expect(Math.abs(targets.at(-1)!!.x + targets.at(-1)!!.width - (bar.x + bar.width))).toBeLessThanOrEqual(1)
    for (const target of targets) expect(Math.abs(target!.width - bar.width / 4)).toBeLessThanOrEqual(1)
    await navigation.getByRole('button', { name: 'More' }).click()
    const more = page.getByRole('region', { name: 'More Farm Rx destinations' })
    for (const label of ['Inventory', 'Profitability', 'Alerts']) await expect(more.getByRole('link', { name: label })).toBeVisible()
    for (const label of ['Equipment', 'Tasks', 'Weather', 'Field Log', 'Scouting', 'Harvest', 'Programs']) await expect(more.getByRole('link', { name: label })).toHaveCount(0)
  } else {
    for (const label of ['Today', 'Fields', 'Grain', 'Inventory', 'Profitability', 'Alerts']) await expect(navigation.getByRole('link', { name: label })).toBeVisible()
    for (const label of ['Equipment', 'Tasks', 'Weather', 'Field Log', 'Scouting', 'Harvest', 'Programs']) await expect(navigation.getByRole('link', { name: label })).toHaveCount(0)
  }
  await page.goto('/tasks')
  await expect(page).toHaveURL(/\/today$/)
  await expect(page.getByRole('heading', { name: 'Your farm today' })).toBeVisible()
  const pending = await page.evaluate((keys) => keys.map((key) => JSON.parse(localStorage.getItem(key) ?? '{}') as { entries?: unknown[] }).map((value) => value.entries?.length ?? 0), [pendingKeys.fieldsKey, pendingKeys.equipmentKey])
  expect(pending).toEqual([1, 1])
  expect(unexpected).toEqual([])
})

test('an owner sets the farm market region on Farm settings and a worker cannot', async ({ page, context }) => {
  await seedSession(context)
  farmPatches.length = 0
  delete farmRegions[farmA]
  const unexpected = await mockSupabase(page, [farms[0]], [], true)
  await page.goto('/privacy')
  await expect(page.getByRole('heading', { name: 'Farm settings' })).toBeVisible()
  const card = page.getByRole('article', { name: 'Market region' })
  await expect(card.locator('.privacy-status')).toHaveText('Not set')
  await expect(card.getByText('Pick your state to see USDA cash bids in Grain.', { exact: false })).toBeVisible()
  const save = card.getByRole('button', { name: 'Save region' })
  await expect(save).toBeDisabled()
  await card.getByLabel('State for USDA cash bids').selectOption('IL')
  await save.click()
  // The shell re-reads the farm after the save, so the confirmed row, not a transient message, is the proof.
  await expect(card.locator('.privacy-status')).toHaveText('IL')
  await expect(card.getByText('Grain shows USDA cash bids for Illinois.', { exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Save region' })).toBeDisabled()
  expect(farmPatches).toEqual([{ market_region: 'IL' }])
  expect(unexpected).toEqual([])
})

test('a worker sees the market region but cannot change it', async ({ page, context }) => {
  await seedSession(context)
  farmPatches.length = 0
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, { memberRole: 'worker', canViewFinancials: false, namedRep: false })
  await page.goto('/privacy')
  await expect(page.getByRole('heading', { name: 'Farm settings' })).toBeVisible()
  const card = page.getByRole('article', { name: 'Market region' })
  await expect(card.getByText('Only a farm owner or manager can change this setting.')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Save region' })).toHaveCount(0)
  expect(farmPatches).toEqual([])
  expect(unexpected).toEqual([])
})

test('a read-only member can view member modules but cannot enter edit routes or replay writes', async ({ page, context }, testInfo) => {
  await seedSession(context)
  const pendingKeys = await seedPendingWriteQueues(context)
  const unexpected = await mockSupabase(page, [farms[0]], [], false, 1, { memberRole: 'read_only', canViewFinancials: false, namedRep: false })
  await page.goto('/fields')
  await expect(page.getByText('North Forty')).toBeVisible()
  await expect(page.locator('fieldset[disabled][aria-label="Read-only farm data"]')).toBeVisible()
  const navigation = testInfo.project.name === 'chromium-phone' ? page.getByRole('navigation', { name: 'Farm Rx navigation' }) : page.locator('.sidebar')
  if (testInfo.project.name === 'chromium-phone') {
    await navigation.getByRole('button', { name: 'More' }).click()
    const more = page.getByRole('region', { name: 'More Farm Rx destinations' })
    await expect(more.getByRole('link', { name: 'Programs' })).toBeVisible()
    await expect(navigation.getByRole('link', { name: 'Weather' })).toHaveCount(0)
    await expect(navigation.getByRole('link', { name: 'Grain' })).toHaveCount(0)
    await expect(navigation.getByRole('button', { name: 'Record' })).toHaveCount(0)
  } else {
    await expect(navigation.getByRole('link', { name: 'Programs' })).toBeVisible()
    await expect(navigation.getByRole('link', { name: 'Weather' })).toHaveCount(0)
    await expect(navigation.getByRole('link', { name: 'Grain' })).toHaveCount(0)
  }
  await page.goto('/fields/new')
  await expect(page).toHaveURL(/\/today$/)
  await expect(page.getByRole('heading', { name: 'Your farm today' })).toBeVisible()
  const pending = await page.evaluate((keys) => keys.map((key) => JSON.parse(localStorage.getItem(key) ?? '{}') as { entries?: unknown[] }).map((value) => value.entries?.length ?? 0), [pendingKeys.fieldsKey, pendingKeys.equipmentKey])
  expect(pending).toEqual([1, 1])
  expect(unexpected).toEqual([])
})

test('a direct signed-in A to B replacement hides Farm A before B access validation finishes', async ({ page, context }) => {
  await seedSession(context)
  const sessionB = session(userBId)
  let bFarmRequestStarted = false
  const unexpected: string[] = []
  let releaseBFarmRequest = () => {}
  const bFarmRequest = new Promise<void>((resolve) => { releaseBFarmRequest = resolve })
  await page.route('https://*.supabase.co/**', async (route) => {
    const url = new URL(route.request().url())
    const rest = url.pathname.match(/^\/rest\/v1\/([^/]+)$/)?.[1]
    const isUserB = route.request().headers().authorization?.includes(sessionB.access_token) === true
    const ownerId = isUserB ? userBId : userId
    const accessible = [isUserB ? farms[1] : farms[0]]
    const rejectShape = async (label: string) => { unexpected.push(`INVALID ${label}`); await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: `Invalid replacement ${label}` }) }) }
    if (rest === 'farms') {
      if (isUserB && !url.searchParams.has('id')) { bFarmRequestStarted = true; await bFarmRequest }
      const farm = requestedFarm(url)
    const query: Record<string, string> = url.searchParams.has('id') ? { select: '*', id: `eq.${farm.id}` } : { select: '*', order: 'name.asc,id.asc' }
      if (route.request().method() !== 'GET' || !exactQuery(url, query)) { await rejectShape('farms query'); return }
      const response = { ...farmRow(farm), created_by: ownerId }
      await fulfillJson(route, url.searchParams.has('id') ? response : accessible.map((item) => ({ ...farmRow(item), created_by: ownerId })))
      return
    }
    if (rest === 'farm_memberships') { const farm = requestedFarm(url); if (route.request().method() !== 'GET' || !exactQuery(url, { select: 'farm_id,user_id,role,status,can_view_financials', farm_id: `eq.${farm.id}`, user_id: `eq.${ownerId}` })) { await rejectShape('membership query'); return }; await fulfillJson(route, membershipRow(farm, ownerId)); return }
    if (rest === 'farm_rep_access') { const farm = requestedFarm(url); if (route.request().method() !== 'GET' || !exactQuery(url, { select: 'farm_id,rep_user_id,enabled,revoked_at', farm_id: `eq.${farm.id}`, rep_user_id: `eq.${ownerId}` })) { await rejectShape('rep query'); return }; await fulfillJson(route, null); return }
    if (rest && Object.hasOwn(fieldsReadQueries, rest)) { const farm = requestedFarm(url); if (route.request().method() !== 'GET' || !exactQuery(url, fieldsReadQueries[rest]!(farm))) { await rejectShape(`${rest} query`); return }; await fulfillJson(route, rowsFor(rest, farm)); return }
    if (rest === 'notifications') { if (route.request().method() !== 'GET' || !exactQuery(url, { select: '*', order: 'created_at.desc,id.desc' })) { await rejectShape('notifications query'); return }; await fulfillJson(route, []); return }
    if (url.pathname === '/rest/v1/rpc/get_current_farm_access_epochs') { let body: unknown = null; try { body = route.request().postDataJSON() } catch { /* rejected below */ }; if (route.request().method() !== 'POST' || !body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body as Record<string, unknown>).length !== 0) { await rejectShape('epoch body'); return }; await fulfillJson(route, accessible.map((farm) => ({ farm_id: farm.id, access_epoch: 1 }))); return }
    if (['can_access_farm', 'is_active_farm_member', 'can_edit_farm', 'can_manage_farm', 'can_read_private_financials', 'has_explicit_rep_access'].some((name) => url.pathname === `/rest/v1/rpc/${name}`)) { let body: unknown = null; try { body = route.request().postDataJSON() } catch { /* rejected below */ }; const value = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null; if (route.request().method() !== 'POST' || !value || Object.keys(value).length !== 1 || value.target_farm_id !== accessible[0]!.id) { await rejectShape(`${url.pathname} body`); return }; await fulfillJson(route, !url.pathname.endsWith('/has_explicit_rep_access')); return }
    if (['program_due_generation_status', 'service_due_generation_status'].some((name) => url.pathname === `/rest/v1/rpc/${name}`)) { const value = route.request().postDataJSON() as Record<string, unknown>; if (route.request().method() !== 'POST' || Object.keys(value).length !== 1 || value.p_farm_id !== accessible[0]!.id) { await rejectShape('due status body'); return }; await fulfillJson(route, { has_due: false, task_needed: false, notification_needed: false, local_date: '2026-07-12' }); return }
    if (['generate_due_program_items_v2', 'generate_due_service_tasks_v2'].some((name) => url.pathname === `/rest/v1/rpc/${name}`)) throw new Error(`False due preflight unexpectedly called ${url.pathname}`)
    if (url.pathname === '/rest/v1/rpc/operational_integrity_capability_probe') { let body: unknown = null; try { body = route.request().postDataJSON() } catch { /* rejected below */ }; const value = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null; if (route.request().method() !== 'POST' || !value || Object.keys(value).length !== 1 || typeof value.p_farm_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(value.p_farm_id)) { await rejectShape('operational_integrity_capability_probe body'); return }; await fulfillJson(route, true); return }
    if (url.pathname === '/rest/v1/rpc/generate_due_service_tasks' || url.pathname === '/rest/v1/rpc/generate_due_program_items') throw new Error(`False due preflight unexpectedly called legacy ${url.pathname}`)
    if (url.pathname === '/auth/v1/user') { await fulfillJson(route, isUserB ? sessionB.user : session().user); return }
    unexpected.push(`${route.request().method()} ${url.pathname}`)
    await route.abort('blockedbyclient')
  })

  await page.goto('/fields')
  await expect(page.getByText('North Forty')).toBeVisible()
  await page.evaluate(async ({ key, intentKey, value, intent }) => {
    localStorage.setItem(intentKey, JSON.stringify(intent))
    localStorage.setItem(key, JSON.stringify(value))
    const channel = new BroadcastChannel(key)
    channel.postMessage({ event: 'SIGNED_IN', session: value })
    await new Promise((resolve) => setTimeout(resolve, 0))
    channel.close()
  }, { key: `farm-rx-auth:${projectRef}`, intentKey: `farm-rx-auth-intent:v1:${projectRef}`, value: sessionB, intent: { version: 1, nonce: 'playwright-session-b', phase: 'accepted', userId: userBId, sessionLineage: `session-${userBId}`, startedAtMs: Date.now() } })
  await expect.poll(() => bFarmRequestStarted).toBe(true)
  await expect(page.getByText('North Forty')).toBeHidden()
  await expect(page.getByLabel('Active farm')).toBeHidden()
  await expect(page.getByText('Opening your farm…')).toBeVisible()
  releaseBFarmRequest()
  await expect(page.getByText('South Bottom')).toBeVisible()
  await expect(page.getByText('North Forty')).toBeHidden()
  expect(unexpected).toEqual([])
})

test('a previously loaded farm reopens from its isolated cache while offline', async ({ page, context }) => {
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]])
  await page.goto('/fields')
  await expect(page.getByText('North Forty')).toBeVisible()
  await expect.poll(() => page.evaluate(async (name) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open(name); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
    try { return await new Promise<number>((resolve, reject) => { const transaction = database.transaction('workspaces'); const request = transaction.objectStore('workspaces').count(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) }) } finally { database.close() }
  }, `farm-rx-offline-v1-${projectRef}`)).toBeGreaterThan(0)
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) await new Promise<void>((resolve) => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }))
  })
  await page.unroute('https://*.supabase.co/**')
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText('North Forty')).toBeVisible()
  await expect(page.getByText('Offline access')).toBeVisible()
  await expect(page.getByText(/Showing your farm as of/)).toBeVisible()
  await page.getByRole('link', { name: 'Add field' }).click()
  await expect(page.getByRole('heading', { name: 'Add a field' })).toBeVisible()
  await page.getByLabel('Total acres').fill('42.5')
  await page.getByLabel('Field name').fill('Offline Added')
  await expect(page.getByLabel('Field name')).toHaveValue('Offline Added')
  await page.getByRole('button', { name: 'Save field' }).click()
  await expect(page.getByRole('heading', { name: 'Offline Added' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Offline Added' })).toBeVisible()
  const queued = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}') as { entries?: Array<{ userId?: string; farmId?: string; draft?: { name?: string } }> }, `farm-rx-write-queue:v1:${projectRef}:${userId}:${farmA}`)
  expect(queued?.entries).toHaveLength(1)
  expect(queued?.entries?.[0]).toMatchObject({ userId, farmId: farmA, draft: { name: 'Offline Added' } })
  const keys = await page.evaluate(async (name) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open(name); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
    try { return await new Promise<IDBValidKey[]>((resolve, reject) => { const request = database.transaction('workspaces').objectStore('workspaces').getAllKeys(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) }) } finally { database.close() }
  }, `farm-rx-offline-v1-${projectRef}`)
  expect(keys.every((key) => String(key).includes(`:${userId}:${farmA}:`))).toBeTruthy()
  expect(unexpected).toEqual([])
})

test('sign out removes farm access and readable IndexedDB workspaces', async ({ page, context }) => {
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]])
  await page.goto('/fields')
  await expect(page.getByText('North Forty')).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Farm Rx' })).toBeVisible()
  const remaining = await page.evaluate(async ({ databaseName, accessKey }) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open(databaseName); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
    try { const count = await new Promise<number>((resolve, reject) => { const request = database.transaction('workspaces').objectStore('workspaces').count(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) }); return { count, access: localStorage.getItem(accessKey) } } finally { database.close() }
  }, { databaseName: `farm-rx-offline-v1-${projectRef}`, accessKey: `farm-rx-access:v1:${projectRef}:${userId}` })
  expect(remaining).toEqual({ count: 0, access: null })
  expect(unexpected).toEqual([])
})

test('revoked farm work is quarantined, exportable, and never returned to an active queue', async ({ page, context }) => {
  await seedSession(context)
  const operationId = '00000000-0000-4000-8000-000000000043'
  const queueKey = `farm-rx-notifications-write-queue:v1:${projectRef}:${userId}:${farmA}`
  const recoveryKey = `farm-rx-revoked-work-recovery:v1:${projectRef}:${userId}`
  const fenceKey = `farm-rx-revocation-fence:v1:${projectRef}:${userId}:${farmA}`
  const generationKey = `farm-rx-revocation-generation:v1:${projectRef}:${userId}:${farmA}`
  const epochKey = `farm-rx-server-access-epochs:v1:${projectRef}:${userId}`
  await context.addInitScript(({ accessKey, access, queueKey: targetQueue, queue, fenceKey, generationKey, epochKey, changedAt, targetUserId, targetFarmId }) => {
    localStorage.setItem(accessKey, JSON.stringify(access))
    localStorage.setItem(targetQueue, JSON.stringify(queue))
    const fence = { version: 2, generation: 1, token: '00000000-0000-4000-8000-000000000099', serverEpoch: 1, revoked: false, changedAt }
    localStorage.setItem(fenceKey, JSON.stringify(fence))
    localStorage.setItem(generationKey, JSON.stringify({ version: fence.version, generation: fence.generation, token: fence.token, serverEpoch: fence.serverEpoch, changedAt: fence.changedAt }))
    localStorage.setItem(epochKey, JSON.stringify({ version: 1, userId: targetUserId, epochs: { [targetFarmId]: 1 }, validatedAt: changedAt }))
  }, {
    accessKey: `farm-rx-access:v1:${projectRef}:${userId}`,
    access: { version: 1, userId, farms: [farmRow(farms[0])], selectedFarmId: farmA, validatedAt: now },
    queueKey,
    queue: { version: 1, entries: [{ version: 1, module: 'notifications', kind: 'markRead', operationId, userId, farmId: farmA, enqueuedAt: now, ids: [notificationA] }] },
    fenceKey,
    generationKey,
    epochKey,
    changedAt: now,
    targetUserId: userId,
    targetFarmId: farmA,
  })
  const unexpected = await mockSupabase(page, [], [], false, 1, ownerProfile, userId, { [userId]: { [farmA]: 2 } })
  await page.goto('/fields')
  await expect(page.getByRole('heading', { name: 'Saved work needs your review' })).toBeVisible()
  await expect(page.getByText(/will never send them automatically/i)).toBeVisible()
  expect(await page.evaluate((key) => localStorage.getItem(key), queueKey)).toBeNull()
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}') as { revoked?: boolean; serverEpoch?: number }, fenceKey)).toMatchObject({ revoked: true, serverEpoch: 2 })
  expect((await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}') as { generation?: number }, fenceKey)).generation).toBeGreaterThan(1)
  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}') as { records?: Array<{ payload?: { entries?: Array<{ operationId?: string }> } }> }, recoveryKey)
  expect(saved.records).toHaveLength(1)
  expect(saved.records?.[0]?.payload?.entries?.[0]?.operationId).toBe(operationId)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export copy' }).click()
  expect((await download).suggestedFilename()).toMatch(/^farm-rx-recovery-.*\.json$/)
  await page.getByRole('button', { name: 'Dismiss' }).click()
  await page.getByRole('button', { name: 'Yes, dismiss' }).click()
  await expect(page.getByRole('heading', { name: 'Saved work needs your review' })).toBeHidden()
  expect(await page.evaluate((key) => localStorage.getItem(key), queueKey)).toBeNull()
  expect(await page.evaluate((key) => (JSON.parse(localStorage.getItem(key) ?? '{}') as { records?: unknown[] }).records?.length, recoveryKey)).toBe(0)
  const callerScopedStatuses = await page.evaluate(async ({ base, mappedFarmId, arbitraryFarmId, otherBearer }) => {
    const request = (targetFarmId: string, headers?: HeadersInit) => fetch(`${base}/rest/v1/rpc/get_removed_farm_access_epoch`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ target_farm_id: targetFarmId }) })
    const [arbitraryKnownFarm, missingBearer, otherCaller] = await Promise.all([request(arbitraryFarmId), request(mappedFarmId), request(mappedFarmId, { authorization: `Bearer ${otherBearer}` })])
    return { arbitraryKnownFarm: arbitraryKnownFarm.status, missingBearer: missingBearer.status, otherCaller: otherCaller.status }
  }, { base: `https://${projectRef}.supabase.co`, mappedFarmId: farmA, arbitraryFarmId: farmB, otherBearer: session(userBId).access_token })
  expect(callerScopedStatuses).toEqual({ arbitraryKnownFarm: 400, missingBearer: 400, otherCaller: 400 })
  expect(unexpected).toEqual(['INVALID get_removed_farm_access_epoch body', 'INVALID get_removed_farm_access_epoch body', 'INVALID get_removed_farm_access_epoch body'])
})

test('a stale tab cannot recreate revoked queue or readable cache work after regrant', async ({ page, context }) => {
  await seedSession(context)
  const staleTab = await context.newPage()
  const notifications = [{ id: notificationA, farm_id: farmA, user_id: userId, category: 'general', title: 'Stale tab alert', body: null, link: '/notifications', dedupe_key: null, read_at: null, created_by: userId, created_at: now }]
  await mockSupabase(page, [farms[0]], notifications)
  await mockSupabase(staleTab, [farms[0]], notifications)
  await Promise.all([page.goto('/fields'), staleTab.goto('/fields')])
  await Promise.all([expect(page.getByText('North Forty')).toBeVisible(), expect(staleTab.getByText('North Forty')).toBeVisible()])
  const databaseName = `farm-rx-offline-v1-${projectRef}`
  const cacheKey = `${projectRef}:${userId}:${farmA}:fields`
  const staleCache = await staleTab.evaluate(async ({ databaseName: name, key }) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open(name); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
    try { return await new Promise<Record<string, unknown>>((resolve, reject) => { const request = database.transaction('workspaces').objectStore('workspaces').get(key); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) }) } finally { database.close() }
  }, { databaseName, key: cacheKey })
  expect(staleCache).toMatchObject({ version: 3, cacheCustody: 0, farmId: farmA, serverEpoch: 1 })
  expect(staleCache.generation).toEqual(expect.any(Number))
  expect(staleCache.fenceToken).toEqual(expect.any(String))

  await staleTab.goto('/notifications')
  await expect(staleTab.getByText('Stale tab alert')).toBeVisible()
  let releasePatch!: () => void
  const patchRelease = new Promise<void>((resolve) => { releasePatch = resolve })
  let sawPatch!: () => void
  const patchStarted = new Promise<void>((resolve) => { sawPatch = resolve })
  let patchAttempts = 0
  await staleTab.route(/\/rest\/v1\/rpc\/mark_notifications_read(?:\?|$)/, async (route) => {
    if (route.request().method() !== 'POST') { await route.fallback(); return }
    patchAttempts += 1
    sawPatch()
    await patchRelease
    await route.abort('timedout')
  })
  const click = staleTab.locator('.notification-row').filter({ hasText: 'Stale tab alert' }).getByRole('button', { name: 'Mark read' }).click()
  await patchStarted

  await page.unroute('https://*.supabase.co/**')
  await mockSupabase(page, [], notifications, false, 1, ownerProfile, userId, { [userId]: { [farmA]: 2 } })
  const accessKey = `farm-rx-access:v1:${projectRef}:${userId}`
  await page.evaluate((key) => { const value = JSON.parse(localStorage.getItem(key) ?? '{}'); value.validatedAt = '2020-01-01T00:00:00.000Z'; localStorage.setItem(key, JSON.stringify(value)) }, accessKey)
  await page.reload()
  const fenceKey = `farm-rx-revocation-fence:v1:${projectRef}:${userId}:${farmA}`
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}') as { revoked?: boolean; generation?: number; serverEpoch?: number }, fenceKey)).toMatchObject({ revoked: true, serverEpoch: 2 })
  await page.evaluate((key) => localStorage.removeItem(key), fenceKey)

  releasePatch()
  await click
  const queueKey = `farm-rx-notifications-write-queue:v1:${projectRef}:${userId}:${farmA}`
  expect(await staleTab.evaluate((key) => localStorage.getItem(key), queueKey)).toBeNull()
  await staleTab.evaluate(async ({ databaseName: name, value }) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open(name); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
    try { const transaction = database.transaction('workspaces', 'readwrite'); transaction.objectStore('workspaces').put(value); await new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error) }) } finally { database.close() }
  }, { databaseName, value: staleCache })

  await page.unroute('https://*.supabase.co/**')
  await mockSupabase(page, [farms[0]], notifications, false, 3)
  await page.evaluate((key) => { const value = JSON.parse(localStorage.getItem(key) ?? '{}'); value.validatedAt = '2020-01-01T00:00:00.000Z'; localStorage.setItem(key, JSON.stringify(value)) }, accessKey)
  await page.reload()
  await page.waitForTimeout(750)
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}') as { revoked?: boolean; generation?: number }, fenceKey)).toMatchObject({ revoked: false })
  expect((await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}') as { generation?: number }, fenceKey)).generation).toBeGreaterThanOrEqual(2)

  await context.setOffline(true)
  await staleTab.goto('/fields')
  await expect(staleTab.getByText('North Forty')).toBeHidden()
  expect(patchAttempts).toBe(1)
  expect(await staleTab.evaluate((key) => localStorage.getItem(key), queueKey)).toBeNull()
  await context.setOffline(false)
  await staleTab.close()
})

test('a delayed old farm read cannot overwrite the cache after revoke and regrant', async ({ page, context }) => {
  await seedSession(context)
  const staleTab = await context.newPage()
  await mockSupabase(page, [farms[0]], [], false, 1)
  await mockSupabase(staleTab, [farms[0]], [], false, 1)
  await staleTab.goto('/fields')
  await expect(staleTab.getByText('North Forty')).toBeVisible()

  let releaseRead!: () => void
  const readRelease = new Promise<void>((resolve) => { releaseRead = resolve })
  let sawRead!: () => void
  const readStarted = new Promise<void>((resolve) => { sawRead = resolve })
  await staleTab.route(/\/rest\/v1\/fields(?:\?|$)/, async (route) => {
    if (route.request().method() !== 'GET') { await route.fallback(); return }
    sawRead()
    await readRelease
    await route.fallback()
  })
  const staleReload = staleTab.reload()
  await readStarted

  const accessKey = `farm-rx-access:v1:${projectRef}:${userId}`
  const fenceKey = `farm-rx-revocation-fence:v1:${projectRef}:${userId}:${farmA}`
  await page.unroute('https://*.supabase.co/**')
  await mockSupabase(page, [], [], false, 1, ownerProfile, userId, { [userId]: { [farmA]: 2 } })
  await page.goto('/fields')
  await page.evaluate((key) => { const value = JSON.parse(localStorage.getItem(key) ?? '{}'); value.validatedAt = '2020-01-01T00:00:00.000Z'; localStorage.setItem(key, JSON.stringify(value)) }, accessKey)
  await page.reload()
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}') as { revoked?: boolean; serverEpoch?: number }, fenceKey)).toMatchObject({ revoked: true, serverEpoch: 2 })

  await page.unroute('https://*.supabase.co/**')
  await mockSupabase(page, [farms[0]], [], false, 3)
  await page.evaluate((key) => { const value = JSON.parse(localStorage.getItem(key) ?? '{}'); value.validatedAt = '2020-01-01T00:00:00.000Z'; localStorage.setItem(key, JSON.stringify(value)) }, accessKey)
  await page.reload()
  await expect(page.getByText('North Forty')).toBeVisible()
  const currentFence = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}') as { token: string; serverEpoch: number }, fenceKey)
  expect(currentFence.serverEpoch).toBe(3)

  await staleTab.unroute('https://*.supabase.co/**')
  await mockSupabase(staleTab, [farms[0]], [], false, 3)
  releaseRead()
  await staleReload
  await expect(staleTab.getByText('North Forty')).toBeVisible()
  const cachedFence = await page.evaluate(async ({ databaseName, key }) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open(databaseName); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
    try { return await new Promise<{ fenceToken?: string; serverEpoch?: number }>((resolve, reject) => { const request = database.transaction('workspaces').objectStore('workspaces').get(key); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) }) } finally { database.close() }
  }, { databaseName: `farm-rx-offline-v1-${projectRef}`, key: `${projectRef}:${userId}:${farmA}:fields` })
  expect(cachedFence).toMatchObject({ fenceToken: currentFence.token, serverEpoch: 3 })
  await staleTab.close()
})

test('an expired offline workspace fails closed with a useful connection message', async ({ page, context }) => {
  await seedSession(context)
  await mockSupabase(page, [farms[0]])
  await page.goto('/fields')
  await expect(page.getByText('North Forty')).toBeVisible()
  await page.evaluate(async ({ databaseName, key, cachedAt }) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open(databaseName); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
    try {
      const transaction = database.transaction('workspaces', 'readwrite')
      const store = transaction.objectStore('workspaces')
      const value = await new Promise<Record<string, unknown>>((resolve, reject) => { const request = store.get(key); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
      store.put({ ...value, cachedAt })
      await new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error) })
    } finally { database.close() }
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) await new Promise<void>((resolve) => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }))
  }, { databaseName: `farm-rx-offline-v1-${projectRef}`, key: `${projectRef}:${userId}:${farmA}:fields`, cachedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1_000).toISOString() })
  await page.unroute('https://*.supabase.co/**')
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText('This offline copy is too old to show safely. Connect to update it.')).toBeVisible()
})

test('two tabs append notification work without losing either operation', async ({ page, context }) => {
  await seedSession(context)
  const notifications = [
    { id: notificationA, farm_id: farmA, user_id: userId, category: 'general', title: 'First tab alert', body: null, link: '/notifications', dedupe_key: null, read_at: null, created_by: userId, created_at: now },
    { id: notificationB, farm_id: farmA, user_id: userId, category: 'general', title: 'Second tab alert', body: null, link: '/notifications', dedupe_key: null, read_at: null, created_by: userId, created_at: now },
  ]
  const other = await context.newPage()
  await mockSupabase(page, [farms[0]], notifications)
  await mockSupabase(other, [farms[0]], notifications)
  await Promise.all([page.goto('/notifications'), other.goto('/notifications')])
  await Promise.all([expect(page.getByText('First tab alert')).toBeVisible(), expect(other.getByText('Second tab alert')).toBeVisible()])
  await context.setOffline(true)
  await Promise.all([
    page.locator('.notification-row').filter({ hasText: 'First tab alert' }).getByRole('button', { name: 'Mark read' }).click(),
    other.locator('.notification-row').filter({ hasText: 'Second tab alert' }).getByRole('button', { name: 'Mark read' }).click(),
  ])
  const queueKey = `farm-rx-notifications-write-queue:v1:${projectRef}:${userId}:${farmA}`
  await expect.poll(() => page.evaluate((key) => (JSON.parse(localStorage.getItem(key) ?? '{}') as { entries?: unknown[] }).entries?.length ?? 0, queueKey)).toBe(2)
  const envelope = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}') as { entries?: Array<{ operationId: string; ids: string[] }> }, queueKey)
  expect(envelope.entries).toHaveLength(2)
  expect(new Set(envelope.entries?.map((entry) => entry.operationId)).size).toBe(2)
  expect(new Set(envelope.entries?.flatMap((entry) => entry.ids))).toEqual(new Set([notificationA, notificationB]))
  await other.close()
})

test('TradingView runs only inside an opaque sandbox and cannot reach Farm Rx storage', async ({ page, context }) => {
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]], [], true)
  await page.route('https://s3.tradingview.com/external-embedding/embed-widget-mini-symbol-overview.js', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/javascript', body: `document.documentElement.dataset.widgetScript='executed';try{parent.__farmRxWidgetEscaped=true}catch(e){}try{parent.localStorage.setItem('farm-rx-widget-escape','bad')}catch(e){}` })
  })
  await page.goto('/grain')
  const marketHeading = page.getByRole('heading', { name: 'Futures prices' })
  await expect(marketHeading).toBeVisible()
  await marketHeading.scrollIntoViewIfNeeded()
  // Only the futures for crops the farm has an estimate for: this farm grows corn, so the front month
  // and the new-crop month. Every tile that is shown is still checked for the sandbox.
  const widgets = page.locator('iframe.market-quote__widget')
  await expect(widgets).toHaveCount(2)
  await expect(page.locator('.market-quote__heading strong')).toHaveText(['Corn', 'Corn'])
  for (let index = 0; index < 2; index += 1) {
    await expect(widgets.nth(index)).toHaveAttribute('sandbox', 'allow-scripts')
    await expect(widgets.nth(index)).toHaveAttribute('referrerpolicy', 'no-referrer')
  }
  await expect.poll(() => page.frameLocator('iframe.market-quote__widget').first().locator('html').getAttribute('data-widget-script')).toBe('executed')
  expect(await page.evaluate(() => ({ marker: (window as Window & { __farmRxWidgetEscaped?: boolean }).__farmRxWidgetEscaped, storage: localStorage.getItem('farm-rx-widget-escape') }))).toEqual({ marker: undefined, storage: null })
  expect(unexpected).toEqual([])
})

test('security headers keep first-party code and embedded market data narrowly scoped', async () => {
  const config = JSON.parse(readFileSync('vercel.json', 'utf8')) as { headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }> }
  const appRule = config.headers.find((rule) => rule.source.includes('?!market-quote-frame'))!
  const frameRule = config.headers.find((rule) => rule.source === '/market-quote-frame.html')!
  const headers = Object.fromEntries(appRule.headers.map(({ key, value }) => [key, value]))
  const frameHeaders = Object.fromEntries(frameRule.headers.map(({ key, value }) => [key, value]))
  const csp = headers['Content-Security-Policy']
  expect(csp).toContain("default-src 'self'")
  expect(csp).toContain("object-src 'none'")
  expect(csp).toContain("frame-ancestors 'none'")
  expect(csp).toContain('https://agvsozfbstpekuqxpqjr.supabase.co')
  expect(csp.match(/script-src[^;]*/)?.[0]).toBe("script-src 'self'")
  expect(frameHeaders['Content-Security-Policy']).toContain('https://s3.tradingview.com')
  expect(frameHeaders['Content-Security-Policy']).toContain("frame-ancestors 'self'")
  for (const directive of ['img-src', 'connect-src', 'frame-src']) expect(csp.match(new RegExp(`${directive}[^;]*`))?.[0]).not.toContain('tradingview')
  expect(csp.match(/frame-src[^;]*/)?.[0]).toBe("frame-src 'self'")
  expect(frameHeaders['Content-Security-Policy']).toContain("default-src 'none'")
  expect(csp).not.toContain("script-src *")
  expect(headers['Referrer-Policy']).toBe('no-referrer')
  expect(headers['X-Content-Type-Options']).toBe('nosniff')
  expect(headers['X-Frame-Options']).toBe('DENY')
})

test('installed PWA metadata supplies local raster and Apple icons', async () => {
  const vite = readFileSync('vite.config.ts', 'utf8'); const html = readFileSync('index.html', 'utf8')
  expect(vite).toContain("src: '/farm-rx-icon-192.png'"); expect(vite).toContain("src: '/farm-rx-icon-512.png'")
  expect(html).toContain('apple-touch-icon'); expect(readFileSync('public/farm-rx-icon-192.png').byteLength).toBeGreaterThan(100); expect(readFileSync('public/farm-rx-icon-512.png').byteLength).toBeGreaterThan(100); expect(readFileSync('public/apple-touch-icon.png').byteLength).toBeGreaterThan(100)
})

test('mobile navigation keeps five non-overlapping targets and exposes every destination', async ({ page, context }) => {
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]], [], true)
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/fields')
    await expect(page.getByText('North Forty')).toBeVisible()
    const nav = page.getByRole('navigation', { name: 'Farm Rx navigation' })
    const targets = nav.locator('.nav-link')
    await expect(targets).toHaveCount(5)
    await expect(nav.getByText('Today', { exact: true })).toBeVisible()
    await expect(nav.getByText('Grain', { exact: true })).toBeVisible()
    await expect(nav.getByText('Fields', { exact: true })).toBeVisible()
    await expect(nav.getByRole('button', { name: 'Record' })).toBeVisible()
    await expect(nav.getByRole('button', { name: 'More' })).toBeVisible()
    const boxes = await targets.evaluateAll((items) => items.map((item) => { const box = item.getBoundingClientRect(); return { left: box.left, right: box.right, width: box.width, height: box.height } }))
    expect(boxes.every((box) => box.width >= 48 && box.height >= 48)).toBeTruthy()
    expect(boxes.every((box, index) => index === 0 || box.left >= boxes[index - 1].right - 1)).toBeTruthy()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
    await nav.getByRole('button', { name: 'Record' }).click()
    const sheet = page.getByRole('region', { name: 'Record' })
    await expect(sheet.getByRole('list', { name: 'Record options' }).getByRole('button')).toHaveText(['Rain', 'Scouting note', 'Spray record', 'Task', 'Harvest', 'Grain delivery'])
    await sheet.getByRole('button', { name: 'Close record options' }).click()
    await expect(sheet).toHaveCount(0)
    await nav.getByRole('button', { name: 'More' }).click()
    const more = page.getByRole('region', { name: 'More Farm Rx destinations' })
    for (const label of ['Tasks', 'Weather', 'Inventory', 'Profitability', 'Equipment', 'Field Log', 'Scouting', 'Harvest', 'Programs', 'Alerts']) await expect(more.getByRole('link', { name: label })).toBeVisible()
    await expect(more.getByRole('link', { name: 'Grain' })).toHaveCount(0)
    await more.getByRole('button', { name: 'Close more navigation' }).click()
    await expect(more).toBeHidden()
  }
  expect(unexpected).toEqual([])
})

test('Today points to the actual service reminder, task, pass and low product without starting an edit', async ({ page, context }) => {
  await seedSession(context)
  const assignment = '00000000-0000-4000-8000-000000000611'
  const unexpected = await mockSupabase(page, [farms[0]], todayNotifications(farms[0]), true, 1, ownerProfile, userId, {}, {
    ...todayRows(farms[0]),
    program_assignment_tracker: [{
      assignment_id: assignment, farm_id: farmA, program_id: '00000000-0000-4000-8000-000000000612',
      program_name_snapshot: 'Corn program', program_kind_snapshot: 'chemical', assignment_status: 'active', template_revision: 1, current_template_revision: 1,
      crop_assignment_id: '00000000-0000-4000-8000-000000000051', field_id: fieldA, field_name: 'North Forty', commodity_id: commodityId,
      commodity_name: 'Corn', crop_year: 2026, planting_sequence: 1, planting_date: '2026-05-10', planted_acres: 80,
      passes: [{ assignment_id: assignment, id: passA, source_program_pass_id: '00000000-0000-4000-8000-000000000613', source_revision: 1,
        sequence: 1, name: 'Corn pass 2', pass_type: 'post', activity_type: 'spray', timing_label: null, target_date: null, planting_offset_days: 21,
        reminder_lead_days: 3, notes: null, due_on: farmToday(), due_source: 'planting_offset', is_field_override: false, status: 'planned',
        applied_on: null, applied_acres: null, skipped_on: null, skip_reason: null, cancelled_at: null, cancel_reason: null, application_record_id: null, products: [] }],
    }],
  })
  for (const [name, selector, text] of [
    ['Service overdue', '.list-row', 'Engine oil'], ['Task overdue', '.task-card', 'Fix the planter'],
    ['Program pass due', '.tracker-pass', 'Corn pass 2'], ['Low inventory', '.shelf-card', 'Atrazine 4L'],
  ]) {
    await page.goto('/today')
    await page.getByRole('region', { name: 'Next up' }).getByRole('link', { name: new RegExp(name) }).click()
    const target = page.locator(selector).filter({ hasText: text })
    await expect(target).toBeFocused()
    await expect(target).toBeInViewport()
    if (name === 'Service overdue') {
      await target.getByRole('button', { name: 'Go to service log' }).click()
      await expect(page.getByLabel('Work performed')).toBeFocused()
      await expect(page.getByLabel('Reset a reminder')).toHaveValue('')
    }
  }
  await page.getByRole('button', { name: 'Receive product' }).click()
  const product = page.locator('select[name="product"]')
  const newName = page.locator('input[name="newName"]')
  await expect(newName).toBeHidden()
  await product.selectOption('__new__')
  await expect(newName).toBeVisible()
  await page.locator('input[name="quantity"]').fill('2')
  await page.locator('input[name="vendor"]').fill('Test supplier')
  await newName.fill('   ')
  await page.getByRole('button', { name: 'Save delivery' }).click()
  await expect(newName).toBeFocused()
  await product.selectOption(productA)
  await expect(newName).toBeHidden()
  expect(unexpected).toEqual([])
})

test('a second delivery reuses the product just created', async ({ page, context }) => {
  await seedSession(context)
  const rows = todayRows(farms[0])
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, rows)
  const created: string[] = []
  const deliveries: string[] = []
  await page.route('**/rest/v1/inventory_products?*', async route => {
    const request = route.request()
    if (request.method() === 'GET' && new URL(request.url()).searchParams.has('id')) return fulfillJson(route, [])
    if (request.method() !== 'POST') return route.fallback()
    const product = { ...request.postDataJSON(), created_at: now, updated_at: now }
    expect(product.name).toBe('Sample product')
    created.push(product.id)
    rows.inventory_products!.push(product)
    await fulfillJson(route, [product])
  })
  await page.route('**/rest/v1/rpc/save_inventory_receipt_bundle', async route => {
    const { p_receipt, p_lines: [line] } = route.request().postDataJSON()
    expect(p_receipt.vendor_name).toBe('Test supplier')
    deliveries.push(line.product_id)
    await fulfillJson(route, {
      receipt: { ...p_receipt, farm_id: farmA, created_at: now, created_by: userId, cancelled_by: null, cancelled_at: null, cancellation_reason: null },
      lines: [{ ...line, receipt_id: p_receipt.id, inventory_units_per_entered_unit: 1, quantity_in_inventory_unit: line.entered_quantity }],
    })
  })
  await page.goto('/inventory')
  await page.getByRole('button', { name: 'Receive product' }).click()
  const product = page.locator('select[name="product"]')
  const quantity = page.locator('input[name="quantity"]')
  const vendor = page.locator('input[name="vendor"]')
  const save = page.getByRole('button', { name: 'Save delivery' })
  await product.selectOption('__new__')
  await page.locator('input[name="newName"]').fill('Sample product')
  await quantity.fill('2')
  await vendor.fill('   ')
  await save.click()
  await expect(vendor).toBeFocused()
  expect(created).toEqual([])
  await vendor.fill('Test supplier')
  await save.click()
  await expect(page.getByText('Delivery added to your on-hand count.')).toBeVisible()
  expect(created).toHaveLength(1)
  await expect(product).toHaveValue(created[0])
  await expect(page.locator('input[name="newName"]')).toBeHidden()
  await expect(quantity).toHaveValue('')
  await quantity.fill('3')
  await vendor.fill('Test supplier')
  await save.click()
  await expect(quantity).toHaveValue('')
  expect(deliveries).toEqual([created[0], created[0]])
  expect(created).toHaveLength(1)
  expect(unexpected).toEqual([])
})


async function mockMatrixCapabilityProbe(page: Page) {
  await page.route('**/rest/v1/rpc/replace_profitability_matrix_steps', async (route) => {
    const body = route.request().postDataJSON()
    expect(route.request().method()).toBe('POST')
    expect(body).toEqual({ p_farm_id: expect.any(String), p_budget_id: expect.any(String), p_steps: [], p_expected_steps: [] })
    expect(body.p_farm_id).not.toBe(farmA)
    await route.fulfill({ status: 403, json: { code: '42501', message: 'Permission to edit this farm' } })
  })
}

function populatedBudgetRows() {
  const budget = '00000000-0000-4000-8000-000000007101'
  const row = { farm_id: farmA, created_at: now, updated_at: now, notes: null }
  return {
    crop_budgets: [{ ...row, id: budget, crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null,
      name: 'Base', expected_yield_per_acre: 200, expected_price_per_bushel: 4.5, rp_coverage_pct: null, rp_aph_yield: null,
      rp_projected_price: null, rp_premium_per_acre: null, copied_from_budget_id: null }],
    budget_cost_lines: [{ ...row, id: '00000000-0000-4000-8000-000000007102', budget_id: budget, category: 'seed', label: 'Seed',
      university_default_amount: null, amount_per_acre: 120, source_kind: 'manual', source_record_id: null, sort_order: 0, equipment_period_start: null,
      equipment_period_end: null, equipment_total_source_amount: null, equipment_allocation_acres: null, equipment_included_row_count: null,
      equipment_excluded_null_cost_count: null, equipment_captured_at: null }],
    budget_field_allocations: [{ ...row, id: '00000000-0000-4000-8000-000000007103', budget_id: budget, crop_assignment_id: fieldA.slice(0, -2) + '31',
      allocated_acres: 50, expected_yield_override: null, expected_price_override: null }],
  }
}

test('Field costs stay unavailable until resolved and never pin inherited numbers on blur', async ({ page, context }) => {
  await seedSession(context)
  const rows = populatedBudgetRows()
  const allocation = rows.budget_field_allocations[0]
  const agreements = rowsFor('arrangements', farms[0])
  const fixtures = { ...rows, arrangements: [] as typeof agreements }
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, fixtures)
  await mockMatrixCapabilityProbe(page)
  await page.goto('/profitability/budgets')
  const card = page.locator('.allocation-card')
  const total = card.locator('.total-bar')
  await expect(total).toContainText('Unavailable')
  await expect(total).not.toContainText('$0.00')
  await expect(card.getByRole('button', { name: 'Remove' })).toBeVisible()
  fixtures.arrangements = agreements
  await page.reload()
  await expect(total).toContainText('$6,000.00')
  await expect(card.getByLabel('Yield')).toBeDisabled()
  await expect(card.getByLabel('Price')).toBeDisabled()
  allocation.allocated_acres = 80
  const changes: Record<string, unknown>[] = []
  await page.route('**/rest/v1/budget_field_allocations?**', async (route) => {
    const url = new URL(route.request().url())
    if (!url.searchParams.has('id')) return route.fallback()
    expect(url.searchParams.get('id')).toBe('eq.' + allocation.id)
    expect(url.searchParams.get('farm_id')).toBe('eq.' + farmA)
    if (route.request().method() === 'GET') return fulfillJson(route, [allocation])
    expect(route.request().method()).toBe('PATCH')
    expect(url.searchParams.get('updated_at')).toBe('eq.' + now)
    const change = route.request().postDataJSON()
    changes.push(change)
    Object.assign(allocation, change)
    await fulfillJson(route, allocation)
  })
  await page.reload()
  await expect(total).toContainText('$9,600.00')
  expect(await card.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  const yieldInput = card.getByLabel('Yield')
  const price = card.getByLabel('Price')
  for (const input of [card.getByLabel('Acres'), yieldInput, price]) {
    await input.focus()
    await input.blur()
  }
  rows.crop_budgets[0].expected_yield_per_acre = 220
  rows.crop_budgets[0].expected_price_per_bushel = 5.5
  await page.reload()
  await expect(yieldInput).toHaveValue('220')
  await expect(price).toHaveValue('5.5')
  await price.fill('0.0000001')
  await price.blur()
  await expect(price).toHaveValue('5.5')
  await expect(card.getByRole('alert')).toContainText('6 decimal places')
  await yieldInput.fill('210')
  await yieldInput.blur()
  const reset = card.getByRole('button', { name: 'Use budget yield and price' })
  await expect(reset).toBeVisible()
  expect(changes).toEqual([expect.objectContaining({ expected_yield_override: 210, expected_price_override: null })])
  await card.getByLabel('Acres').fill('50')
  await card.getByLabel('Acres').blur()
  await expect(card.getByRole('alert')).toContainText('Use the budget')
  await expect(card.getByLabel('Acres')).toHaveValue('80')
  allocation.allocated_acres = 50
  await page.reload()
  await expect(total).toContainText('Unavailable')
  await reset.click()
  await expect(total).toContainText('$6,000.00')
  await expect(yieldInput).toHaveValue('220')
  expect(changes[1]).toMatchObject({ expected_yield_override: null, expected_price_override: null })
  expect(changes).toHaveLength(2)
  expect(unexpected).toEqual([])
})

test('A changed crop year can be detached without deleting the field', async ({ page, context }) => {
  await seedSession(context)
  const rows = populatedBudgetRows()
  rows.crop_budgets[0].crop_year = 2027
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, rows)
  await mockMatrixCapabilityProbe(page)
  const allocation = rows.budget_field_allocations[0]
  await page.route('**/rest/v1/budget_field_allocations?**', async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    expect(exactQuery(new URL(route.request().url()), { select: 'id', id: 'eq.' + allocation.id, farm_id: 'eq.' + farmA })).toBe(true)
    rows.budget_field_allocations.splice(0, 1)
    await fulfillJson(route, [{ id: allocation.id }])
  })
  await page.goto('/profitability/budgets')
  const card = page.locator('.allocation-card')
  const remove = card.getByRole('button', { name: 'Remove allocation' })
  await expect(card).toContainText('Unavailable until')
  await remove.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('North Forty')
  await dialog.getByRole('button', { name: 'Go back' }).click()
  await expect(remove).toBeVisible()
  expect(rows.budget_field_allocations).toHaveLength(1)
  await remove.click()
  await dialog.getByRole('button', { name: 'Remove allocation' }).click()
  await expect(remove).toHaveCount(0)
  await expect(card.locator('.total-bar')).toHaveCount(0)
  expect(rows.budget_field_allocations).toHaveLength(0)
  expect(unexpected).toEqual([])
})

test('Budget costs reject missing amounts and protect adjacent edits during a save', async ({ page, context }) => {
  await seedSession(context)
  const rows = populatedBudgetRows()
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, rows)
  await mockMatrixCapabilityProbe(page)
  const line = rows.budget_cost_lines[0]
  const writes: number[] = []
  let release!: () => void
  const saving = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/rest/v1/budget_cost_lines?**', async (route) => {
    const url = new URL(route.request().url())
    if (!url.searchParams.has('id')) return route.fallback()
    expect(url.searchParams.get('farm_id')).toBe('eq.' + farmA)
    expect(url.searchParams.get('id')).toBe('eq.' + line.id)
    if (route.request().method() === 'GET') return fulfillJson(route, [line])
    expect(route.request().method()).toBe('PATCH')
    expect(url.searchParams.get('updated_at')).toBe('eq.' + now)
    line.amount_per_acre = route.request().postDataJSON().amount_per_acre
    writes.push(line.amount_per_acre)
    if (writes.length === 1) await saving
    line.label = route.request().postDataJSON().label
    await fulfillJson(route, line)
  })
  await page.goto('/profitability/budgets')
  await page.getByLabel('Budget name', { exact: true }).press('Tab')
  await expect(page.getByLabel('Crop year', { exact: true })).toBeFocused()
  await page.getByLabel('Expected yield (bu/ac)', { exact: true }).press('Tab')
  await expect(page.getByLabel('Expected net price ($/bu)', { exact: true })).toBeFocused()
  const amount = page.getByLabel('Seed dollars per acre')
  for (const invalid of ['', '  ', '-1', 'Infinity', 'oops', '0.00001', '10000000000']) {
    await amount.fill(invalid)
    await amount.blur()
    await expect(amount).toHaveValue('120')
    await expect(page.getByText(/Cost unchanged/)).toBeVisible()
  }
  await page.getByLabel('New cost name').fill('Second seed')
  await page.getByLabel('New cost dollars per acre').fill('   ')
  await page.getByRole('button', { name: 'Add cost', exact: true }).click()
  await expect(page.getByText('Enter a cost name and dollars per acre with up to 4 decimal places.')).toBeVisible()
  const name = page.getByLabel('Seed name', { exact: true })
  await amount.fill('0')
  await amount.blur()
  try {
    await expect.poll(() => writes.length).toBe(1)
    await expect(name).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Add cost', exact: true })).toBeDisabled()
  } finally { release() }
  await expect(page.locator('.allocation-card .total-bar')).toContainText('$0.00')
  await expect(name).toBeEnabled()
  await name.fill('Corn seed')
  await name.blur()
  await expect(page.getByLabel('Corn seed dollars per acre')).toHaveValue('0')
  expect(writes).toEqual([0, 0])
  expect(unexpected).toEqual([])
})

test('A populated budget fits a small phone and keeps field columns for printing', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 844 })
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, populatedBudgetRows())
  await mockMatrixCapabilityProbe(page)
  await page.goto('/profitability/budgets')
  const toggle = page.getByRole('button', { name: 'Hide Seed costs' })
  await expect(toggle).toBeVisible()
  await expect(toggle).toHaveCSS('height', '48px')
  await toggle.click()
  await expect(page.getByRole('button', { name: 'Show Seed costs' })).toBeVisible()
  await page.getByText('Reports', { exact: true }).click()
  await page.getByRole('button', { name: /Open banker report/ }).click()
  const report = page.getByRole('dialog')
  await expect(report.getByText('North Forty', { exact: true })).toBeVisible()
  expect(await report.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  const fields = page.locator('.banker-report [aria-label="By field"] table')
  await expect(fields).toHaveCSS('display', 'block')
  await page.emulateMedia({ media: 'print' })
  await expect(fields).toHaveCSS('display', 'table')
  await expect(fields).toHaveCSS('visibility', 'visible')
  expect(unexpected).toEqual([])
})

async function mockPlanSave(page: Page, settings: Record<string, unknown>[], targets: unknown[], loseReceipt = false) {
  let revision = 0
  await page.route('**/rest/v1/rpc/save_marketing_plan_and_targets', async route => {
    const { p_expected_settings_updated_at, p_expected_targets, p_new_targets, ...params } = route.request().postDataJSON()
    expect(p_expected_settings_updated_at).toBe(settings[0]?.updated_at ?? null)
    expect(params).toMatchObject({ p_farm_id: farmA, p_commodity_id: commodityId })
    expect(p_expected_targets).toEqual(targets.map(row => {
      const { id, updated_at } = row as Record<string, unknown>
      return { id, updated_at }
    }))
    const updated_at = new Date(Date.parse(now) + ++revision * 1000).toISOString()
    settings[0] = { ...Object.fromEntries(Object.entries(params).map(([name, value]) => [name.slice(2), value])),
      id: '00000000-0000-4000-8000-000000007256', created_at: now, updated_at }
    const saved = p_new_targets.map((item: object) => ({ ...item, created_at: now, updated_at }))
    targets.push(...saved)
    if (loseReceipt) return route.fulfill({ status: 502, json: { message: 'Saved, but the confirmation was lost' } })
    await fulfillJson(route, { settings: settings[0], targets: saved })
  })
  return () => revision
}

async function cornPlanFixture(page: Page, context: BrowserContext, overrides: Partial<Record<string, unknown[]>> = {}) {
  await seedSession(context)
  const farm = farms[0]
  const id = '00000000-0000-4000-8000-000000007240'
  const estimate = { ...grainRows('production_estimates', farm)![0], crop_year: 2027, planted_acres: 1000, aph_yield: 180, expected_bushels: 180000, actual_bushels: null, drives_math: 'projected' }
  const row = { farm_id: farmA, created_at: now, updated_at: now, notes: null }
  const budget = { ...row, id, crop_year: 2027, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null,
    name: 'Corn 200', expected_yield_per_acre: 200, expected_price_per_bushel: 4.60, rp_coverage_pct: null, rp_aph_yield: null,
    rp_projected_price: null, rp_premium_per_acre: null, copied_from_budget_id: null, marketing_active: true, profit_goal_per_acre: 50, delivery_cost_per_bushel: 0.15 }
  const cost = { ...row, id: '00000000-0000-4000-8000-000000007241', budget_id: id, category: 'custom', label: 'Illustrative budget',
    university_default_amount: null, amount_per_acre: 900, source_kind: 'manual', source_record_id: null, sort_order: 0, equipment_period_start: null,
    equipment_period_end: null, equipment_total_source_amount: null, equipment_allocation_acres: null, equipment_included_row_count: null,
    equipment_excluded_null_cost_count: null, equipment_captured_at: null }
  const contracts: Record<string, unknown>[] = []
  const settings: Record<string, unknown>[] = []
  const targets: Record<string, unknown>[] = []
  const estimates = [estimate]
  const cashBids: Record<string, unknown>[] = []
  const unexpected = await mockSupabase(page,[farm],[],true,1,ownerProfile,userId,{},{
    fields: [{ ...rowsFor('fields', farm)[0], total_acres: 1000 }],
    crop_assignments: [{ ...rowsFor('crop_assignments', farm)[0], crop_year: 2027, planted_acres: 1000, expected_yield_per_acre: 200 }],
    production_estimates:estimates, cash_bids:cashBids, grain_contracts:contracts, marketing_plan_targets: targets, marketing_plan_settings: settings, crop_budgets:[budget], budget_cost_lines:[cost],
    ...overrides,
  })
  const planWrites = await mockPlanSave(page, settings, targets)
  return { farm, estimate, estimates, contracts, settings, targets, planWrites, unexpected, budget, cashBids }
}

test('Today shows only a matching 2027 cash bid, recalculates profit and opens that exact marketing budget', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date(now))
  const { farm, cashBids, budget, planWrites, unexpected } = await cornPlanFixture(page, context)
  const marketing = page.locator('.today-marketing-summary')
  const extraReads: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (/profitability_matrix_steps|budget_field_allocations/.test(url.pathname) ||
        (url.pathname.endsWith('/equipment') && url.searchParams.get('select') === 'id,farm_id,name,status')) extraReads.push(url.pathname)
  })
  const wrongYear = todayRows(farm).cash_bids![0] as Record<string, unknown>
  cashBids.push(wrongYear)
  await page.goto('/today')
  await expect(marketing).toContainText('Budget bid')
  await expect(marketing).toContainText('$4.75')
  await expect(marketing).toContainText('72,000')
  await expect(marketing).toContainText('$5.15')
  await expect(marketing).toContainText('$5.43')
  await expect(marketing).toContainText('180,000')
  await expect(marketing).not.toContainText('$4.07')
  cashBids.push({ ...wrongYear, id: '00000000-0000-4000-8000-000000007249', bid_date: '2026-07-15', cash_price: 5.250125,
    elevator: 'Home elevator', delivery_start: '2027-10-01', delivery_end: '2027-10-31' })
  await page.reload()
  await expect(marketing).toContainText('Home elevator')
  await expect(marketing).toContainText('$5.250125/bu')
  await expect(page.locator('.today-grain-line')).toContainText('$5.250125')
  await expect(marketing).toContainText('$18,022.50')
  await expect(marketing).not.toContainText('72,000')
  expect(extraReads).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await marketing.getByRole('link', { name: 'Review marketing plan' }).click()
  await expect(page.locator('.marketing-plan-builder')).toContainText(budget.name)
  const summary = page.locator('.marketing-plan-builder .marketing-position-summary')
  await expect(summary).toContainText('Home elevator')
  const trial = summary.getByLabel('Local bid for unpriced grain')
  await expect(trial).toHaveValue('5.250125')
  await expect(summary).toContainText('At your $5.250125/bu bid')
  await expect(summary).toContainText('$18,022.50 total')
  await trial.fill('5.2501251')
  await expect(summary.getByRole('alert')).toContainText('six decimals')
  await trial.fill('5.25001')
  await expect(summary).toContainText('$18,001.80 total')
  await trial.fill('5.25')
  await expect(summary).toContainText('$18,000.00 total')
  await trial.fill('')
  await expect(summary).toContainText('-$72,000.00 total')
  await expect(page.locator('.template-bar')).toHaveCount(0)
  await expect(page.getByLabel('Crop and year').first().locator('option:checked')).toContainText('2027')
  expect(planWrites()).toBe(0)
  expect(unexpected).toEqual([])
})

test('2027 corn can save limits first, compare storage options and move one delivery without pricing grain', async ({ page, context }) => {
  const { settings, targets, planWrites, unexpected } = await cornPlanFixture(page, context)
  await page.goto('/grain/plan')
  const plan = page.locator('.marketing-plan-builder')
  const save = plan.getByRole('button', { name: 'Save marketing plan' })
  const confirm = page.getByRole('dialog').getByRole('button', { name: 'Confirm plan' })
  const pattern = plan.getByLabel('Monthly pattern')
  const storage = plan.getByRole('region', { name: 'Storage options' })
  await pattern.selectOption('')
  await plan.getByLabel('Expected harvest month').selectOption('10')
  await plan.getByText('Storage, cash and delivery dates').click()
  await plan.getByLabel('Maximum storage capacity').fill('100000')
  await expect(storage).toContainText('80,000 bu')
  await expect(storage.getByRole('button')).toHaveCount(0)
  await save.click()
  await expect(page.getByRole('dialog')).toContainText('Total planned 0%')
  await page.getByRole('button', { name: 'Go back' }).click()
  expect(planWrites()).toBe(0)
  await save.click()
  await confirm.click()
  await expect(plan).toContainText('Marketing plan saved')
  expect([planWrites(), targets.length]).toEqual([1, 0])
  await page.reload()
  await expect(pattern).toHaveValue('')
  await expect(save).toBeDisabled()
  await pattern.selectOption('balanced')
  await plan.getByText('Storage, cash and delivery dates').click()
  const march = plan.getByLabel('Expected delivery for 2027-03-01')
  await march.fill('2027-12')
  await plan.getByLabel('Expected payment for 2027-03-01').fill('2028-01-05')
  await storage.getByLabel(/commercial storage rate/i).fill('0.25')
  await expect(storage).toContainText('$20,000.00')
  await storage.getByLabel(/additional harvest delivery/i).fill('80000')
  await expect(storage).toContainText(/\b0 bu/)
  expect(planWrites()).toBe(1)
  const move = storage.getByLabel('Planned target for harvest delivery')
  await expect(move.locator('option')).toHaveCount(4)
  await move.selectOption('2027-03-01')
  await storage.getByRole('button', { name: /delivery at harvest/i }).click()
  await expect(march).toHaveValue('2027-10')
  await expect(plan.getByLabel('Expected payment for 2027-03-01')).toHaveValue('2028-01-05')
  await expect(storage).toContainText('62,000 bu')
  await expect(storage).toContainText('$15,500.00')
  await expect(move.locator('option')).toHaveCount(3)
  await expect(move).not.toHaveValue('2027-03-01')
  expect(settings[0].timing_by_month).toEqual({})
  await save.click()
  await confirm.click()
  await expect(plan).toContainText('Your saved targets')
  expect(settings[0].timing_by_month).toEqual({ '2027-03-01': { delivery_month: '2027-10-01', payment_date: '2028-01-05' } })
  expect([planWrites(), targets.length]).toEqual([2, 5])
  await page.reload()
  const settingsSummary = plan.getByText('Plan settings, limits and dates')
  await expect(settingsSummary).toContainText('62,000 bu over storage capacity')
  await expect(storage).toBeHidden()
  await settingsSummary.click()
  await expect(storage).toContainText('62,000 bu')
  await expect(storage.getByLabel(/commercial storage rate/i)).toHaveValue('')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  expect(unexpected).toEqual([])
})

test('2027 corn follows current production, preserves bids and separates pricing from payment', async ({ page, context }) => {
  const { farm, estimate, estimates, contracts, settings, targets, planWrites, unexpected } = await cornPlanFixture(page, context)
  await page.goto('/grain/plan')
  const plan = page.locator('.marketing-plan-builder')
  await expect(plan.locator('.marketing-position-summary')).toContainText('$5.43/bu')
  await plan.getByLabel('Local bid for unpriced grain').fill('5.43')
  await expect(plan.locator('.marketing-position-summary')).toContainText('$50.40/ac ($50,400.00 total)')
  await expect(plan).toContainText('Check that $900.00/ac covers all costs')
  await expect(plan).toContainText('108,000 bu')
  await expect(plan).toContainText('$30.24/ac')
  const prices = plan.getByLabel(/Cash target for/)
  await expect(prices).toHaveCount(5)
  for (const price of await prices.all()) await price.fill('4.90')
  await expect(plan).toContainText('-$27.00/ac')
  await plan.getByRole('button', { name: /Use current estimate/ }).click()
  await expect(plan).toContainText('$30.24/ac')
  for (const price of await prices.all()) await price.fill('4.90')
  await plan.getByLabel('Expected harvest month').selectOption('10')
  const limit = plan.getByLabel('Maximum sold before harvest')
  const add = plan.getByRole('button', { name: 'Save marketing plan' })
  await limit.fill('40')
  await expect(add).toBeDisabled()
  await expect(plan).toContainText('Move 5% of the crop (9,000 bu) to harvest or later')
  await plan.getByLabel('Target amount for 2027-09-01').fill('10')
  await plan.getByLabel('Target amount for 2027-11-01').fill('20')
  await plan.getByText('Storage, cash and delivery dates').click()
  const cutoff = plan.getByLabel('Cash needed by')
  await cutoff.fill('2027-06-30')
  await plan.getByLabel('Cash amount needed').fill('185000')
  await plan.getByLabel('Maximum storage capacity').fill('100000')
  await expect(plan).toContainText('Estimated target proceeds: $0.00')
  await plan.getByLabel('Expected delivery for 2027-03-01').fill('2027-10')
  const payment = plan.getByLabel('Expected payment for 2027-03-01')
  await payment.fill('2027-09-30')
  await expect(add).toBeDisabled()
  await payment.fill('2027-11-01')
  await expect(plan).toContainText('Storage at harvest: 162,000 bu')
  await expect(plan).toContainText('Estimated target proceeds: $0.00')
  await cutoff.fill('2027-11-01')
  await expect(plan).toContainText('Estimated target proceeds: $85,500.00')
  await expect(plan).toContainText('$185,000.00 still needed')
  await add.click()
  await expect(page.getByRole('dialog')).toContainText('Settings and targets save together.')
  await expect(page.getByRole('dialog')).toContainText('108,000 bu at $4.90/bu')
  await expect(page.getByRole('dialog')).toContainText('short 62,000 bu')
  await expect(page.getByRole('dialog')).toContainText('No sale or payment is recorded.')
  expect(planWrites()).toBe(0)
  await expect(page.getByRole('dialog')).toContainText('Check that $900.00/ac covers all costs')
  contracts.push({ ...todayRows(farm).grain_contracts![0] as object, crop_year: 2027, bushels: 40000, delivery_start: '2027-10-01', delivery_end: '2027-11-30' })
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm plan' }).click()
  await expect(plan).toContainText('Reopen your plan')
  expect(targets).toHaveLength(0)
  expect(settings).toHaveLength(0)
  contracts.length = 0
  // No separate settings write is allowed when the combined transaction is unavailable.
  await page.route('**/rest/v1/rpc/save_marketing_plan_and_targets', route => route.fulfill({
    status: 404, json: { code: 'PGRST202', message: 'Missing function' },
  }), { times: 1 })
  await add.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm plan' }).click()
  await expect(plan.getByRole('alert')).toContainText(/update/i)
  expect([planWrites(), settings.length, targets.length]).toEqual([0, 0, 0])
  await expect(cutoff).toHaveValue('2027-11-01')
  await add.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm plan' }).click()
  await expect(plan).toContainText('Your saved targets')
  await expect(plan).toContainText('-$27.00/ac')
  expect(targets).toHaveLength(5)
  expect(planWrites()).toBe(1)
  expect(settings[0]).toMatchObject({ cash_need_amount: 185000, storage_capacity_bushels: 100000, pre_harvest_limit_pct: 40, harvest_month: 10 })
  const previousId = '00000000-0000-4000-8000-000000007242'
  estimates.push({ ...estimate, id: previousId, crop_year: 2026 })
  Object.assign(estimate, { aph_yield: 200, expected_bushels: 200000 })
  await page.reload()
  await expect(plan).toContainText('$4.90/bu')
  await expect(limit).toBeHidden()
  await expect(page.locator('.month-cell')).toHaveCount(5)
  await page.getByRole('button', { name: 'Show all 36 months' }).click()
  await expect(page.locator('.month-cell')).toHaveCount(36)
  await page.getByRole('button', { name: 'Show target months' }).click()
  await expect(page.locator('.month-cell.planned')).toHaveCount(5)
  const reportMonths = page.locator('.actual-plan-card > .table-scroll tbody tr')
  await expect(reportMonths).toHaveCount(5)
  await page.getByRole('button', { name: 'Show all months in report' }).click()
  await expect(reportMonths).toHaveCount(36)
  await page.getByRole('button', { name: 'Show active months' }).click()
  await expect(reportMonths).toHaveCount(5)
  await plan.getByText('Plan settings, limits and dates').click()
  await expect(limit).toHaveValue('40')
  await plan.getByText('Storage, cash and delivery dates').click()
  await expect(payment).toHaveValue('2027-11-01')
  await expect(plan).toContainText('Estimated target proceeds: $95,000.00')
  await expect(plan).toContainText('$185,000.00 still needed')
  await expect(plan).toContainText('40,218 additional bushels')
  await cutoff.fill('2027-06-30')
  await add.click()
  await expect(page.getByRole('dialog')).toContainText('Monthly targets stay the same.')
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm plan' }).click()
  await expect(plan).toContainText('Marketing plan saved. Monthly targets are unchanged.')
  await expect(add).toBeDisabled()
  const crop = page.getByLabel('Crop and year').first()
  await crop.selectOption(previousId)
  await expect(plan).toContainText('Choose one active crop budget')
  await crop.selectOption(estimate.id)
  await plan.getByText('Plan settings, limits and dates').click()
  await plan.getByText('Storage, cash and delivery dates').click()
  await expect(cutoff).toHaveValue('2027-06-30')
  await limit.fill('42')
  await add.click()
  await expect(page.getByRole('dialog')).toContainText('Monthly targets stay the same.')
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm plan' }).click()
  await expect(plan).toContainText('Marketing plan saved. Monthly targets are unchanged.')
  await expect(add).toBeDisabled()
  expect(planWrites()).toBe(3)
  expect(settings[0].pre_harvest_limit_pct).toBe(42)
  await page.reload()
  await plan.getByText('Plan settings, limits and dates').click()
  await expect(limit).toHaveValue('42')
  await plan.getByText('Storage, cash and delivery dates').click()
  await expect(cutoff).toHaveValue('2027-06-30')
  await expect(plan).toContainText('Estimated target proceeds: $0.00')
  expect(targets).toHaveLength(5)
  contracts.push({ ...todayRows(farm).grain_contracts![0] as object, crop_year: 2027, bushels: 40000, delivery_start: '2027-10-01', delivery_end: '2027-11-30' })
  await page.reload()
  const summary = plan.locator('.marketing-position-summary')
  await expect(summary).toContainText('$4.77/bu')
  await expect(summary).toContainText('$5.08/bu')
  await plan.getByLabel('Local bid for unpriced grain').fill('4.75')
  await expect(summary).toContainText('-$2.00/ac (-$2,000.00 total)')
  await expect(plan.locator('.plan-price-months')).toContainText('$4.90/bu')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  expect(unexpected).toEqual([])
})

test('Preplant short-crop calculation matches measured harvest on the same budget', async ({ page, context }) => {
  await seedSession(context)
  const farm = farms[0]
  const id = '00000000-0000-4000-8000-000000007240'
  const estimate = { ...grainRows('production_estimates', farm)![0], planted_acres: 1000, aph_yield: 200, expected_bushels: 200000, actual_bushels: 180000, drives_math: 'projected' }
  const contract = { ...(todayRows(farm).grain_contracts![0] as object), bushels: 80000, cash_price: 4.80 }
  const row = { farm_id: farmA, created_at: now, updated_at: now, notes: null }
  const budget = { ...row, id, crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null,
    name: 'Corn 200', expected_yield_per_acre: 200, expected_price_per_bushel: 4.75, rp_coverage_pct: null, rp_aph_yield: null,
    rp_projected_price: null, rp_premium_per_acre: null, copied_from_budget_id: null, marketing_active: true, profit_goal_per_acre: 50, delivery_cost_per_bushel: 0 }
  const cost = { ...row, id: '00000000-0000-4000-8000-000000007241', budget_id: id, category: 'land', label: 'Illustrative budget',
    university_default_amount: null, amount_per_acre: 900, source_kind: 'manual', source_record_id: null, sort_order: 0, equipment_period_start: null,
    equipment_period_end: null, equipment_total_source_amount: null, equipment_allocation_acres: null, equipment_included_row_count: null,
    equipment_excluded_null_cost_count: null, equipment_captured_at: null }
  const unexpected = await mockSupabase(page,[farm],[],true,1,ownerProfile,userId,{},{
    fields: [{ ...rowsFor('fields', farm)[0], total_acres: 1000 }],
    crop_assignments: [{ ...rowsFor('crop_assignments', farm)[0], planted_acres: 1000, expected_yield_per_acre: 200 }],
    production_estimates:[estimate], grain_contracts:[contract], crop_budgets:[budget], budget_cost_lines:[cost],
  })
  await page.goto('/grain/plan')
  const goals = page.locator('.grain-plan-goals')
  await expect(goals).toContainText('$4.30')
  await expect(goals).toContainText('$5.16')
  estimate.drives_math = 'actual'
  await page.reload()
  await expect(goals).toContainText('To break even: $5.16')
  await expect(goals).toContainText('$5.66')
  await goals.getByLabel('What if production drops').fill('60')
  await expect(goals).toContainText('8,000 bu short of commitments')
  contract.bushels = 190000
  await page.route('**/rest/v1/rpc/replace_profitability_matrix_steps', route => route.fulfill({ status: 403, json: { code: '42501', message: 'Permission to edit this farm' } }))
  await page.goto('/profitability?budget=' + id + '#targets')
  await page.locator('#targets').getByLabel('Explore').selectOption('sales')
  await expect(page.locator('#targets')).toContainText('Actual harvest · 180,000 bu')
  await expect(page.locator('#targets')).toContainText('10,000 bu short of commitments')
  await expect(page.locator('.matrix-answer')).toContainText('Short crop')
  expect(unexpected).toEqual([])
})

test('Preplant cash target can start a firm offer draft without saving a sale', async ({ page, context }) => {
  await seedSession(context)
  const rows = todayRows(farms[0])
  const saved = { ...(rows.marketing_plan_targets![0] as object), target_price: 4.9 }
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, { ...rows, marketing_plan_targets: [saved] })
  await page.goto('/grain/offers')
  await page.getByRole('button', { name: 'Add firm offer' }).click()
  const form = page.locator('.firm-offer-form')
  await form.getByLabel('Start from a cash target').selectOption({ index: 1 })
  await expect(form.getByLabel('Bushels', { exact: true })).toHaveValue('1520')
  await expect(form.locator('input[type=number]').first()).toHaveValue('4.9')
  await expect(form.getByLabel('Buyer')).toHaveValue('')
  expect(unexpected).toEqual([])
})

test('Preplant budget starts with the farmer’s own costs and generates price scenarios', async ({ page, context }) => {
  await seedSession(context)
  const budgets: Record<string, unknown>[] = []
  const steps: Record<string, unknown>[] = []
  const costs: Record<string, unknown>[] = []
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, {
    crop_budgets: budgets, profitability_matrix_steps: steps, budget_cost_lines: costs,
  })
  await page.route('**/rest/v1/rpc/replace_profitability_matrix_steps', route => route.fulfill({ status: 403, json: { code: '42501', message: 'Permission to edit this farm' } }))
  await page.route('**/rest/v1/rpc/create_crop_budget_with_matrix', async route => {
    const { p_budget, p_matrix_steps } = route.request().postDataJSON()
    expect(p_budget).toMatchObject({ farm_id: farmA, commodity_id: commodityId, expected_yield_per_acre: 200, expected_price_per_bushel: 4.75 })
    const created = { ...p_budget, created_at: now, updated_at: now, marketing_active: false, profit_goal_per_acre: 0, delivery_cost_per_bushel: 0 }
    budgets.push(created)
    for (const step of p_matrix_steps) steps.push({ ...step, step_order: step.sort_order })
    await fulfillJson(route, created)
  })
  await page.route('**/rest/v1/budget_cost_lines?*', async route => {
    const id = new URL(route.request().url()).searchParams.get('id')
    if (route.request().method() === 'GET' && id) return fulfillJson(route, costs.filter(row => 'eq.' + row.id === id))
    if (route.request().method() !== 'POST') return route.fallback()
    const line = route.request().postDataJSON()
    expect(line).toMatchObject({ farm_id: farmA, budget_id: budgets[0]?.id, amount_per_acre: 900 })
    const created = { ...line, created_at: now, updated_at: now, equipment_period_start: null, equipment_period_end: null,
      equipment_total_source_amount: null, equipment_allocation_acres: null, equipment_included_row_count: null,
      equipment_excluded_null_cost_count: null, equipment_captured_at: null }
    costs.push(created)
    await fulfillJson(route, created)
  })
  await page.goto('/profitability/budgets')
  await page.getByLabel('Crop for new budget').selectOption(commodityId)
  const start = page.getByRole('button', { name: 'Start with my numbers' })
  await expect(start).toBeDisabled()
  await expect(page.getByRole('button', { name: /U of I.*2027/ })).toBeEnabled()
  await expect(page.getByRole('button', { name: /Purdue.*2027/ })).toBeEnabled()
  const yieldInput = page.getByLabel('Expected yield (bu/ac)')
  const netPrice = page.getByLabel('Expected net price ($/bu)')
  await yieldInput.fill('abc')
  await netPrice.fill('4.75')
  await expect(start).toBeDisabled()
  await yieldInput.fill('200')
  await netPrice.fill('Infinity')
  await expect(start).toBeDisabled()
  await netPrice.fill('4.7500001')
  await expect(start).toBeDisabled()
  await netPrice.fill('4.75')
  await start.click()
  await page.getByLabel('New cost name').fill('All production costs')
  await page.getByLabel('New cost category').selectOption('custom')
  await page.getByLabel('New cost dollars per acre').fill('900')
  await page.getByRole('button', { name: 'Add cost', exact: true }).click()
  await expect(page.locator('.cost-table')).toContainText('$4.50')
  await page.getByRole('button', { name: 'Plan prices' }).click()
  await expect(page.locator('.target-prices dd')).toHaveText(['$4.50/bu','$4.75/bu','$4.75/bu'])
  await expect(page.locator('.profit-matrix button').first()).toBeVisible()
  expect(budgets).toHaveLength(1)
  expect(costs).toHaveLength(1)
  expect(unexpected).toEqual([])
})

test('Preplant targets use the chosen budget and preserve sales while exploring each chart', async ({ page, context }, testInfo) => {
  await seedSession(context)
  const id = '00000000-0000-4000-8000-000000007201'
  const row = { farm_id: farmA, created_at: now, updated_at: now, notes: null }
  const base = { ...row, id, crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null,
    name: 'Preplant corn', expected_yield_per_acre: 200, expected_price_per_bushel: 4.75, rp_coverage_pct: null, rp_aph_yield: null,
    rp_projected_price: null, rp_premium_per_acre: null, copied_from_budget_id: null, marketing_active: false, profit_goal_per_acre: 0, delivery_cost_per_bushel: 0 }
  const costs = { ...row, id: '00000000-0000-4000-8000-000000007203', budget_id: id, category: 'land', label: 'Illustrative budget',
    university_default_amount: null, amount_per_acre: 900, source_kind: 'manual', source_record_id: null, sort_order: 0, equipment_period_start: null,
    equipment_period_end: null, equipment_total_source_amount: null, equipment_allocation_acres: null, equipment_included_row_count: null,
    equipment_excluded_null_cost_count: null, equipment_captured_at: null }
  const other = { ...base, id: '00000000-0000-4000-8000-000000007202', name: 'Alternative' }
  const rows = todayRows(farms[0])
  const settings: Record<string, unknown>[] = []
  const steps = [4.45,4.75,5.05,180,200,220].map((value, i) => ({ ...row,
    id: '00000000-0000-4000-8000-00000000721' + i, budget_id: id, axis: i < 3 ? 'price' : 'yield', step_order: i%3, value }))
  const unexpected = await mockSupabase(page,[farms[0]],[],true,1,ownerProfile,userId,{},{
    ...rows, marketing_plan_settings: settings, crop_budgets: [base,other], profitability_matrix_steps: steps,
    budget_cost_lines: [costs,{ ...costs, id: '00000000-0000-4000-8000-000000007204', budget_id: other.id, amount_per_acre: 840 }],
  })
  await page.route('**/rest/v1/rpc/replace_profitability_matrix_steps', route => route.fulfill({ status: 403, json: { code: '42501', message: 'Permission to edit this farm' } }))
  let writes = 0
  await page.route('**/rest/v1/rpc/set_active_marketing_budget', async route => {
    expect(route.request().postDataJSON()).toMatchObject({ p_farm_id: farmA, p_budget_id: id, p_profit_goal_per_acre: 50, p_delivery_cost_per_bushel: 0.15, p_expected_active_budget_id: null, p_expected_updated_at: now })
    writes++
    Object.assign(base, { marketing_active: true, profit_goal_per_acre: 50, delivery_cost_per_bushel: 0.15, updated_at: '2026-07-16T10:00:00.000Z' })
    await fulfillJson(route,base)
  })
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/profitability?budget=' + id + '#targets')
  const target = page.locator('#targets')
  await expect(target).toContainText('Preplant corn')
  const extra = target.getByLabel('Extra hauling')
  await extra.fill('-1')
  await expect(target.getByRole('alert')).toBeVisible()
  await extra.fill('.15')
  await expect(target.locator('.target-prices dd')).toHaveText(['$4.50/bu','$4.75/bu','$4.90/bu'])
  await target.getByRole('button',{ name: /180 bu\/ac, \$4.90/ }).click()
  await expect(target.locator('.matrix-answer')).toContainText('$805.00/ac')
  await expect(target.locator('.matrix-answer')).toContainText('Loss')
  const explore = target.getByLabel('Explore')
  await explore.selectOption('cost')
  await expect(target).toContainText('by production cost')
  await explore.selectOption('goals')
  await target.getByLabel('Profit shown').selectOption('bu')
  await expect(target.getByRole('row', { name: /0\.125\/bu · \$25\.00\/ac/ })).toContainText('$4.78')
  await target.getByLabel('Profit shown').selectOption('ac')
  await target.getByLabel('Cash obligations').fill('800')
  await expect(target).toContainText('$4.15/bu')
  await explore.selectOption('crops')
  await expect(target).toContainText('Alternative')
  await explore.selectOption('sales')
  await expect(target).toContainText('Use this budget for marketing')
  await explore.selectOption('price')
  expect(writes).toBe(0)
  await target.getByRole('button',{ name: 'Use for marketing' }).click()
  await page.getByRole('dialog').getByRole('button',{ name: 'Review costs' }).click()
  expect(writes).toBe(0)
  await target.getByRole('button',{ name: 'Use for marketing' }).click()
  await page.getByRole('dialog').getByRole('button',{ name: 'Use $900.00/ac total' }).click()
  await expect(target.getByRole('link',{ name: 'Build my marketing plan' })).toBeVisible()
  await page.reload()
  await expect(target.locator('.target-prices dd')).toHaveText(['$4.50/bu','$4.75/bu','$4.90/bu'])
  await expect(target.getByLabel('Explore')).toHaveValue('sales')
  await target.getByRole('button',{ name: 'Compare original budget' }).click()
  await expect(target.getByLabel('Explore')).toHaveValue('price')
  await target.getByRole('button',{ name: 'Include current grain' }).click()
  await expect(target).toContainText('5,320 bu priced')
  await expect(target.locator('.marketing-position-summary')).toContainText('$5.67/bu')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  expect(writes).toBe(1)
  const planBefore = structuredClone(rows.marketing_plan_targets!)
  const planWrites = await mockPlanSave(page, settings, rows.marketing_plan_targets!, testInfo.project.name === 'chromium-phone')
  await target.getByRole('link', { name: 'Build my marketing plan' }).click()
  const plan = page.locator('.marketing-plan-builder')
  await expect(plan).toContainText('Preplant corn')
  await plan.getByText('Plan settings, limits and dates').click()
  await expect(plan).toContainText('kept')
  await plan.getByRole('button',{name:'Add months from a pattern'}).click()
  await plan.getByLabel('Expected harvest month').selectOption('10')
  const limit = plan.getByLabel('Maximum sold before harvest')
  const add = plan.getByRole('button', { name: 'Save marketing plan' })
  await limit.fill('10')
  await expect(add).toBeDisabled()
  await limit.fill('80')
  const may = plan.getByLabel('Cash target for 2026-05-01')
  await expect(may).toHaveValue('5.67')
  await plan.getByText('Storage, cash and delivery dates').click()
  await plan.getByLabel('Cash needed by').fill('2026-06-30')
  await expect(plan).toContainText('Cash through 2026-06-30')
  const november = plan.getByLabel('Cash target for 2026-11-01')
  await november.fill('')
  await expect(plan).toContainText('Cash through 2026-06-30')
  await expect(add).toBeDisabled()
  await november.fill('4.90')
  await may.fill('')
  await expect(plan).not.toContainText('NaN')
  await expect(plan).toContainText('Received by deadline: $0.00')
  await expect(plan).toContainText('Estimated target proceeds: $0.00')
  await expect(add).toBeDisabled()
  await may.fill('5.05')
  await expect(plan).toContainText('Cash through 2026-06-30')
  const units = plan.getByLabel('Edit amounts as')
  const amount = plan.getByLabel('Target amount for 2026-05-01')
  await amount.fill('9')
  await units.selectOption('bushels')
  await expect(amount).toHaveValue('1368')
  await units.selectOption('percent')
  await expect(amount).toHaveValue('9')
  await expect(may).toHaveValue('5.05')
  let resumeCheck!: () => void
  const pendingCheck = new Promise<void>(resolve => { resumeCheck = resolve })
  await page.route('**/rest/v1/crop_budgets?**', async route => {
    await pendingCheck
    await route.fallback()
  }, { times: 1 })
  await add.click()
  try {
    await expect(add).toBeDisabled()
    await expect(plan.getByLabel('Monthly pattern')).toBeDisabled()
    await expect(amount).toBeDisabled()
    await expect(may).toBeDisabled()
    await expect(plan.getByLabel('Planned delivery location')).toBeDisabled()
  } finally { resumeCheck() }
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Add 4 monthly targets')
  expect(planWrites()).toBe(0)
  await dialog.getByRole('button', { name: 'Go back' }).click()
  await expect(may).toBeEnabled()
  await expect(amount).toBeEnabled()
  await add.click()
  await dialog.getByRole('button', { name: 'Confirm plan' }).click()
  await expect(page.locator('.month-cell').filter({ hasText: '$5.05' })).toHaveCount(1)
  await page.reload()
  await expect(page.locator('.month-cell.planned')).toHaveCount(7)
  expect(rows.marketing_plan_targets!.slice(0,3)).toEqual(planBefore)
  const added = rows.marketing_plan_targets!.slice(3) as { target_month: string }[]
  expect(added.map(item => item.target_month)).toEqual(['2026-05-01','2026-07-01','2026-09-01','2026-11-01'])
  expect(added[0]).toMatchObject({target_price: 5.05, target_pct_of_production: 9})
  expect(added[1]).toMatchObject({target_price: 5.67})
  expect(settings[0]).toMatchObject({ farm_id: farmA, crop_year: 2026, commodity_id: commodityId })
  expect(planWrites()).toBe(1)
  expect(errors).toEqual([])
  expect(unexpected).toEqual([])
})

test('Rent deals compare two offers on saved plans without changing a budget', async ({ page, context }) => {
  await seedSession(context)
  const row = { farm_id: farmA, created_at: now, updated_at: now, notes: null }
  const plan = { ...row, id: '00000000-0000-4000-8000-000000007301', crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null,
    name: 'Full program', expected_yield_per_acre: 200, expected_price_per_bushel: 4.5, rp_coverage_pct: null, rp_aph_yield: null,
    rp_projected_price: null, rp_premium_per_acre: null, copied_from_budget_id: null, marketing_active: false, profit_goal_per_acre: 0, delivery_cost_per_bushel: 0 }
  const cheap = { ...plan, id: '00000000-0000-4000-8000-000000007302', name: 'Cheap program' }
  const empty = { ...plan, id: '00000000-0000-4000-8000-000000007303', name: 'Not priced yet' }
  const costs = ([[plan.id,'fertilizer',200],[plan.id,'custom',400],[plan.id,'land',250],[cheap.id,'fertilizer',150],[cheap.id,'custom',350]] as const).map(([budget_id,category,amount_per_acre], i) => ({ ...row,
    id: '00000000-0000-4000-8000-00000000731' + i, budget_id, category, label: category, university_default_amount: null, amount_per_acre, source_kind: 'manual', source_record_id: null, sort_order: i,
    equipment_period_start: null, equipment_period_end: null, equipment_total_source_amount: null, equipment_allocation_acres: null, equipment_included_row_count: null,
    equipment_excluded_null_cost_count: null, equipment_captured_at: null }))
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, { crop_budgets: [plan, cheap, empty], budget_cost_lines: costs })
  await page.route('**/rest/v1/rpc/replace_profitability_matrix_steps', route => route.fulfill({ status: 403, json: { code: '42501', message: 'Permission to edit this farm' } }))
  const writes: string[] = []
  page.on('request', request => { if (/budget|profitability/.test(request.url()) && !['GET','OPTIONS','HEAD'].includes(request.method())) writes.push(request.method() + ' ' + request.url()) })
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/profitability/plans?budget=' + plan.id)
  await page.getByRole('link', { name: 'Compare rent deals' }).click()
  const deals = page.locator('.rent-deals')
  const a = deals.getByRole('group', { name: 'Deal A' })
  const b = deals.getByRole('group', { name: 'Deal B' })
  const whatIf = deals.getByRole('group', { name: 'What if input prices change?' })
  const answer = deals.locator('.rent-deal-answer')
  const profit = deals.locator('tfoot td')
  // Cash rent starts from the land cost already in this crop's plans, and that land cost is never counted twice.
  await expect(a.getByLabel('Cash rent ($/ac)')).toHaveValue('250')
  // Opening Profitability sends its own save check. From here on, using the calculator must send nothing.
  writes.length = 0
  await a.getByLabel('Input plan').selectOption({ label: 'Full program' })
  await b.getByLabel('Input plan').selectOption({ label: 'Cheap program' })
  await expect(profit).toHaveText(['$50.00', '$100.00'])
  await expect(answer).toContainText('Deal B pays $50.00 more per acre')
  await expect(answer).toContainText('Deal B wins below about $5.25 and Deal A wins above it')
  const price = deals.getByLabel('Grain price after hauling ($/bu)')
  const bushels = deals.getByLabel('Yield (bu/ac)', { exact: true })
  const grid = deals.locator('.profit-matrix').first()
  await price.fill('4.5125')
  await expect(grid.getByRole('button', { pressed: true })).toHaveAccessibleName(/200 bu\/ac at \$4\.5125\./)
  await expect(profit).toHaveText(['$52.50', '$101.67'])
  await price.fill('4.512501')
  await bushels.fill('200.1234')
  await expect(grid.getByRole('button', { pressed: true })).toHaveAccessibleName(/200\.1234 bu\/ac at \$4\.512501\./)
  await price.fill('100')
  await bushels.fill('1000')
  await expect(grid.locator('thead th').last()).toHaveText('$100.00')
  await expect(grid.locator('tbody th').first()).toHaveText('1,000')
  await price.fill('4.5')
  await bushels.fill('200')
  await whatIf.getByLabel('Fertilizer').selectOption('20')
  await expect(profit).toHaveText(['$10.00', '$70.00'])
  await expect(whatIf.getByLabel('Seed')).toBeDisabled()
  await whatIf.getByLabel('Fertilizer').selectOption('0')
  await deals.getByRole('button', { name: '220 bu/ac at $5.25. Deal A pays $35.00 more' }).click()
  await expect(profit).toHaveText(['$305.00', '$270.00'])
  await expect(deals.locator('.matrix-answer')).toHaveText('220 bu/ac and $5.25/bu · Deal A $305.00 · Deal B $270.00 per acre')
  await b.getByLabel('Crop split').selectOption('other')
  await expect(b).toContainText('Enter a share above 0%, up to 99%.')
  await expect(answer).toHaveCount(0)
  await b.getByLabel('Landlord’s share of the crop (%)').fill('40')
  await b.getByLabel(/landlord pays/).fill('50')
  await expect(profit).toHaveText(['$305.00', '$268.00'])
  for (const bad of ['', '-5', '2,50', '2350', 'abc']) {
    await a.getByLabel('Cash rent ($/ac)').fill(bad)
    await expect(a).toContainText('Enter rent from $0 to $2,000.')
    await expect(a.getByLabel('Cash rent ($/ac)')).toHaveAttribute('aria-invalid', 'true')
    await expect(answer).toHaveCount(0)
  }
  await a.getByLabel('Cash rent ($/ac)').fill('0')
  await expect(a.getByLabel('Cash rent ($/ac)')).toHaveAttribute('aria-invalid', 'false')
  await expect(answer).toBeVisible()
  await b.getByLabel('Input plan').selectOption({ label: 'Not priced yet' })
  await expect(b.getByRole('alert')).toContainText('This plan has no costs yet.')
  await expect(answer).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  expect(writes).toEqual([])
  await page.reload()
  await expect(a.getByLabel('Cash rent ($/ac)')).toHaveValue('250')
  expect(unexpected).toEqual([])
  expect(errors).toEqual([])
})

test('Rent deals name whose plan is whose and never borrow another operation’s rent', async ({ page, context }) => {
  await seedSession(context)
  const row = { farm_id: farmA, created_at: now, updated_at: now, notes: null }
  const mine = { ...row, id: '00000000-0000-4000-8000-000000007401', crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null,
    name: 'Corn plan', expected_yield_per_acre: 200, expected_price_per_bushel: 4.5, rp_coverage_pct: null, rp_aph_yield: null,
    rp_projected_price: null, rp_premium_per_acre: null, copied_from_budget_id: null, marketing_active: true, profit_goal_per_acre: 0, delivery_cost_per_bushel: 0 }
  const theirs = { ...mine, id: '00000000-0000-4000-8000-000000007402', enterprise_label: 'River ground', marketing_active: false, expected_price_per_bushel: 5, expected_yield_per_acre: 180 }
  const next = { ...mine, id: '00000000-0000-4000-8000-000000007403', crop_year: 2027 }
  const costs = ([[mine.id,'custom',600],[theirs.id,'custom',500],[theirs.id,'land',300]] as const).map(([budget_id,category,amount_per_acre], i) => ({ ...row,
    id: '00000000-0000-4000-8000-00000000741' + i, budget_id, category, label: category, university_default_amount: null, amount_per_acre, source_kind: 'manual', source_record_id: null, sort_order: i,
    equipment_period_start: null, equipment_period_end: null, equipment_total_source_amount: null, equipment_allocation_acres: null, equipment_included_row_count: null,
    equipment_excluded_null_cost_count: null, equipment_captured_at: null }))
  await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, { crop_budgets: [mine, theirs, next], budget_cost_lines: costs })
  await page.goto('/profitability/rent?budget=' + mine.id)
  const a = page.locator('.rent-deals').getByRole('group', { name: 'Deal A' })
  await expect(a.getByLabel('Input plan').locator('option')).toHaveText(['Corn plan · Whole farm', 'Corn plan · River ground'])
  await expect(a.getByLabel('Cash rent ($/ac)')).toHaveValue('')

  await page.goto('/profitability/rent?budget=' + theirs.id)
  await expect(a.getByLabel('Input plan')).toHaveValue(theirs.id)
  await expect(a.getByLabel('Cash rent ($/ac)')).toHaveValue('300')
  await expect(page.getByLabel('Grain price after hauling ($/bu)')).toHaveValue('5')
  await expect(page.getByLabel('Yield (bu/ac)', { exact: true })).toHaveValue('180')

  await page.evaluate(ids => {
    for (const id of ids) history.pushState({ key: id }, '', '?budget=' + id)
  }, [mine.id, next.id])
  await page.goBack()
  await expect(page).toHaveURL('/profitability/rent?budget=' + mine.id)
  await expect(a.getByLabel('Input plan')).toHaveValue(mine.id)
  await expect(a.getByLabel('Cash rent ($/ac)')).toHaveValue('')
  await expect(page.getByLabel('Grain price after hauling ($/bu)')).toHaveValue('4.5')
  await expect(page.getByLabel('Yield (bu/ac)', { exact: true })).toHaveValue('200')
  await page.goForward()
  await expect(page.getByRole('combobox', { name: 'Crop', exact: true }).locator('option:checked')).toHaveText('2027 Corn')
  await expect(a.getByLabel('Input plan')).toHaveValue(next.id)
})

test('A budget shows cash and balance from the matching grain ledger without changing costs', async ({ page, context }) => {
  await seedSession(context)
  const budget = '00000000-0000-4000-8000-000000007121'
  const row = { farm_id: farmA, created_at: now, updated_at: now, notes: null }
  const rows = todayRows(farms[0])
  const delivery = { id: '00000000-0000-4000-8000-000000007122', farm_id: farmA, grain_contract_id: '00000000-0000-4000-8000-000000000061',
    bushels: 100, delivered_on: '2026-10-02', note: null, created_at: now, grain_load_id: null }
  const sale = { id: '00000000-0000-4000-8000-000000007123', farm_id: farmA, grain_load_id: null, grain_contract_delivery_id: delivery.id,
    settled_on: '2026-10-03', wet_bushels: 100, dry_bushels: 100, paid_bushels: 100, shrink_bushels: 0, price_dollars_per_bu: 4.2,
    gross_cents: 42000, checkoff_cents: 0, discounts_cents: 0, net_cents: 42000, payment_due_on: null, note: null, created_at: now }
  const payment = { id: '00000000-0000-4000-8000-000000007124', farm_id: farmA, grain_settlement_id: sale.id, paid_on: '2026-10-04',
    amount_cents: 10000, payment_kind: 'advance', note: null, created_at: now }
  const corn = { ...row, id: budget, crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null,
    name: 'Corn base', expected_yield_per_acre: 200, expected_price_per_bushel: 4.5, rp_coverage_pct: null, rp_aph_yield: null,
    rp_projected_price: null, rp_premium_per_acre: null, copied_from_budget_id: null }
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, {
    ...rows, crop_budgets: [{ ...corn, id: '00000000-0000-4000-8000-000000007120', crop_year: 2025, name: 'Old corn' }, corn],
    grain_contract_deliveries: [delivery], grain_settlements: [sale], grain_settlement_payments: [payment],
  })
  await page.route('**/rest/v1/rpc/replace_profitability_matrix_steps', route => route.fulfill({ status: 403, json: { code: '42501', message: 'Permission to edit this farm' } }))
  await page.goto('/profitability/budgets?budget=' + budget)
  await page.getByText('Harvest & buyer payments').click()
  const records = page.locator('.budget-records')
  await expect(records).toContainText('Cash received · $100.00')
  await expect(records).toContainText('Still owed on settlements · $320.00')
  await expect(records).toContainText('Delivered · 100 bu')
  await records.getByRole('link').filter({ hasText: 'Cash received' }).click()
  await expect(page).toHaveURL('/grain/contracts')
  expect(unexpected).toEqual([])
})

test('Unfinished task edits stay with the original task version and clear on cancel', async ({ page, context }) => {
  await seedSession(context)
  const rows = todayRows(farms[0])
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, rows)
  await page.goto('/tasks')
  const edit = page.locator('.task-card').filter({ hasText: 'Fix the planter' }).getByRole('button', { name: 'Edit', exact: true })
  const form = page.locator('.task-form')
  const title = form.locator('[name=title]')
  const due = form.getByLabel('Due date')
  const today = page.getByRole('link', { name: 'Today', exact: true })
  await edit.click()
  await title.fill('Check the planter chains')
  await due.fill('2027-04-02')
  await today.click()
  await page.locator('[data-record=task]').click()
  await expect(title).toHaveValue('')
  await edit.click()
  await expect(title).toHaveValue('Check the planter chains')
  await expect(due).toHaveValue('2027-04-02')
  await form.getByRole('button', { name: 'Cancel' }).click()
  await edit.click()
  await expect(title).toHaveValue('Fix the planter')
  await title.fill('Unfinished edits')
  await today.click()
  const tasks = rows.farm_tasks!
  tasks[0] = { ...tasks[0] as Record<string, unknown>, updated_at: '2026-07-16T12:00:00.000Z', due_on: '2027-04-03' }
  await page.locator('[data-record=task]').click()
  await edit.click()
  await expect(form.getByRole('status')).toContainText('latest saved version')
  await expect(title).toHaveValue('Fix the planter')
  await expect(due).toHaveValue('2027-04-03')
  expect(unexpected).toEqual([])
})

test('A task save can be corrected, retried and opened again without duplicate records', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await seedSession(context)
  const rows = todayRows(farms[0])
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, rows)
  const saved: string[] = []
  await page.route('**/rest/v1/farm_tasks?*', async route => {
    const request = route.request()
    if (request.method() === 'GET' && new URL(request.url()).searchParams.has('id')) return fulfillJson(route, [])
    if (request.method() !== 'POST') return route.fallback()
    const task = { ...request.postDataJSON(), created_by: userId, created_at: now, updated_at: now, completed_at: null, completed_by: null }
    saved.push(task.title)
    rows.farm_tasks!.push(task)
    await fulfillJson(route, [task])
  })
  await page.goto('/today')
  await page.locator('[data-record=task]').click()
  const title = page.locator('.task-form input[name=title]')
  const save = page.getByRole('button', { name: 'Save task' })
  await title.fill('   ')
  await save.click()
  await expect(page.locator('.task-form')).not.toHaveAttribute('inert')
  await expect(title).toBeEditable()
  expect(saved).toEqual([])
  await title.fill('Inspect the combine')
  await save.click()
  await expect(page.locator('.task-form')).toHaveCount(0)
  await page.getByRole('button', { name: 'Add task' }).click()
  await expect(title).toHaveValue('')
  await page.getByRole('button', { name: 'Use last task' }).click()
  await expect(title).toHaveValue('Inspect the combine')
  expect(saved).toEqual(['Inspect the combine'])
  expect(unexpected).toEqual([])
})

test('Phone save buttons stay above navigation while recording', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 664 })
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, todayRows(farms[0]))
  const nav = page.getByRole('navigation', { name: 'Farm Rx navigation' })
  await page.goto('/today')
  for (const kind of ['spray', 'rain', 'scouting', 'task', 'harvest']) {
    await page.locator('[data-record=' + kind + ']').click()
    const form = page.locator('form:has(.phone-form-save-bar)').last()
    await form.evaluate(node => node.scrollIntoView({ block: 'start' }))
    const save = form.locator('.phone-form-save-bar .primary-action')
    await expect(save).toBeInViewport({ ratio: 0.98 })
    const box = (await save.boundingBox())!
    expect(box.y + box.height, kind).toBeLessThanOrEqual((await nav.boundingBox())!.y + 1)
    await nav.getByRole('link', { name: 'Today' }).click()
  }
  expect(unexpected).toEqual([])
})

test('A grower returning during a slow inventory save cannot submit a second delivery', async ({ page, context }) => {
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, todayRows(farms[0]))
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let saves = 0
  await page.route('**/rest/v1/rpc/save_inventory_receipt_bundle', async route => {
    const { p_receipt, p_lines: [line] } = route.request().postDataJSON()
    saves++
    await gate
    await fulfillJson(route, {
      receipt: { ...p_receipt, farm_id: farmA, created_at: now, created_by: userId, cancelled_by: null, cancelled_at: null, cancellation_reason: null },
      lines: [{ ...line, receipt_id: p_receipt.id, inventory_units_per_entered_unit: 1, quantity_in_inventory_unit: line.entered_quantity }],
    })
  })
  await page.goto('/inventory')
  const receive = page.getByRole('button', { name: 'Receive product' })
  await receive.click()
  const quantity = page.locator('input[name=quantity]')
  await quantity.fill('5')
  await page.locator('input[name=price]').fill('17.25')
  await page.locator('input[name=vendor]').fill('Test supplier')
  await page.getByRole('button', { name: 'Save delivery' }).click()
  try {
    await expect.poll(() => saves).toBe(1)
    await page.getByRole('link', { name: 'Today', exact: true }).click()
    await page.locator('[data-record=spray]').click()
    await expect(page.locator('.inventory-page')).toBeVisible()
    await expect(page.locator('.sync-notice')).toContainText('Saving…')
    await expect(quantity).toHaveCount(0)
  } finally { release() }
  await receive.click()
  await expect(quantity).toHaveValue('')
  await page.getByRole('button', { name: 'Copy last delivery' }).click()
  await expect(quantity).toHaveValue('5')
  await expect(page.locator('input[name=price]')).toHaveValue('17.25')
  await expect(page.locator('input[name=vendor]')).toHaveValue('Test supplier')
  await expect(page.locator('select[name=unit]')).toHaveValue('gal')
  await expect(page.getByRole('button', { name: 'Copy last delivery' })).toBeHidden()
  expect(saves).toBe(1)
  expect(unexpected).toEqual([])
})

test('A grower can keep scouting photos instead of dropping them on an offline save', async ({ page, context }) => {
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, todayRows(farms[0]))
  await page.goto('/today')
  const scout = page.locator('[data-record=scouting]')
  await scout.click()
  const form = page.locator('.scouting-form')
  const note = form.locator('textarea[name=note]')
  await note.fill('Look along the fence')
  await form.locator('input[type=file]').setInputFiles({ name: 'fence.png', mimeType: 'image/png', buffer: await note.screenshot() })
  const preview = form.getByRole('img', { name: 'Selected fence.png' })
  await expect(preview).toBeVisible()
  await context.setOffline(true)
  try {
    await form.getByRole('button', { name: 'Save scouting note' }).click()
    const prompt = page.getByRole('dialog', { name: 'Save without photos?' })
    await expect(prompt.getByRole('button', { name: 'Save note only' })).toBeVisible()
    await prompt.getByRole('button', { name: 'Keep editing' }).click()
    await expect(preview).toBeVisible()
    await expect(note).toHaveValue('Look along the fence')
  } finally {
    await context.setOffline(false)
  }
  await page.getByRole('link', { name: 'Today', exact: true }).click()
  await scout.click()
  await expect(preview).toBeVisible()
  await expect(note).toHaveValue('Look along the fence')
  await context.setOffline(true)
  await form.getByRole('button', { name: 'Save scouting note' }).click()
  await page.getByRole('button', { name: 'Save note only' }).click()
  await expect(form).toHaveCount(0)
  await expect(page.locator('.scouting-timeline')).toContainText('Look along the fence')
  await expect(page.getByText(/Photos were left out/)).toBeVisible()
  expect(unexpected).toEqual([])
})

test('A missing spray product keeps the old amounts for reference only', async ({ page, context }) => {
  await seedSession(context)
  const rows = todayRows(farms[0])
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, rows)
  await page.goto('/today')
  const spray = page.locator('[data-record=spray]')
  await spray.click()
  const line = page.locator('.spray-product-row').first()
  const product = line.getByRole('combobox', { name: 'Product', exact: true })
  await expect(product).not.toHaveValue('')
  await line.getByLabel('Rate', { exact: true }).fill('2')
  await line.getByLabel('Total used').fill('20')
  await line.getByLabel('Size of one package').fill('5')
  await page.getByRole('link', { name: 'Today', exact: true }).click()
  const products = rows.inventory_products!
  products[0] = { ...products[0] as Record<string, unknown>, is_active: false }
  await spray.click()
  await expect(line.getByRole('status')).toContainText('2 qt per acre, 20 gal total, package size 5')
  await expect(product).toHaveValue('')
  await expect(product.locator('option')).toHaveCount(1)
  await expect(line.getByLabel('Rate', { exact: true })).toHaveValue('')
  await expect(line.getByLabel('Total used')).toHaveValue('')
  await expect(line.getByLabel('Size of one package')).toHaveValue('')
  expect(unexpected).toEqual([])
})

test('In-session drafts survive navigation across five records and a delivery without saving', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, todayRows(farms[0]))
  await page.goto('/today')
  const nav = page.getByRole('navigation', { name: 'Farm Rx navigation' })
  const drafts = [
    ['rain', '.field-log-form input[name=rainfall]', '0.64'],
    ['scouting', '.scouting-form textarea[name=note]', 'Check fence'],
    ['harvest', '.harvest-form input[name=bushels]', '712'],
    ['task', '.task-form input[name=title]', 'Check sprayer boom'],
    ['spray', '.spray-form input[name=pest]', 'Waterhemp'],
  ]
  for (const [kind, selector, value] of drafts) {
    await page.locator('[data-record=' + kind + ']').click()
    await page.locator(selector).last().fill(value)
    if (kind === 'spray') {
      await page.locator('.spray-form input[name=wind]').fill('7.5')
      await page.locator('.spray-form select[name=status]').selectOption('draft')
    }
    await nav.getByRole('link', { name: 'Today' }).click()
  }
  await page.locator('[data-record=spray]').click()
  await page.getByRole('button', { name: 'Receive product' }).click()
  await page.locator('input[name=vendor]').fill('Prairie supply')
  await page.locator('input[name=quantity]').fill('18')
  await nav.getByRole('link', { name: 'Today' }).click()
  for (const [kind, selector, value] of drafts) {
    await page.locator('[data-record=' + kind + ']').click()
    await expect(page.locator(selector).last()).toHaveValue(value)
    if (kind === 'spray') {
      await expect(page.locator('.spray-form input[name=wind]')).toHaveValue('7.5')
      await expect(page.locator('.spray-form select[name=status]')).toHaveValue('draft')
    }
    await nav.getByRole('link', { name: 'Today' }).click()
  }
  await page.locator('[data-record=spray]').click()
  await page.getByRole('button', { name: 'Receive product' }).click()
  await expect(page.locator('input[name=vendor]')).toHaveValue('Prairie supply')
  await expect(page.locator('input[name=quantity]')).toHaveValue('18')
  expect(unexpected).toEqual([])
})

test('Farm search opens the chosen machine, product, buyer and field, and remembers Today priorities', async ({ page, context }) => {
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]], todayNotifications(farms[0]), true, 1, ownerProfile, userId, {}, todayRows(farms[0]))
  await page.goto('/today')
  const panel = page.locator('#my-day')
  await expect(page.locator('.today-next-up-row').first()).toBeVisible()
  await page.getByRole('button', { name: 'My day and farm setup' }).click()
  await expect(panel.getByText('Recent activity')).toBeVisible()
  await expect(panel.getByText(/Fix the planter/)).toBeVisible()
  await panel.getByLabel('Show first in Next up').selectOption('low_inventory')
  await page.reload()
  await expect(page.locator('.today-next-up-row').first()).toContainText('Low inventory')
  async function find(name: string) {
    await page.getByRole('button', { name: 'Search farm' }).click()
    const search = page.getByRole('dialog', { name: 'Search farm' })
    await search.getByRole('searchbox').fill(name)
    await search.getByRole('link').filter({ hasText: name }).click()
    await expect(search).toBeHidden()
  }
  await find('Deere')
  await expect(page).toHaveURL('/equipment?machine=' + equipmentA)
  await expect(page.getByRole('heading', { name: 'John Deere 8R 340', exact: true })).toBeVisible()
  await find('Atrazine')
  await expect(page.locator('.shelf-card').filter({ hasText: 'Atrazine 4L' })).toBeFocused()
  await find('Cargill')
  await expect(page.locator('.contract-row').filter({ hasText: 'Cargill Olney' })).toBeFocused()
  await find('North Forty')
  await expect(page.getByRole('heading', { name: 'North Forty' })).toBeVisible()
  await page.getByRole('button', { name: 'Favorite field' }).click()
  await page.getByRole('link', { name: /All fields/ }).click()
  await page.getByRole('button', { name: 'Starred' }).click()
  await expect(page.getByText('North Forty')).toBeVisible()
  await page.getByRole('searchbox', { name: 'Search fields' }).fill('River')
  await expect(page.getByText('North Forty')).toBeHidden()
  expect(unexpected).toEqual([])
})

test('A grower chooses the right field before recording and can repeat a rain amount without saving it', async ({ page, context }) => {
  await seedSession(context)
  const farm = farms[0]
  const secondId = '00000000-0000-4000-8000-000000000825'
  const rain = { id: '00000000-0000-4000-8000-000000000826', farm_id: farmA, field_id: secondId, entry_type: 'rainfall', observed_on: '2026-05-12', rainfall_in: 0.55, note: 'West gauge', created_by: userId, created_at: now, updated_at: now }
  const unexpected = await mockSupabase(page, [farm], [], true, 1, ownerProfile, userId, {}, {
    fields: [...rowsFor('fields', farm), { ...rowsFor('fields', farm)[0], id: secondId, name: 'River Bottom' }],
    arrangements: [...rowsFor('arrangements', farm), { ...rowsFor('arrangements', farm)[0], id: '00000000-0000-4000-8000-000000000827', field_id: secondId }],
    field_log_entries: [rain],
  })
  await page.goto('/today')
  await page.locator('[data-record=rain]').click()
  await expect(page.getByRole('heading', { name: 'Add rain' })).toBeHidden()
  const addSeveral = page.getByRole('button', { name: 'Add rain to several fields' })
  await addSeveral.click()
  const several = page.locator('.multi-rain-form')
  await several.getByRole('button', { name: 'Pick all fields' }).click()
  await several.getByLabel('Date').fill('2026-05-12')
  await several.getByLabel('Rainfall (inches)').fill('0.63')
  await several.getByLabel('Optional note').fill('Same storm')
  await page.getByRole('link', { name: 'Today', exact: true }).click()
  await page.locator('[data-record=rain]').click()
  await expect(several.locator('input:checked')).toHaveCount(2)
  await expect(several.getByLabel('Date')).toHaveValue('2026-05-12')
  await expect(several.getByLabel('Rainfall (inches)')).toHaveValue('0.63')
  await expect(several.getByLabel('Optional note')).toHaveValue('Same storm')
  await several.getByRole('button', { name: 'Cancel' }).click()
  await addSeveral.click()
  await expect(several.locator('input:checked')).toHaveCount(0)
  await expect(several.getByLabel('Rainfall (inches)')).toHaveValue('')
  await several.getByRole('button', { name: 'Cancel' }).click()
  await page.locator('.field-picker-search input').fill('river')
  await page.locator('.field-picker-open').filter({ hasText: 'River Bottom' }).click()
  await expect(page.getByRole('heading', { name: 'Add rain' })).toBeVisible()
  await page.goto('/fields/' + secondId)
  await page.getByText('Field history & costs').click()
  await expect(page.locator('.field-activity')).toContainText('West gauge')
  await expect(page.locator('.field-activity')).not.toContainText('Couldn’t load')
  await page.getByRole('navigation', { name: 'Record for this field' }).getByRole('link', { name: 'Rain' }).click()
  await expect(page).toHaveURL('/field-log?field=' + secondId)
  await expect(page.getByRole('heading', { name: 'Add rain' })).toBeVisible()
  await page.goto('/field-log?field=' + secondId)
  await page.getByRole('button', { name: /Repeat/ }).first().click()
  await expect(page.locator('input[name=rainfall]:visible').last()).toHaveValue('0.55')
  await page.goto('/scouting?field=' + secondId)
  await expect(page.locator('.scouting-card').filter({ hasText: 'River Bottom' })).toBeFocused()
  await expect(page.locator('.scouting-form')).toHaveCount(0)
  await page.goto('/fields/' + secondId)
  await page.getByRole('navigation', { name: 'Record for this field' }).getByRole('link', { name: 'Scout' }).click()
  await expect(page.locator('.scouting-card').filter({ hasText: 'River Bottom' }).locator('.scouting-form')).toBeVisible()
  await page.goto('/field-log?field=missing')
  await expect(page.getByRole('heading', { name: 'Add rain' })).toBeHidden()
  expect(unexpected).toEqual([])
})

test('Field history can use downloaded rain and scouting for only this field after signal drops', async ({ page, context }) => {
  await seedSession(context)
  const farm = farms[0]
  const otherId = '00000000-0000-4000-8000-000000000870'
  const entries = [farm.fieldId, otherId].map((field_id, index) => ({
    farm_id: farm.id, field_id, observed_on: '2026-05-12', created_by: userId, created_at: now, updated_at: now,
    note: index ? 'Other field' : 'North fence',
  }))
  const unexpected = await mockSupabase(page, [farm], [], true, 1, ownerProfile, userId, {}, {
    fields: [...rowsFor('fields', farm), { ...rowsFor('fields', farm)[0], id: otherId, name: 'River Bottom' }],
    field_log_entries: entries.map((row, i) => ({ ...row, id: '00000000-0000-4000-8000-00000000088' + i, entry_type: 'rainfall', rainfall_in: 0.63 })),
    scouting_notes: entries.map((row, i) => ({ ...row, id: '00000000-0000-4000-8000-00000000089' + i, note: row.note + ' weeds', category: 'weed', latitude: null, longitude: null })),
  })
  await page.goto('/field-log')
  await expect(page.locator('.field-log-page')).toContainText('Other field')
  await page.goto('/scouting')
  await expect(page.locator('.scouting-page')).toContainText('Other field weeds')
  await page.goto('/fields/' + farm.fieldId)
  const history = page.locator('.field-activity')
  await expect(history).toBeVisible()
  await page.route(/\/rest\/v1\/(field_log_entries|scouting_notes)\?/, route => route.abort('internetdisconnected'))
  await context.setOffline(true)
  await history.locator('summary').click()
  await expect(history).toContainText('0.63 in rain', { timeout: 15000 })
  await expect(history).toContainText('Saved copy')
  await expect(history).toContainText('North fence weeds')
  await expect(history).not.toContainText('Other field')
  expect(unexpected).toEqual([])
})

test('Today waits for a harvest total and counts a recorded zero as a real harvest', async ({ page, context }) => {
  await seedSession(context)
  const farm = farms[0]
  const day = farmToday()
  const crop = { ...rowsFor('crop_assignments', farm)[0], crop_year: Number(day.slice(0, 4)), planting_date: day, harvest_date: day, harvested_bushels: null as number | null }
  const unexpected = await mockSupabase(page, [farm], [], true, 1, ownerProfile, userId, {}, { ...todayRows(farm), crop_assignments: [crop] })
  for (const [bushels, acres] of [[null, '0'], [0, '80']] as const) {
    crop.harvested_bushels = bushels
    await page.goto('/today')
    await page.getByRole('button', { name: 'My day and farm setup' }).click()
    const progress = page.locator('.day-progress')
    await expect(progress.getByText('Planted').locator('strong')).toHaveText('80')
    await expect(progress.getByText('Harvested').locator('strong')).toHaveText(acres)
  }
  expect(unexpected).toEqual([])
})

test('Today priorities and unfinished entries stay with the selected farm', async ({ page, context }) => {
  await seedSession(context)
  const fields = farms.flatMap(farm => rowsFor('fields', farm) as unknown[])
  const unexpected = await mockSupabase(page, farms, [], false, 1, ownerProfile, userId, {}, { fields })
  await page.goto('/today')
  await page.getByRole('button', { name: 'Prairie View' }).click()
  const options = page.getByRole('button', { name: 'My day and farm setup' })
  const priority = page.getByLabel('Show first in Next up')
  await options.click()
  await priority.selectOption('task')
  await page.locator('[data-record=task]').click()
  const title = page.locator('.task-form input[name=title]')
  await title.fill('Prairie only')
  await page.getByLabel('Active farm').selectOption(farmB)
  await expect(page.getByLabel('Active farm')).toHaveValue(farmB)
  await options.click()
  await expect(priority).toHaveValue('')
  await page.locator('[data-record=task]').click()
  await expect(title).toHaveValue('')
  expect(unexpected).toEqual([])
})

test('A new farm can skip, resume and go straight to the missing field', async ({ page, context }) => {
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, { fields: [], arrangements: [], crop_assignments: [] })
  await page.goto('/today')
  const guide = page.getByRole('region', { name: 'Farm setup' })
  await guide.getByRole('button', { name: 'Reviewed' }).click()
  await expect(guide).toContainText('✓ Review expected expenses')
  await expect(guide).toContainText('Farm setup · 2 of 8')
  await guide.getByRole('button', { name: 'Skip Equipment' }).click()
  await expect(guide).toContainText('Farm setup · 2 of 7')
  await guide.getByRole('button', { name: 'Do later' }).click()
  await page.reload()
  await expect(guide).toBeHidden()
  await page.getByRole('button', { name: 'My day and farm setup' }).click()
  await page.getByRole('button', { name: 'Farm setup ›', exact: true }).click()
  await expect(guide.getByRole('button', { name: 'Resume Equipment' })).toBeVisible()
  await guide.getByRole('link', { name: 'Add your first field' }).click()
  await expect(page).toHaveURL('/fields/new')
  expect(unexpected).toEqual([])
})

test('Today fits all recording choices and the first reminders above the phone bar', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]], todayNotifications(farms[0]), true, 1, ownerProfile, userId, {}, todayRows(farms[0]))
  await page.goto('/today')
  const reminders = page.locator('.today-next-up-row')
  await expect(reminders.nth(2)).toBeVisible()
  await page.evaluate(async () => { await document.fonts.ready })
  await expect(page.locator('body')).toHaveCSS('font-size', '16px')
  const tiles = page.getByRole('list', { name: 'Record' }).getByRole('button')
  await expect(tiles).toHaveCount(7)
  const barTop = await page.locator('.mobile-nav').evaluate(el => el.getBoundingClientRect().top)
  for (const target of [...await tiles.all(), reminders.nth(2)]) {
    const rect = await target.boundingBox()
    expect(rect).not.toBeNull()
    expect(rect!.height).toBeGreaterThanOrEqual(48)
    expect(rect!.width).toBeGreaterThanOrEqual(48)
    expect(rect!.y).toBeGreaterThanOrEqual(0)
    expect(rect!.y + rect!.height).toBeLessThanOrEqual(barTop)
  }
  expect(unexpected).toEqual([])
})

test('Back returns to the same spot after a long task list loads again', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 440 })
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]], todayNotifications(farms[0]), true, 1, ownerProfile, userId, {}, todayRows(farms[0]))
  await page.goto('/tasks')
  await expect(page.locator('.task-card').first()).toBeVisible()
  const scrollTop = () => page.evaluate(() => window.scrollY)
  await page.evaluate(() => window.scrollTo(0, 385))
  await expect.poll(scrollTop).toBe(385)
  await page.getByRole('navigation', { name: 'Farm Rx navigation' }).getByRole('link', { name: 'Fields', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Fields', exact: true })).toBeVisible()
  await expect.poll(scrollTop).toBe(0)
  await page.goBack()
  await expect(page.locator('.task-card').first()).toBeVisible()
  await expect.poll(scrollTop).toBe(385)
  expect(unexpected).toEqual([])
})

test('A saved service cannot be logged twice when its task fails to close', async ({ page, context }) => {
  await seedSession(context)
  const rows = todayRows(farms[0])
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, rows)
  const saved: string[] = []
  let taskAttempts = 0
  let logAttempts = 0
  await page.route('**/rest/v1/rpc/save_service_log_entry', async route => {
    if (++logAttempts === 1) return route.fulfill({ status: 409, json: { code: '23514', message: 'Service unavailable' } })
    const { p_log: log } = route.request().postDataJSON()
    saved.push(log.id)
    await route.fulfill({ json: {
      log: { ...log, farm_id: farmA, created_by: userId, created_at: now, updated_at: now },
      interval: { ...rows.equipment_service_intervals![0] as object, last_done_on: log.service_date },
      reading: null, interval_completion: { service_log_id: log.id, service_date: log.service_date },
      interval_reading: { service_log_id: '00000000-0000-4000-8000-000000000902', meter_reading: 0 },
    } })
  })
  await page.route('**/rest/v1/farm_tasks?*', route => {
    const task = rows.farm_tasks![1] as { id: string }
    if (new URL(route.request().url()).searchParams.get('id') !== 'eq.' + task.id) return route.fallback()
    if (route.request().method() === 'GET') return route.fulfill({ json: [task] })
    if (route.request().method() !== 'PATCH') return route.fallback()
    taskAttempts++
    return route.fulfill({ status: 409, json: { code: '23514', message: 'Task unavailable' } })
  })
  await page.goto('/equipment?machine=' + equipmentA)
  await page.getByLabel('Work performed').fill('Oil change')
  await page.locator('.service-log').getByLabel('Cost', { exact: true }).fill('140')
  await page.getByLabel('Reset a reminder').selectOption(intervalA)
  await page.getByRole('button', { name: 'Log service', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'could not log this service' })).toBeVisible()
  await expect(page.getByLabel('Work performed')).toHaveValue('Oil change')
  expect(saved).toHaveLength(0)
  expect(taskAttempts).toBe(0)
  await page.getByRole('button', { name: 'Log service', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'The service was logged' })).toBeVisible()
  expect(taskAttempts).toBe(1)
  await expect(page.getByRole('button', { name: 'Log service', exact: true })).toHaveCount(0)
  expect(saved).toHaveLength(1)
  expect(unexpected).toEqual([])
})

test('More opens the equipment list even from a service link and a machine card updates the address', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 844 })
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]], todayNotifications(farms[0]), true, 1, ownerProfile, userId, {}, todayRows(farms[0]))
  await page.goto(`/equipment?machine=${equipmentA}&service=${intervalA}`)
  await expect(page.getByRole('button', { name: 'Go to service log' })).toBeVisible()
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('region', { name: 'More Farm Rx destinations' }).getByRole('link', { name: 'Equipment' }).click()
  await page.getByRole('button', { name: /John Deere 8R 340/ }).click()
  await expect(page).toHaveURL(`/equipment?machine=${equipmentA}`)
  await expect(page.getByRole('button', { name: 'Go to service log' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Back to machines' }).click()
  await expect(page).toHaveURL('/equipment')
  await page.getByRole('button', { name: 'Add machine', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Add machine' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByRole('button', { name: /John Deere 8R 340/ })).toBeVisible()
  expect(unexpected).toEqual([])
})

test('Record works on the current screen and a repeat tap keeps a task draft', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]], todayNotifications(farms[0]), true, 1, ownerProfile, userId, {}, todayRows(farms[0]))
  const record = page.getByRole('navigation', { name: 'Farm Rx navigation' }).getByRole('button', { name: 'Record' })
  async function choose(name: string) {
    await record.click()
    await page.getByRole('region', { name: 'Record' }).getByRole('button', { name, exact: true }).click()
  }
  for (const [route, tile, heading] of [
    ['/field-log', 'Rain', 'Add rain'], ['/scouting', 'Scouting note', 'New scouting note'],
    ['/harvest', 'Harvest', 'Enter harvest'], ['/programs', 'Pass due today', 'Season progress'], ['/tasks', 'Task', 'Add task'],
  ]) {
    await page.goto(route)
    await expect(page.locator('main h1')).toBeVisible()
    await choose(tile)
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
  }
  const title = page.locator('input[name="title"]')
  await expect(title).toBeInViewport()
  await title.fill('Check the drill')
  await choose('Task')
  await expect(title).toHaveValue('Check the drill')
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'More', exact: true })).toBeFocused()
  await expect(title).toHaveValue('Check the drill')
  await choose('Spray record')
  const pest = page.getByLabel('Target pest')
  await pest.fill('Thistle')
  await choose('Spray record')
  await expect(pest).toHaveValue('Thistle')
  await expect(page.locator('#spray-record')).toBeInViewport()
  await page.goto(`/inventory?product=${productA}`)
  const lowProduct = page.locator('.shelf-card').filter({ hasText: 'Atrazine 4L' })
  await expect(lowProduct).toBeFocused()
  await choose('Spray record')
  await expect(pest).toBeVisible()
  await page.goBack()
  await expect(lowProduct).toBeFocused()
  expect(unexpected).toEqual([])
})

// FD-1: Today is the front door. These journeys prove the role matrix through the built shell; src/data/today.regression.ts proves
// the projection and scripts/sql/fd-today-role-assertions.sql proves the row-level side on a disposable database.
test('Today opens by default with record tiles and Next up, and hands the Rain and Task tiles to the owning forms', async ({ page, context }, testInfo) => {
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]], todayNotifications(farms[0]), true, 1, ownerProfile, userId, {}, todayRows(farms[0]))
  await page.goto('/')
  await expect(page).toHaveURL('http://127.0.0.1:4173/today')
  await expect(page.getByRole('heading', { name: 'What are you recording?' })).toBeVisible()
  const tiles = page.getByRole('list', { name: 'Record' }).getByRole('button')
  await expect(tiles).toHaveText(['Rain', 'Scouting note', 'Spray record', 'Task', 'Harvest', 'Grain delivery', 'Pass due today'])
  const grainLine = page.getByRole('link', { name: /^Grain: Corn 2026: 35% sold/ })
  await expect(grainLine).toContainText('Corn 2026: 35% sold')
  await expect(grainLine).toContainText('Plan says 40% by now · Cargill Olney $4.12, up 5¢ since Jul 10')
  const boxes = await tiles.evaluateAll((items) => items.map((item) => { const box = item.getBoundingClientRect(); return { width: box.width, height: box.height } }))
  expect(boxes.every((box) => box.width >= 48 && box.height >= 48)).toBeTruthy()
  const nextUp = page.getByRole('region', { name: 'Next up' })
  const rows = nextUp.getByRole('link')
  await expect(rows).toHaveCount(5)
  await expect(rows.nth(0)).toContainText('Service overdue')
  await expect(rows.nth(0)).toContainText('John Deere 8R 340 · Engine oil')
  await expect(rows.nth(0)).toContainText('12 hours over')
  await expect(rows.nth(0)).toHaveAttribute('href', `/equipment?machine=${equipmentA}&service=${intervalA}`)
  await expect(rows.nth(1)).toContainText('Task overdue')
  await expect(rows.nth(1)).toContainText('Fix the planter')
  await expect(rows.nth(2)).toContainText('Program pass due')
  await expect(rows.nth(2)).toHaveAttribute('href', `/programs?pass=${passA}`)
  await expect(rows.nth(3)).toContainText('Low inventory')
  await expect(rows.nth(3)).toContainText('Atrazine 4L')
  await expect(rows.nth(3)).toContainText('4 gal left')
  await expect(rows.nth(3)).toHaveAttribute('href', `/inventory?product=${productA}`)
  await expect(rows.nth(4)).toContainText('Grain alert')
  await expect(rows.nth(4)).toContainText('Corn hit your $4.60 target')
  await expect(page.getByText('River Bend corn hit $4.80')).toHaveCount(0)
  // The due-generation function's own task for the overdue interval is the same work as the service-due row and is not listed twice.
  await expect(page.getByText('Engine oil · John Deere 8R 340')).toHaveCount(0)
  await expect(page.getByRole('link', { name: /Check the spray window/ })).toHaveAttribute('href', '/weather')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({ path: testInfo.outputPath('today-owner.png'), fullPage: true })
  await page.getByRole('list', { name: 'Record' }).getByRole('button', { name: 'Rain', exact: true }).click()
  await expect(page).toHaveURL('http://127.0.0.1:4173/field-log')
  await expect(page.getByRole('heading', { name: 'Add rain' })).toBeVisible()
  await page.goto('/today')
  await page.getByRole('list', { name: 'Record' }).getByRole('button', { name: 'Task' }).click()
  await expect(page).toHaveURL('http://127.0.0.1:4173/tasks')
  await expect(page.getByRole('heading', { name: 'Add task' })).toBeVisible()
  // FD-2: the pass tile opens Programs on the pass the alert names.
  await page.goto('/today')
  await page.getByRole('list', { name: 'Record' }).getByRole('button', { name: 'Pass due today' }).click()
  await expect(page).toHaveURL(`http://127.0.0.1:4173/programs?pass=${passA}`)
  await expect(page.getByRole('heading', { name: 'Season progress' })).toBeVisible()
  if (testInfo.project.name === 'chromium-phone') {
    // FD-2: the bar's Record button offers the same tiles from any page, loaded through the same pure reads.
    await page.goto('/fields')
    await expect(page.getByText('North Forty')).toBeVisible()
    const nav = page.getByRole('navigation', { name: 'Farm Rx navigation' })
    await nav.getByRole('button', { name: 'Record' }).click()
    const sheet = page.getByRole('region', { name: 'Record' })
    await expect(sheet.getByText('What are you recording?')).toBeVisible()
    await expect(sheet.getByRole('list', { name: 'Record options' }).getByRole('button')).toHaveText(['Rain', 'Scouting note', 'Spray record', 'Task', 'Harvest', 'Grain delivery', 'Pass due today'])
    await sheet.getByRole('button', { name: 'Pass due today' }).click()
    await expect(page).toHaveURL(`http://127.0.0.1:4173/programs?pass=${passA}`)
    await expect(sheet).toHaveCount(0)
  }
  await page.goto('/today')
  await page.getByRole('list', { name: 'Record' }).getByRole('button', { name: 'Scouting note' }).click()
  await expect(page).toHaveURL('http://127.0.0.1:4173/scouting')
  await expect(page.getByRole('heading', { name: 'New scouting note' })).toBeVisible()
  await page.goto('/today')
  await page.getByRole('list', { name: 'Record' }).getByRole('button', { name: 'Harvest' }).click()
  await expect(page).toHaveURL('http://127.0.0.1:4173/harvest')
  await expect(page.getByRole('heading', { name: 'Enter harvest' })).toBeVisible()
  // The grain line opens the Overview on the same estimate, whose progress bar shows the same percent.
  await page.goto('/today')
  await page.getByRole('link', { name: /^Grain: Corn 2026: 35% sold/ }).click()
  await expect(page).toHaveURL('http://127.0.0.1:4173/grain')
  // GL-3: the card leads with one line and three tiles. The same 35% the grain line quoted is the first
  // thing on it, and the detail the farmer used to have to read past is one tap away, not gone.
  const positionCard = page.locator('article.position-card').first()
  await expect(positionCard.getByText('35% priced', { exact: true })).toBeVisible()
  await expect(positionCard.getByText('Fully priced', { exact: true })).toBeVisible()
  // The second tile counts basis-only and futures-only contracts; it must never be labelled as unpriced grain.
  await expect(positionCard.getByText('Partly priced', { exact: true })).toBeVisible()
  await expect(positionCard.getByText('basis or futures still open', { exact: true })).toBeVisible()
  await expect(positionCard.getByText('Still needs a price')).toHaveCount(0)
  await expect(positionCard.getByText('Already contracted')).toBeHidden()
  await positionCard.getByRole('button', { name: 'More details' }).click()
  await expect(positionCard.getByText('Already contracted')).toBeVisible()
  await expect(positionCard.getByText('5,320 bu', { exact: true }).first()).toBeVisible()
  // GL-1: on the storage tab the feed row is named for its report and geography, and a farm without a market region is told how to get bids.
  await page.goto('/grain/storage')
  await expect(page.getByText(/Previously saved · USDA MARS 2850 · Iowa, display-only; last dated 2026-07-15\./)).toBeVisible()
  await expect(page.locator('.basis-usda')).toHaveCount(0)
  await expect(page.getByText("Set your farm's market region in Farm settings to receive USDA cash bids for your state.")).toBeVisible()
  await page.goto('/today')
  await page.getByRole('list', { name: 'Record' }).getByRole('button', { name: 'Grain delivery' }).click()
  await expect(page).toHaveURL('http://127.0.0.1:4173/grain/contracts')
  await expect(page.getByRole('status').filter({ hasText: 'Recording a grain delivery' })).toBeVisible()
  await expect(page.getByLabel('Crop and year')).toHaveValue('00000000-0000-4000-8000-000000000051')
  await expect(page.getByLabel('Crop and year').locator('option:checked')).toHaveText(/^2026 Corn/)
  await expect(page.getByRole('button', { name: 'Add contract' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Record a sale instead' }).click()
  await expect(page.getByRole('button', { name: 'Add contract' })).toBeVisible()
  expect(unexpected).toEqual([])
})

test('open Grain picks up new Illinois bids and corrections without disturbing a manual bid', async ({ page, context }) => {
  await seedSession(context)
  await page.clock.install()
  const farm = farms[0]!
  const rows = todayRows(farm)
  const bids = [...rows.cash_bids!]
  const unexpected = await mockSupabase(page, [farm], [], true, 1, ownerProfile, userId, {}, {
    ...rows, cash_bids: bids, crop_assignments: [],
    commodities: [...rowsFor('commodities', farm), { id: 'soybeans', name: 'Soybeans', crop_family: 'soybeans', traits: {}, is_active: true, created_at: now, updated_at: now }],
    usda_market_reports: [{ report_id: '3192', name: 'Illinois Grain Bids', geography: 'IL', geography_label: 'Illinois', verified_at: now, verification_note: null, created_at: now, updated_at: now }],
  })
  farmRegions[farm.id] = 'IL'
  let probes = 0
  let reads = 0
  await page.route('https://*.supabase.co/rest/v1/cash_bids*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.searchParams.get('select') !== 'id,updated_at') {
      reads++
      return route.fallback()
    }
    expect(request.headers()['x-farm-rx-expected-user-id']).toBe(userId)
    expect(exactQuery(url, { select: 'id,updated_at', farm_id: 'eq.' + farm.id, order: 'updated_at.desc,id.desc', limit: '1' })).toBe(true)
    probes++
    const { id, updated_at } = bids.at(-1) as { id: string; updated_at: string }
    await route.fulfill({ json: [{ id, updated_at }], headers: {
      'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range', 'content-range': `0-0/${bids.length}`,
    } })
  })
  await page.goto('/grain/storage')
  const elevator = page.locator('#grain-bid-elevator')
  await elevator.fill('My elevator')
  const manualPrice = page.locator('.basis-entry').getByLabel(/Cash price/)
  await manualPrice.fill('4.15')
  const crop = page.locator('.basis-entry').getByLabel('Crop')
  await crop.selectOption('soybeans')
  await expect(manualPrice).toHaveValue('')
  await expect(elevator).toHaveValue('')
  await manualPrice.fill('11.90')
  await crop.selectOption(commodityId)
  await expect(manualPrice).toHaveValue('4.15')
  const panel = page.locator('.basis-usda').filter({ hasText: 'USDA bids for Corn' })
  await expect(panel).toHaveCount(0)
  const initialReads = reads
  await page.clock.fastForward(60_000)
  await expect.poll(() => probes).toBe(1)
  const incoming = { ...bids[0] as object, id: '00000000-0000-4000-8000-000000000096', commodity_id: commodityId,
    elevator: 'Little Egypt', bid_date: '2026-12-31', delivery_start: '2027-01-01', delivery_end: '2027-01-31', cash_price: 4.31, basis: -0.12, notes: '[USDA MARS 3192 · Illinois]',
    feed_source: 'usda_mars', feed_report_id: '3192', feed_geography: 'IL', updated_at: '2026-12-31T22:31:00Z' }
  bids.push(incoming)
  await page.evaluate(() => Object.defineProperty(document, 'hidden', { value: true, configurable: true }))
  await page.clock.fastForward(60_000)
  expect(probes).toBe(1)
  expect(reads).toBe(initialReads)
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await panel.locator('summary').click()
  await expect(panel.getByRole('listitem')).toContainText('Cash $4.31')
  incoming.cash_price = 4.32
  incoming.updated_at = '2026-12-31T22:33:00Z'
  await page.clock.fastForward(60_000)
  await expect(panel.getByRole('listitem')).toContainText('Cash $4.32')
  // The incoming bid still sorts first by update time and ID.
  bids.splice(-1, 0, { ...incoming, id: '00000000-0000-4000-8000-000000000095', elevator: 'River terminal' })
  await page.clock.fastForward(60_000)
  await expect(panel.getByRole('listitem')).toHaveCount(2)
  bids.splice(-2, 1)
  await page.clock.fastForward(60_000)
  await expect(panel.getByRole('listitem')).toHaveCount(1)
  await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { value: false, configurable: true }))
  incoming.cash_price = 4.33
  incoming.updated_at = '2026-12-31T22:35:00Z'
  await page.clock.fastForward(60_000)
  expect(probes).toBe(5)
  await page.evaluate(() => {
    Reflect.deleteProperty(navigator, 'onLine')
    window.dispatchEvent(new Event('online'))
  })
  await expect(panel).toContainText('Cash $4.33')
  await expect(manualPrice).toHaveValue('4.15')
  await panel.locator('summary').click()
  await expect(panel.getByText('Jan 2027', { exact: true })).toBeVisible()
  await expect(elevator).toHaveValue('My elevator')
  await crop.selectOption('soybeans')
  await expect(manualPrice).toHaveValue('11.90')
  expect(unexpected).toEqual([])
})

test('Bins & basis shows the latest Illinois USDA bids separately from farm bids', async ({ page, context }) => {
  await seedSession(context)
  const farm = farms[0]!
  const rows = todayRows(farm)
  const spot = { ...rows.cash_bids![0] as object, id: '00000000-0000-4000-8000-000000000091', farm_id: farm.id, commodity_id: commodityId,
    elevator: 'Little Egypt · Country Elevators', bid_date: '2026-12-30', basis: -0.115, cash_price: 4.2425, delivery_start: null, delivery_end: null,
    notes: '[USDA MARS 3192 · Illinois] basis range -0.4 to 0.17', feed_source: 'usda_mars', feed_report_id: '3192', feed_geography: 'IL' }
  const unexpected = await mockSupabase(page, [farm], [], true, 1, ownerProfile, userId, {}, {
    ...rows,
    commodities: [
      { id: 'corn_non_gmo', name: 'Conventional Corn (Non-GMO)', crop_family: 'corn', traits: {}, is_active: true, created_at: now, updated_at: now },
      ...rowsFor('commodities', farm),
      { id: 'soybeans', name: 'Soybeans', crop_family: 'soybeans', traits: {}, is_active: true, created_at: now, updated_at: now },
    ],
    crop_assignments: [],
    cash_bids: [...rows.cash_bids!, spot,
      { ...spot, id: '00000000-0000-4000-8000-000000000092', delivery_start: '2027-01-01', delivery_end: '2027-01-01', basis: -0.03, cash_price: 4.3, notes: '[USDA MARS 3192 · Illinois] basis range -0.3 to 0.24' },
      { ...spot, id: '00000000-0000-4000-8000-000000000093', bid_date: '2026-12-29' },
      { ...spot, id: '00000000-0000-4000-8000-000000000095', bid_date: '2026-12-29', commodity_id: 'soybeans', cash_price: 12.76 },
      { ...spot, id: '00000000-0000-4000-8000-000000000094', bid_date: '2026-12-29', feed_report_id: '9999', notes: '[USDA MARS 9999 · Illinois]', elevator: 'Test River Terminal' }],
    usda_market_reports: [
      { report_id: '3192', name: 'Illinois Grain Bids', geography: 'IL', geography_label: 'Illinois', verified_at: now, verification_note: null, created_at: now, updated_at: now },
      { report_id: '9999', name: 'Test Illinois Terminals', geography: 'IL', geography_label: 'Illinois', verified_at: now, verification_note: null, created_at: now, updated_at: now },
    ],
  })
  farmRegions[farm.id] = 'IL'
  await page.goto('/grain/storage')
  const panels = page.locator('.basis-usda')
  await expect(panels).toHaveCount(3)
  const beans = panels.filter({ hasText: 'Soybeans' })
  await expect(beans.locator('summary')).toContainText('Earlier report')
  await expect(beans.locator('time')).toHaveAttribute('datetime', '2026-12-29')
  await beans.locator('summary').click()
  await expect(beans.getByRole('listitem')).toContainText('Cash $12.76')
  const terminal = panels.filter({ hasText: '9999' })
  await expect(terminal.locator('time')).toHaveAttribute('datetime', '2026-12-29')
  await terminal.locator('summary').click()
  await expect(terminal.getByRole('listitem')).toContainText('Test River Terminal')
  const panel = panels.filter({ hasText: '3192' }).filter({ hasText: 'USDA bids for Corn' })
  await expect(panel.locator('time')).toHaveAttribute('datetime', '2026-12-30')
  await expect(page.locator('.basis-entry select')).toHaveValue('corn_non_gmo')
  await panel.getByText(/USDA bids for Corn/).click()
  await expect(panel.getByRole('listitem')).toHaveCount(2)
  const current = panel.getByRole('listitem').first()
  await expect(current).toContainText('Little Egypt · Country Elevators')
  await expect(current).toContainText('Spot')
  await expect(current).toContainText('Cash $4.2425 · Basis -$0.115')
  await expect(current).toContainText('USDA basis range -0.4 to 0.17')
  await expect(panel.getByRole('listitem').last()).toContainText('Jan 2027')
  await expect(page.locator('.basis-list')).not.toContainText('Little Egypt')
  await expect(page.locator('#grain-bid-elevator')).toHaveValue('')
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(unexpected).toEqual([])
})

// Grain trust repair: a finished basis contract stores a cash price that already includes its premium, so the
// screens must count that premium once; a crop that is all under contract is never called unpriced; and a bid
// can be entered for a later delivery month, which is what lets a new-crop HTA be valued at a new-crop basis.
test('a finished basis contract counts its premium once, and a new-crop bid keeps its delivery month', async ({ page, context }) => {
  await seedSession(context)
  const farm = farms[0]!
  const contract = (id: string, buyer: string, extra: Record<string, unknown>) => ({ id, farm_id: farm.id, crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null, contract_type: 'basis', buyer, bushels: 7_600, futures_price: null, basis: null, cash_price: null, delivery_start: null, delivery_end: null, contract_number: null, premium_cents_per_bu: 0, notes: null, firm_offer_id: null, created_at: now, updated_at: now, ...extra })
  // $5.00 futures - $0.30 basis + 10¢ premium, stored by finalize_contract_price_leg as $4.80.
  const finished = contract('00000000-0000-4000-8000-0000000000a1', 'Finished Basis', { futures_price: 5, basis: -0.3, premium_cents_per_bu: 10, cash_price: 4.8 })
  const futuresOpen = contract('00000000-0000-4000-8000-0000000000a2', 'Futures Open', { basis: -0.25 })
  const unexpected = await mockSupabase(page, [farm], [], true, 1, ownerProfile, userId, {}, { grain_contracts: [finished, futuresOpen], grain_contract_deliveries: [], grain_contract_audit: [] })
  const savedBids: Array<Record<string, unknown>> = []
  await page.route('https://*.supabase.co/rest/v1/cash_bids*', async (route) => {
    const request = route.request()
    if (request.method() === 'GET' && new URL(request.url()).searchParams.has('id')) { await fulfillJson(route, []); return }
    if (request.method() !== 'POST') { await route.fallback(); return }
    const body = request.postDataJSON() as Record<string, unknown>
    savedBids.push(body)
    const row = { ...body, created_at: now, updated_at: now }
    await fulfillJson(route, (request.headers()['accept'] ?? '').includes('vnd.pgrst.object') ? row : [row])
  })
  await page.goto('/grain')
  const positionCard = page.locator('article.position-card').first()
  // 7,600 of 15,200 bu fully priced at $4.80 (never $4.90), and the other 7,600 bu are under a basis contract, not unpriced.
  await expect(positionCard.locator('p.position-hero')).toHaveText('50% priced at $4.80 average · 0 bu not under contract')
  await expect(positionCard.getByText('7,600 bu', { exact: true }).first()).toBeVisible()
  await page.goto('/grain/contracts')
  const finishedRow = page.locator('tr.contract-row').filter({ hasText: 'Finished Basis' })
  await expect(finishedRow).toContainText('$4.80')
  await expect(finishedRow).not.toContainText('$4.90')
  await page.goto('/grain/storage')
  const bidForm = page.locator('form.basis-entry')
  await bidForm.getByLabel('Elevator').fill('Cargill Olney')
  await bidForm.getByLabel('Basis ($/bu)').fill('-0.25')
  await bidForm.getByLabel(/Delivery month/).fill('2027-11')
  await bidForm.getByRole('button', { name: 'Add basis' }).click()
  await expect.poll(() => savedBids.length).toBe(1)
  expect(savedBids[0]).toMatchObject({ elevator: 'Cargill Olney', basis: -0.25, delivery_start: '2027-11-01', delivery_end: '2027-11-30' })
  await expect(bidForm.getByLabel(/Delivery month/)).toHaveValue('')
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(unexpected).toEqual([])
})

test('Carry shows quarter-cent prices to four decimals instead of rounding them away', async ({ page, context }) => {
  await seedSession(context)
  const unexpected = await mockSupabase(page, [farms[0]!], [], true, 1, ownerProfile, userId, {}, {})
  const savedGrids: Array<Record<string, unknown>> = []
  await page.route('https://*.supabase.co/rest/v1/grain_carry_grids*', async (route) => {
    const request = route.request()
    // The save first reads the row it would replace (none yet), then inserts it.
    if (request.method() === 'GET' && new URL(request.url()).searchParams.has('id')) { await fulfillJson(route, []); return }
    if (request.method() !== 'POST') { await route.fallback(); return }
    const body = request.postDataJSON() as Record<string, unknown>
    savedGrids.push(body)
    const row = { ...body, created_at: now, updated_at: now }
    await fulfillJson(route, (request.headers()['accept'] ?? '').includes('vnd.pgrst.object') ? row : [row])
  })
  await page.goto('/grain/carry')
  const harvestRow = page.locator('table.carry-table tbody tr').first()
  await harvestRow.locator('input').first().fill('4.1025')
  await harvestRow.locator('input').nth(1).fill('-0.30')
  const harvestCash = page.locator('.carry-kpis article').filter({ hasText: 'Harvest cash / bu' })
  // $4.1025 - $0.30 = $3.8025: two decimals would have shown $3.80, a quarter cent the farmer typed and lost.
  await expect(harvestCash.locator('.stat-value')).toHaveText('$3.8025')
  await expect(harvestRow.locator('td[data-label="Cash price"]')).toHaveText('$3.8025')
  // The typed quarter-cent price is what gets saved, too.
  await expect.poll(() => JSON.stringify(savedGrids.at(-1)?.rows ?? null)).toContain('4.1025')
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(unexpected).toEqual([])
})

// GL-3b: a contract typed wrong was a dead end -- no edit, no delete, and a marketing position that
// stayed wrong forever. The control appears only for a contract with no deliveries, it requires a
// reason, and it sends only the fields the farmer actually touched.
test('the Contracts table shows decimal bushels as saved, not rounded', async ({ page, context }) => {
  // Contracts accept amounts like 100.25 bu (a partial firm-offer fill). The bushels column and its total must show
  // the saved figure, or the row reads 100 bu while bushels left and value are worked out from 100.25.
  await seedSession(context)
  const farm = farms[0]!
  const row = (id: string, buyer: string, bushels: number) => ({ id, farm_id: farm.id, crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null, contract_type: 'forward_cash', buyer, bushels, futures_price: null, basis: null, cash_price: 4.75, delivery_start: null, delivery_end: null, contract_number: null, premium_cents_per_bu: 0, notes: null, firm_offer_id: null, created_at: now, updated_at: now })
  const contractRows = [row('00000000-0000-4000-8000-000000000071', 'Whole Bushels', 1_000), row('00000000-0000-4000-8000-000000000072', 'Partial Fill', 100.25)]
  const unexpected = await mockSupabase(page, [farm], [], false, 1, ownerProfile, userId, {}, { grain_contracts: contractRows, grain_contract_deliveries: [], grain_contract_audit: [] })
  await page.goto('/grain/contracts')
  await expect(page.locator('tr.contract-row').filter({ hasText: 'Partial Fill' }).locator('td[data-label="Bushels"]')).toHaveText('100.25')
  await expect(page.locator('tr.contract-row').filter({ hasText: 'Whole Bushels' }).locator('td[data-label="Bushels"]')).toHaveText('1,000')
  await expect(page.locator('tfoot td[data-label="Bushels"]')).toHaveText('1,100.25')
  // Delivered bushels: the box keeps exactly what was typed, and it is read by one strict rule. A comma that is not a thousands
  // mark ("1200,500", or "1200,5" from a phone keyboard with a decimal comma) is refused by name, never read as 1,200,500 or
  // 12,005 bu; a thousands-grouped amount is read as the number it is. A refused box sends nothing.
  const deliveryBox = page.locator('tr.contract-row').filter({ hasText: 'Whole Bushels' }).locator('xpath=following-sibling::tr[1]').getByLabel('Delivered bushels')
  const commaRefusal = page.getByText('A comma in bushels is read only as a thousands mark, like 1,200. For a decimal, use a period, like 1200.5, or leave off the part after the comma.')
  const confirm = page.getByRole('dialog')
  await deliveryBox.fill('1,200')
  await expect(deliveryBox).toHaveValue('1,200')
  await deliveryBox.fill('1200,500')
  await expect(deliveryBox).toHaveValue('1200,500')
  await deliveryBox.press('Enter')
  await expect(commaRefusal).toBeVisible()
  await expect(confirm).toHaveCount(0)
  // Typed one key at a time, as a farmer does: the box is never rewritten under the farmer's fingers, and the whole of it reads
  // as a million -- asked about against this 1,000 bu contract before anything is sent.
  await deliveryBox.fill('')
  await deliveryBox.pressSequentially('1,000,000')
  await expect(deliveryBox).toHaveValue('1,000,000')
  await deliveryBox.press('Enter')
  await expect(confirm).toContainText('This is 999,000 bu more than the contract. Record anyway?')
  await confirm.getByRole('button', { name: 'Go back' }).click()
  await expect(confirm).toHaveCount(0)
  await deliveryBox.fill('1200,5')
  await expect(deliveryBox).toHaveValue('1200,5')
  await deliveryBox.press('Enter')
  await expect(commaRefusal).toBeVisible()
  await expect(confirm).toHaveCount(0)
  expect(unexpected).toEqual([])
})

test('the Contracts table rounds summed decimal bushels to the cent, so float noise never shows', async ({ page, context }) => {
  // Sweep #38/#24: in the browser 5374.4 + 2267.7 + 100.9 is 7742.999999999999, 0.01 + 2267.69 is a hair over 2267.7 and
  // 0.02 + 100.88 a hair under 100.9. The total must read 7,743, and both contracts delivered in full "0 bu left", with no
  // "0.00 bu left" and no "Over-delivered by 0 bu".
  await seedSession(context)
  const farm = farms[0]!
  const row = (id: string, buyer: string, bushels: number) => ({ id, farm_id: farm.id, crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null, contract_type: 'forward_cash', buyer, bushels, futures_price: null, basis: null, cash_price: 4.75, delivery_start: null, delivery_end: null, contract_number: null, premium_cents_per_bu: 0, notes: null, firm_offer_id: null, created_at: now, updated_at: now })
  const contractRows = [row('00000000-0000-4000-8000-000000000081', 'Open Fill', 5_374.4), row('00000000-0000-4000-8000-000000000082', 'Hair Over', 2_267.7), row('00000000-0000-4000-8000-000000000083', 'Hair Under', 100.9)]
  const delivery = (id: string, contractId: string, bushels: number) => ({ id, farm_id: farm.id, grain_contract_id: contractId, bushels, delivered_on: '2026-10-05', note: null, created_at: now })
  const deliveryRows = [delivery('00000000-0000-4000-8000-000000000084', contractRows[1]!.id, 0.01), delivery('00000000-0000-4000-8000-000000000085', contractRows[1]!.id, 2_267.69), delivery('00000000-0000-4000-8000-000000000086', contractRows[2]!.id, 0.02), delivery('00000000-0000-4000-8000-000000000087', contractRows[2]!.id, 100.88)]
  const unexpected = await mockSupabase(page, [farm], [], false, 1, ownerProfile, userId, {}, { grain_contracts: contractRows, grain_contract_deliveries: deliveryRows, grain_contract_audit: [] })
  await page.goto('/grain/contracts')
  const delivered = (buyer: string) => page.locator('tr.contract-row').filter({ hasText: buyer }).locator('td[data-label="Delivered"]')
  await expect(page.locator('tfoot td[data-label="Bushels"]')).toHaveText('7,743')
  await expect(delivered('Hair Over')).toHaveText(/^2,267\.70 bu delivered\s*0 bu left$/)
  await expect(delivered('Hair Under')).toHaveText(/^100\.90 bu delivered\s*0 bu left$/)
  await expect(delivered('Open Fill')).toHaveText(/^0 bu delivered\s*5,374\.40 bu left$/)
  await expect(page.locator('tfoot td[data-label="Delivered"]')).toHaveText(/^2,368\.60 bu delivered\s*5,374\.40 bu left$/)
  expect(unexpected).toEqual([])
})

test('a contract with no deliveries can be corrected with a reason, and one already delivered against cannot', async ({ page, context }) => {
  await seedSession(context)
  contractRepairCalls.length = 0
  const farm = farms[0]!
  const contractRows = [
    { id: '00000000-0000-4000-8000-000000000061', farm_id: farm.id, crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null, contract_type: 'forward_cash', buyer: 'Buyer Typo', bushels: 10_000, futures_price: null, basis: null, cash_price: 4.75, delivery_start: '2026-11-01', delivery_end: '2026-11-30', contract_number: null, premium_cents_per_bu: 0, notes: null, firm_offer_id: null, created_at: now, updated_at: now },
    { id: '00000000-0000-4000-8000-000000000062', farm_id: farm.id, crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null, contract_type: 'forward_cash', buyer: 'Already Delivered', bushels: 8_000, futures_price: null, basis: null, cash_price: 4.80, delivery_start: '2026-12-01', delivery_end: '2026-12-31', contract_number: null, premium_cents_per_bu: 0, notes: null, firm_offer_id: null, created_at: now, updated_at: now },
  ]
  const deliveryRows = [{ id: '00000000-0000-4000-8000-000000000063', farm_id: farm.id, grain_contract_id: '00000000-0000-4000-8000-000000000062', bushels: 1_000, delivered_on: '2026-12-05', note: null, created_at: now }]
  const unexpected = await mockSupabase(page, [farm], [], false, 1, ownerProfile, userId, {}, { grain_contracts: contractRows, grain_contract_deliveries: deliveryRows, grain_contract_audit: [] })
  await page.goto('/grain/contracts')

  // Each contract's delivery, pricing and correction controls sit in the full-width row right under it.
  const actionsFor = (buyer: string) => page.locator('tr.contract-row').filter({ hasText: buyer }).locator('xpath=following-sibling::tr[1]')
  const typo = actionsFor('Buyer Typo')
  const delivered = actionsFor('Already Delivered')
  await expect(typo).toHaveClass('contract-actions-row')
  await expect(delivered).toHaveClass('contract-actions-row')
  // The delivered contract's controls row is really there, so the absence below is about the control.
  await expect(delivered.getByRole('button', { name: 'Record delivery' })).toBeVisible()
  await expect(typo.getByRole('button', { name: 'Correct or delete' })).toBeVisible()
  // A contract with delivered bushels is history, not a draft. The screen offers nothing the database
  // would refuse, so the control is absent rather than present and failing.
  await expect(delivered.getByRole('button', { name: 'Correct or delete' })).toHaveCount(0)
  // And it says why, instead of the control simply vanishing.
  await expect(delivered.getByText('Deliveries are recorded on this contract, so it can no longer be corrected or deleted.', { exact: false })).toBeVisible()

  await typo.getByRole('button', { name: 'Correct or delete' }).click()
  await expect(typo.getByText('Crop year, commodity, type and price cannot be corrected here.', { exact: false })).toBeVisible()
  // The reason is not optional, and refusing it must cost nothing: no request leaves the browser.
  await typo.getByRole('button', { name: 'Save correction' }).click()
  await expect(typo.getByText('Say why you are changing this contract', { exact: false })).toBeVisible()
  expect(contractRepairCalls).toEqual([])

  // A reason with no actual change is not a correction, and must not write an audit row for nothing.
  await typo.getByLabel('Why are you changing this?').fill('nothing actually changed')
  await typo.getByRole('button', { name: 'Save correction' }).click()
  await expect(typo.getByText('Nothing has changed on this contract yet.')).toBeVisible()
  expect(contractRepairCalls).toEqual([])

  await typo.getByLabel('Buyer', { exact: true }).fill('Corrected Buyer')
  await typo.getByLabel('Contract bushels').fill('9250')
  await typo.getByLabel('Why are you changing this?').fill('buyer was typed wrong')
  await typo.getByRole('button', { name: 'Save correction' }).click()
  await expect.poll(() => contractRepairCalls.length).toBe(1)
  expect(contractRepairCalls[0]!.rpc).toBe('edit_grain_contract')
  expect(contractRepairCalls[0]!.body.p_contract_id).toBe('00000000-0000-4000-8000-000000000061')
  expect(contractRepairCalls[0]!.body.p_reason).toBe('buyer was typed wrong')
  // Only what was touched. The delivery window and the contract number were not, so they are absent
  // entirely -- a whole-form payload would let this save undo someone else's correction to them.
  expect(contractRepairCalls[0]!.body.p_changes).toEqual({ buyer: 'Corrected Buyer', bushels: 9250 })
  // Setting a basis or futures price tells the farmer to add a contract note, so the only form that
  // can change one has to offer it.
  await expect(typo.getByLabel('Contract note')).toBeVisible()
  // And the version this page loaded rides along, so the server refuses the write if the row moved.
  expect(contractRepairCalls[0]!.body.p_expected_updated_at).toBe(now)
  expect(unexpected).toEqual([])
})

// LD-1: a scale ticket had nowhere to go. The form records one, the origin decides its crop and crop
// year rather than the farmer typing them, a contract from another crop year is not even offered, and
// a saved ticket can only be voided with a reason -- never edited.
test('a load records its ticket, takes its crop year from the origin, and can only be voided with a reason', async ({ page, context }) => {
  await seedSession(context)
  loadRecordCalls.length = 0
  const farm = farms[0]!
  const binId = '00000000-0000-4000-8000-000000000071'
  const contractRows = [
    { id: '00000000-0000-4000-8000-000000000072', farm_id: farm.id, crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null, contract_type: 'forward_cash', buyer: 'This Year Buyer', bushels: 10_000, futures_price: null, basis: null, cash_price: 4.75, delivery_start: null, delivery_end: null, contract_number: null, premium_cents_per_bu: 0, notes: null, firm_offer_id: null, created_at: now, updated_at: now },
    { id: '00000000-0000-4000-8000-000000000073', farm_id: farm.id, crop_year: 2025, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null, contract_type: 'forward_cash', buyer: 'Carryover Buyer', bushels: 6_000, futures_price: null, basis: null, cash_price: 4.20, delivery_start: null, delivery_end: null, contract_number: null, premium_cents_per_bu: 0, notes: null, firm_offer_id: null, created_at: now, updated_at: now },
  ]
  const binRows = [{ id: binId, farm_id: farm.id, name: 'North dryer bin', capacity_bu: 42_000, location_type: 'on_farm', location_name: null, notes: null, moisture_pct: null, moisture_checked_on: null, created_at: now, updated_at: now }]
  const inventoryRows = [{ id: '00000000-0000-4000-8000-000000000074', farm_id: farm.id, grain_bin_id: binId, crop_year: 2026, commodity_id: commodityId, bushels: 20_000, committed_bushels: 0, measured_at: now, notes: null, created_at: now, updated_at: now }]
  const unexpected = await mockSupabase(page, [farm], [], false, 1, ownerProfile, userId, {}, { grain_contracts: contractRows, grain_bins: binRows, bin_inventory: inventoryRows, grain_contract_deliveries: [], grain_contract_audit: [], grain_loads: [] })
  await page.goto('/grain/loads')

  await expect(page.getByRole('heading', { name: 'Loads', exact: true })).toBeVisible()
  // LD-2: what saving will do is on the screen before the button is pressed. LD-1's "this does not
  // move bushels" sentence is gone because it stopped being true.
  await expect(page.getByRole('group', { name: 'What saving this will do' })).toBeVisible()

  await page.getByRole('combobox', { name: 'Bin', exact: true }).selectOption(binId)
  // The origin decides the lot, and the farmer is shown what it decided rather than typing it.
  await expect(page.getByText('This load is', { exact: false })).toContainText('2026 crop')

  await page.getByRole('radio', { name: 'Against a contract' }).click()
  // A contract from another crop year would be refused by the server, so it is not offered at all.
  await expect(page.getByRole('combobox', { name: 'Contract', exact: true }).getByRole('option')).toHaveText(['Pick a contract', /This Year Buyer/])

  await page.getByRole('combobox', { name: 'Contract', exact: true }).selectOption('00000000-0000-4000-8000-000000000072')
  await page.getByRole('textbox', { name: 'Net bushels' }).fill('910.5')
  await page.getByRole('textbox', { name: 'Ticket number' }).fill('A-1001')
  await page.getByRole('button', { name: 'Save load' }).click()

  await expect.poll(() => loadRecordCalls.length).toBe(1)
  expect(loadRecordCalls[0]!.rpc).toBe('save_grain_load')
  const sent = loadRecordCalls[0]!.body.p_load as Record<string, unknown>
  expect(sent.net_bushels).toBe(910.5)
  expect(sent.destination_grain_contract_id).toBe('00000000-0000-4000-8000-000000000072')
  // LD-4 changed this, and the change is worth stating precisely. The browser still does not
  // DECIDE the lot -- the server does, and refuses anything the bin has no record of. What the
  // browser now sends is what it SHOWED the farmer, so that a bin whose lots changed between the
  // read and the save produces a refusal rather than a ticket naming a crop nobody saw.
  expect(sent.commodity_id).toBe(commodityId)
  expect(sent.crop_year).toBe(2026)
  // Nothing the farmer left blank is sent as an empty value, so the server's own defaults stay in force.
  expect('gross_lbs' in sent).toBe(false)
  expect('truck_equipment_id' in sent).toBe(false)
  // LD-2: the effects the farmer saw and left ticked travel with the save, and the ones this load's
  // shape cannot reach are sent as false rather than omitted -- the server should never have to
  // guess what an absent effect meant.
  expect(sent.effect_bin_out).toBe(true)
  expect(sent.effect_contract_delivery).toBe(true)
  expect(sent.effect_bin_in).toBe(false)
  expect(sent.effect_harvest).toBe(false)
  expect(unexpected).toEqual([])
})

test('a load offers only the effects its shape can reach, and unticking one drops it from the save', async ({ page, context }) => {
  await seedSession(context)
  loadRecordCalls.length = 0
  const farm = farms[0]!
  const binId = '00000000-0000-4000-8000-000000000071'
  const binRows = [{ id: binId, farm_id: farm.id, name: 'North dryer bin', capacity_bu: 42_000, location_type: 'on_farm', location_name: null, notes: null, moisture_pct: null, moisture_checked_on: null, created_at: now, updated_at: now }]
  const inventoryRows = [{ id: '00000000-0000-4000-8000-000000000074', farm_id: farm.id, grain_bin_id: binId, crop_year: 2026, commodity_id: commodityId, bushels: 20_000, committed_bushels: 0, measured_at: now, notes: null, created_at: now, updated_at: now }]
  const unexpected = await mockSupabase(page, [farm], [], false, 1, ownerProfile, userId, {}, { grain_contracts: [], grain_bins: binRows, bin_inventory: inventoryRows, grain_contract_deliveries: [], grain_contract_audit: [], grain_loads: [] })
  await page.goto('/grain/loads')

  const effects = page.getByRole('group', { name: 'What saving this will do' })
  await page.getByRole('combobox', { name: 'Bin', exact: true }).selectOption(binId)

  // A load out of a bin to an elevator can take bushels out of that bin and do nothing else. The
  // other three boxes are not merely disabled -- they are not offered, because the server would
  // refuse them and a box that always fails is a dead end.
  await expect(effects.getByRole('checkbox')).toHaveCount(1)
  await expect(effects.getByRole('checkbox', { name: /Take .* out of North dryer bin/ })).toBeChecked()
  await expect(effects.getByText(/Saving this records the ticket and takes/)).toBeVisible()

  // Unticking it leaves a ticket that changes nothing, and the sentence says exactly that.
  await effects.getByRole('checkbox').uncheck()
  await expect(effects.getByText('Saving this records the ticket and changes nothing else.')).toBeVisible()

  await page.getByRole('combobox', { name: 'Classification' }).selectOption('sale')
  await page.getByRole('combobox', { name: 'Buyer or elevator' }).fill('Riverside Elevator')
  await page.getByRole('textbox', { name: 'Net bushels' }).fill('640')
  await page.getByRole('button', { name: 'Save load' }).click()

  await expect.poll(() => loadRecordCalls.length).toBe(1)
  const sent = loadRecordCalls[0]!.body.p_load as Record<string, unknown>
  expect(sent.sale_kind).toBe('sale')
  expect(sent.effect_bin_out).toBe(false)
  expect(sent.effect_bin_in).toBe(false)
  expect(sent.effect_contract_delivery).toBe(false)
  expect(sent.effect_harvest).toBe(false)
  expect(unexpected).toEqual([])
})

test('committed and free are one farm-level figure per crop year, and carry-over is not charged against this year', async ({ page, context }) => {
  await seedSession(context)
  const farm = farms[0]!
  const binId = '00000000-0000-4000-8000-000000000081'
  // One bin, one commodity, two crop years: 6,000 bushels of the 2025 crop as the baseline and
  // 4,000 of the 2026 crop moved in after it. One contract, for the 2026 crop only.
  const binRows = [{ id: binId, farm_id: farm.id, name: 'Home bin', capacity_bu: 40_000, location_type: 'on_farm', location_name: null, notes: null, moisture_pct: null, moisture_checked_on: null, created_at: now, updated_at: now }]
  const inventoryRows = [{ id: '00000000-0000-4000-8000-000000000082', farm_id: farm.id, grain_bin_id: binId, crop_year: 2025, commodity_id: commodityId, bushels: 6_000, committed_bushels: 5_500, measured_at: now, notes: null, created_at: now, updated_at: now }]
  const movementRows = [{ id: '00000000-0000-4000-8000-000000000083', farm_id: farm.id, grain_bin_id: binId, direction: 'in', bushels: 4_000, commodity_id: commodityId, crop_year: 2026, occurred_on: '2026-10-01', note: null, source_kind: null, grain_load_id: null, created_at: now }]
  const contractRows = [{ id: '00000000-0000-4000-8000-000000000084', farm_id: farm.id, crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null, contract_type: 'forward_cash', buyer: 'This Year Buyer', bushels: 3_000, futures_price: null, basis: null, cash_price: 4.75, delivery_start: null, delivery_end: null, contract_number: null, premium_cents_per_bu: 0, notes: null, firm_offer_id: null, created_at: now, updated_at: now }]
  const unexpected = await mockSupabase(page, [farm], [], false, 1, ownerProfile, userId, {}, { grain_contracts: contractRows, grain_bins: binRows, bin_inventory: inventoryRows, bin_transactions: movementRows, grain_contract_deliveries: [], grain_contract_audit: [], grain_loads: [] })
  await page.goto('/grain/storage')

  const summary = page.getByRole('region', { name: 'Committed and free bushels' })
  await expect(summary).toBeVisible()

  // The 2026 crop owes 3,000 of the 4,000 it holds. The 2025 crop owes nothing, because a
  // current-year contract never reaches back into carry-over grain -- the defect Initiative LD
  // exists to prevent, read off the screen.
  await expect(summary.getByRole('listitem').filter({ hasText: '2026' })).toContainText('3,000')
  await expect(summary.getByRole('listitem').filter({ hasText: '2026' })).toContainText('1,000')
  await expect(summary.getByRole('listitem').filter({ hasText: '2025' })).toContainText('nothing committed')
  await expect(summary.getByRole('listitem').filter({ hasText: '2025' })).toContainText('6,000')

  // The per-bin committed_bushels column says 5,500 for this bin. It is no longer read anywhere, so
  // that number must appear nowhere on the page: a farm-level figure repeated per bin is the same
  // bushels counted twice.
  await expect(page.getByText('5,500')).toHaveCount(0)
  expect(unexpected).toEqual([])
})

test('a bin holding two crop years asks which one a load came from, and hauls the year the farmer picks', async ({ page, context }) => {
  await seedSession(context)
  loadRecordCalls.length = 0
  const farm = farms[0]!
  const carryOverBin = '00000000-0000-4000-8000-000000000091'
  const singleLotBin = '00000000-0000-4000-8000-000000000092'
  // The bin from the LD-3 journey: 6,000 bushels of 2025 carry-over measured as the baseline, and
  // 4,000 of the 2026 crop moved in on top. LD-3 shows 1,000 of the 2026 crop as free; before LD-4
  // this form would not let a farmer record hauling any of it, because the baseline said 2025.
  const binRows = [
    { id: carryOverBin, farm_id: farm.id, name: 'Home bin', capacity_bu: 40_000, location_type: 'on_farm', location_name: null, notes: null, moisture_pct: null, moisture_checked_on: null, created_at: now, updated_at: now },
    { id: singleLotBin, farm_id: farm.id, name: 'North dryer bin', capacity_bu: 42_000, location_type: 'on_farm', location_name: null, notes: null, moisture_pct: null, moisture_checked_on: null, created_at: now, updated_at: now },
  ]
  const inventoryRows = [
    { id: '00000000-0000-4000-8000-000000000093', farm_id: farm.id, grain_bin_id: carryOverBin, crop_year: 2025, commodity_id: commodityId, bushels: 6_000, committed_bushels: 0, measured_at: now, notes: null, created_at: now, updated_at: now },
    { id: '00000000-0000-4000-8000-000000000094', farm_id: farm.id, grain_bin_id: singleLotBin, crop_year: 2026, commodity_id: commodityId, bushels: 20_000, committed_bushels: 0, measured_at: now, notes: null, created_at: now, updated_at: now },
  ]
  // THE MOVEMENT LIST IS DELIBERATELY SHORT. It carries no 2026 row for the carry-over bin, which
  // is what a farm past PostgREST's cap looks like: loadWorkspace reads bin_transactions newest
  // first and unbounded, so the oldest movements -- and an older still-active crop year with them
  // -- simply are not there. Derived from this array the carry-over bin looks like a one-lot 2025
  // bin, and before the LD-4 repair the form would have offered no choice, sent no crop year, and
  // had the save refused with "pick which one this load came from" and no picker to answer with.
  const movementRows: unknown[] = []
  // What the database actually holds, which is what public.bin_lots returns and what
  // save_grain_load reads. The picker must believe this and not the array above.
  const lotRows = [
    { grain_bin_id: carryOverBin, commodity_id: commodityId, crop_year: 2026, bushels: 4_000 },
    { grain_bin_id: carryOverBin, commodity_id: commodityId, crop_year: 2025, bushels: 6_000 },
    { grain_bin_id: singleLotBin, commodity_id: commodityId, crop_year: 2026, bushels: 20_000 },
  ]
  const unexpected = await mockSupabase(page, [farm], [], false, 1, ownerProfile, userId, {}, { grain_contracts: [], grain_bins: binRows, bin_inventory: inventoryRows, bin_transactions: movementRows, bin_lots: lotRows, grain_contract_deliveries: [], grain_contract_audit: [], grain_loads: [] })
  await page.goto('/grain/loads')
  await expect(page.getByRole('heading', { name: 'Loads', exact: true })).toBeVisible()

  // The common case first: a bin holding one crop year answers for itself and asks nothing. A
  // farmer hauling out of it all afternoon taps the bin and nothing else.
  await page.getByRole('combobox', { name: 'Bin', exact: true }).selectOption(singleLotBin)
  await expect(page.getByText('This bin holds one crop year')).toContainText('2026')
  await expect(page.getByRole('combobox', { name: 'Crop year', exact: true })).toHaveCount(0)

  // The carry-over bin holds two, so it asks -- with what each lot holds beside it, so the choice
  // is made against the bin rather than from memory. Neither lot appears in the movement array, so
  // this can only come from the database: the repair, proved.
  await page.getByRole('combobox', { name: 'Bin', exact: true }).selectOption(carryOverBin)
  const cropYear = page.getByRole('combobox', { name: 'Crop year', exact: true })
  await expect(cropYear).toBeVisible()
  await expect(cropYear.getByRole('option')).toHaveText([/Pick which crop year/, /2026.*4,000 bu/, /2025.*6,000 bu/])

  // Saving without answering is refused in the farmer's own words, not the database's. Everything
  // else the form needs is filled first, so the unanswered crop year is the only thing left to
  // complain about and the message below is provably about it.
  await page.getByRole('combobox', { name: 'Classification' }).selectOption('sale')
  await page.getByRole('combobox', { name: 'Buyer or elevator' }).fill('Riverside Elevator')
  await page.getByRole('textbox', { name: 'Net bushels' }).fill('4000')
  await page.getByRole('button', { name: 'Save load' }).click()
  await expect(page.getByText('That bin holds more than one crop year')).toBeVisible()
  expect(loadRecordCalls.length).toBe(0)

  // The 2026 crop: the newer lot, which before LD-4 this bin could never be hauled as. The option
  // value is the whole lot, commodity and year, because a bin can have a record of two crops in one
  // year and the year alone would name neither.
  await cropYear.selectOption(`${commodityId}:2026`)
  await page.getByRole('button', { name: 'Save load' }).click()

  await expect.poll(() => loadRecordCalls.length).toBe(1)
  const sent = loadRecordCalls[0]!.body.p_load as Record<string, unknown>
  expect(sent.origin_grain_bin_id).toBe(carryOverBin)
  // The one thing LD-4 adds to what the browser sends, and only because the farmer named it. A bin
  // holding a single lot still sends nothing at all and lets the server decide, as LD-1 required.
  expect(sent.crop_year).toBe(2026)
  // Both halves of the lot travel with the choice. A bin holding a single lot still sends neither
  // and lets the server settle it, which the second save below checks.
  expect(sent.commodity_id).toBe(commodityId)

  // LD-4 repair (Codex P2 on da028bf): that save emptied the 2026 lot. The form keeps the origin
  // and the chosen year for the next ticket, so without the repair it would sit on an emptied 2026
  // while the picker -- now down to one lot -- stops rendering: every further save refused, and no
  // control on screen to fix it. The bin now holds only 2025, and the form has to notice.
  // The save took all 4,000 bushels of the 2026 lot, so the bin now holds only 2025 -- and the
  // mock's own save did that, rather than the test reaching in to arrange it.
  await expect(page.getByText('This bin holds one crop year')).toContainText('2025')
  await expect(page.getByText('That bin does not hold the 2026 crop')).toHaveCount(0)

  // And the next ticket saves, which is the thing the farmer could not do.
  loadRecordCalls.length = 0
  await page.getByRole('textbox', { name: 'Net bushels' }).fill('250')
  await page.getByRole('button', { name: 'Save load' }).click()
  await expect.poll(() => loadRecordCalls.length).toBe(1)
  const next = loadRecordCalls[0]!.body.p_load as Record<string, unknown>
  // One lot left, so the form asks nothing -- but it still says which lot it was showing, because
  // "the bin holds one crop year" is a claim about a moment and another device can change it.
  expect(next.crop_year).toBe(2025)
  expect(next.commodity_id).toBe(commodityId)
  expect(unexpected).toEqual([])
})

test('a hand-entered bin movement names its crop year, chosen from the lots the bin really holds', async ({ page, context }) => {
  await seedSession(context)
  loadRecordCalls.length = 0
  const farm = farms[0]!
  const binId = '00000000-0000-4000-8000-000000000095'
  const binRows = [{ id: binId, farm_id: farm.id, name: 'Home bin', capacity_bu: 40_000, location_type: 'on_farm', location_name: null, notes: null, moisture_pct: null, moisture_checked_on: null, created_at: now, updated_at: now }]
  const inventoryRows = [{ id: '00000000-0000-4000-8000-000000000096', farm_id: farm.id, grain_bin_id: binId, crop_year: 2025, commodity_id: commodityId, bushels: 6_000, committed_bushels: 0, measured_at: now, notes: null, created_at: now, updated_at: now }]
  // The movement list is empty, as it is past PostgREST's cap: only public.bin_lots knows this bin
  // also holds 4,000 bushels of the 2026 crop. The form has to believe the database.
  const lotRows = [
    { grain_bin_id: binId, commodity_id: commodityId, crop_year: 2026, bushels: 4_000 },
    { grain_bin_id: binId, commodity_id: commodityId, crop_year: 2025, bushels: 6_000 },
  ]
  const unexpected = await mockSupabase(page, [farm], [], false, 1, ownerProfile, userId, {}, { grain_contracts: [], grain_bins: binRows, bin_inventory: inventoryRows, bin_transactions: [], bin_lots: lotRows, grain_contract_deliveries: [], grain_contract_audit: [], grain_loads: [] })
  await page.goto('/grain/storage')
  const bin = page.locator('article.bin-card').filter({ hasText: 'Home bin' })
  await bin.getByRole('button', { name: 'Add or take out grain' }).click()
  const form = bin.locator('form.movement-form')
  await form.getByLabel('Direction').selectOption('out')
  await form.getByLabel('Bushels').fill('1000')
  await form.getByLabel('Date').fill('2026-07-20')

  // Grain going out can only come from a lot the bin holds, and with two there is nothing to guess.
  const cropYear = form.getByLabel('Crop year')
  await expect(cropYear.locator('option')).toHaveText(['Pick a crop year', '2026', '2025'])
  await expect(cropYear).toHaveValue('')

  // Before LD-5 this saved with no crop year and the bushels joined the unknown bucket. Now it asks.
  await form.getByRole('button', { name: 'Add movement' }).click()
  await expect(form.getByText('Pick the crop year of this grain.')).toBeVisible()
  expect(loadRecordCalls.length).toBe(0)

  await cropYear.selectOption('2025')
  await form.getByRole('button', { name: 'Add movement' }).click()
  await expect.poll(() => loadRecordCalls.length).toBe(1)
  expect(loadRecordCalls[0]!.rpc).toBe('append_bin_movement')
  const sent = loadRecordCalls[0]!.body.p_transaction as Record<string, unknown>
  expect(sent.grain_bin_id).toBe(binId)
  expect(sent.direction).toBe('out')
  expect(sent.crop_year).toBe(2025)
  expect(unexpected).toEqual([])
})

test('a bin whose lots cannot be read refuses to save and recovers on the next try, and a refused save lets its lot go', async ({ page, context }) => {
  await seedSession(context)
  loadRecordCalls.length = 0
  const farm = farms[0]!
  const binId = '00000000-0000-4000-8000-0000000000a1'
  const nil = '00000000-0000-0000-0000-000000000000'
  const binRows = [
    { id: binId, farm_id: farm.id, name: 'Home bin', capacity_bu: 40_000, location_type: 'on_farm', location_name: null, notes: null, moisture_pct: null, moisture_checked_on: null, created_at: now, updated_at: now },
  ]
  const inventoryRows = [
    { id: '00000000-0000-4000-8000-0000000000a2', farm_id: farm.id, grain_bin_id: binId, crop_year: 2025, commodity_id: commodityId, bushels: 6_000, committed_bushels: 0, measured_at: now, notes: null, created_at: now, updated_at: now },
  ]
  // Two lots, so the form must ask -- and neither is derivable from the movement array, so every
  // figure below can only have come from the lot read.
  const lotRows = [
    { grain_bin_id: binId, commodity_id: commodityId, crop_year: 2026, bushels: 4_000 },
    { grain_bin_id: binId, commodity_id: commodityId, crop_year: 2025, bushels: 6_000 },
  ]
  const unexpected = await mockSupabase(page, [farm], [], false, 1, ownerProfile, userId, {}, { grain_contracts: [], grain_bins: binRows, bin_inventory: inventoryRows, bin_transactions: [], bin_lots: lotRows, grain_contract_deliveries: [], grain_contract_audit: [], grain_loads: [] })

  // Registered after mockSupabase, so it runs first and hands back whatever it does not handle.
  // The capability probe uses the nil bin id and must never fail, or the whole feature switches off
  // and this journey would be testing the pre-migration form instead.
  let lotsFailing = false
  let lotReads = 0
  await page.route('**/rest/v1/rpc/bin_lots', async (route) => {
    let body: Record<string, unknown> | null = null
    try { body = route.request().postDataJSON() as Record<string, unknown> } catch { body = null }
    const target = typeof body?.p_grain_bin_id === 'string' ? body.p_grain_bin_id : null
    if (target === null || target === nil) { await route.fallback(); return }
    lotReads += 1
    if (lotsFailing) { await route.abort('failed'); return }
    await route.fallback()
  })

  // One refusal from the save RPC, shaped like a real one: a rolled-back transaction, reported with
  // the SQLSTATE this codebase raises for "the bin physically cannot take this".
  let refuseNextSave = false
  await page.route('**/rest/v1/rpc/save_grain_load', async (route) => {
    if (!refuseNextSave) { await route.fallback(); return }
    refuseNextSave = false
    await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'FR001', message: 'that bin does not hold enough of the 2026 crop', details: null, hint: null }) })
  })

  await page.goto('/grain/loads')
  await expect(page.getByRole('heading', { name: 'Loads', exact: true })).toBeVisible()

  // --- The lot read fails, and the form says so instead of guessing from the movement array.
  lotsFailing = true
  await page.getByRole('combobox', { name: 'Bin', exact: true }).selectOption(binId)
  await page.getByRole('combobox', { name: 'Classification' }).selectOption('sale')
  await page.getByRole('combobox', { name: 'Buyer or elevator' }).fill('Riverside Elevator')
  await page.getByRole('textbox', { name: 'Net bushels' }).fill('1000')
  await page.getByRole('button', { name: 'Save load' }).click()
  // Both the inline notice under the bin and the save's own status say it; this is the status.
  await expect(page.getByText('Farm Rx could not read what this bin holds. Check your signal and try again.')).toBeVisible()
  expect(loadRecordCalls.length).toBe(0)

  // And "try again" means it: pressing Save re-issues the read rather than refusing forever. The
  // refusal returns from inside the try, so the refresh in the finally still runs, and that counter
  // moving is the proof. Without it a farmer would be stuck until they switched bins or reloaded.
  const readsBefore = lotReads
  lotsFailing = false
  await page.getByRole('button', { name: 'Save load' }).click()
  await expect.poll(() => lotReads).toBeGreaterThan(readsBefore)

  // The read landed, so the picker appears with both lots and the form asks the question again.
  const cropYear = page.getByRole('combobox', { name: 'Crop year', exact: true })
  await expect(cropYear).toBeVisible()
  await expect(cropYear.getByRole('option')).toHaveText([/Pick which crop year/, /2026.*4,000 bu/, /2025.*6,000 bu/])

  // --- A definitively refused save lets its lot go.
  // The farmer picks 2026. Another truck empties it in the meantime, so the server refuses with
  // FR001 and rolls back -- no ticket was written.
  await cropYear.selectOption(`${commodityId}:2026`)
  refuseNextSave = true
  lotRows.splice(0, 1)
  await page.getByRole('button', { name: 'Save load' }).click()
  await expect(page.getByText('That bin does not hold that many bushels of that crop year.')).toBeVisible()
  expect(loadRecordCalls.length).toBe(0)

  // The bin now holds only 2025, and the form has to follow it. Before this repair the ticket stayed
  // "outstanding" after ANY failure, which froze the chosen lot: the screen would show the 2025 line
  // while every retry still submitted 2026, refused each time, with no control on screen to fix it.
  // The freeze is right only while the outcome is unknown, and a rolled-back refusal is not that.
  await expect(page.getByText('This bin holds one crop year')).toContainText('2025')

  // And the retry goes through, under the lot the screen is actually showing.
  await page.getByRole('button', { name: 'Save load' }).click()
  await expect.poll(() => loadRecordCalls.length).toBe(1)
  const sent = loadRecordCalls[0]!.body.p_load as Record<string, unknown>
  expect(sent.crop_year).toBe(2025)
  expect(sent.commodity_id).toBe(commodityId)
  expect(unexpected).toEqual([])
})

test('hauling a one-lot bin dry drops the year it emptied, rather than refusing every later ticket', async ({ page, context }) => {
  await seedSession(context)
  loadRecordCalls.length = 0
  const farm = farms[0]!
  const binId = '00000000-0000-4000-8000-0000000000b1'
  const binRows = [
    { id: binId, farm_id: farm.id, name: 'Home bin', capacity_bu: 40_000, location_type: 'on_farm', location_name: null, notes: null, moisture_pct: null, moisture_checked_on: null, created_at: now, updated_at: now },
  ]
  const inventoryRows = [
    { id: '00000000-0000-4000-8000-0000000000b2', farm_id: farm.id, grain_bin_id: binId, crop_year: 2026, commodity_id: commodityId, bushels: 4_000, committed_bushels: 0, measured_at: now, notes: null, created_at: now, updated_at: now },
  ]
  // ONE lot. The form shows it as a sentence and asks nothing -- and fills the year into the draft,
  // because "this bin holds one crop year" is a claim about a moment that has to travel with the save.
  const lotRows = [{ grain_bin_id: binId, commodity_id: commodityId, crop_year: 2026, bushels: 4_000 }]
  const unexpected = await mockSupabase(page, [farm], [], false, 1, ownerProfile, userId, {}, { grain_contracts: [], grain_bins: binRows, bin_inventory: inventoryRows, bin_transactions: [], bin_lots: lotRows, grain_contract_deliveries: [], grain_contract_audit: [], grain_loads: [] })

  await page.goto('/grain/loads')
  await expect(page.getByRole('heading', { name: 'Loads', exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Bin', exact: true }).selectOption(binId)
  await expect(page.getByText('This bin holds one crop year')).toContainText('2026')

  // Haul the whole lot. The mock's own save empties it, rather than the test arranging an empty bin.
  await page.getByRole('combobox', { name: 'Classification' }).selectOption('sale')
  await page.getByRole('combobox', { name: 'Buyer or elevator' }).fill('Riverside Elevator')
  await page.getByRole('textbox', { name: 'Net bushels' }).fill('4000')
  await page.getByRole('button', { name: 'Save load' }).click()
  await expect.poll(() => loadRecordCalls.length).toBe(1)
  expect((loadRecordCalls[0]!.body.p_load as Record<string, unknown>).crop_year).toBe(2026)

  // The bin is empty now, and the form says so. The draft must not still be carrying 2026: that year
  // resolves against the RECORDED list, so validation would pass and the next save would reach the
  // server only to be refused FR001 -- with no picker on screen to repair it, because a bin offering
  // no lots renders a sentence rather than a control. This is the farmer stuck.
  await expect(page.getByText('This bin holds no crop with a crop year')).toBeVisible()

  loadRecordCalls.length = 0
  await page.getByRole('textbox', { name: 'Net bushels' }).fill('250')
  await page.getByRole('button', { name: 'Save load' }).click()

  // Refused here, in the farmer's own words, without spending a round trip on a lot the screen is
  // not showing. The message is the local one, and the RPC is never reached.
  await expect(page.getByText('That bin holds no crop with a crop year, so Farm Rx cannot tell which crop year this load is.')).toBeVisible()
  expect(loadRecordCalls.length).toBe(0)
  expect(unexpected).toEqual([])
})

test('a void the bins will not take changes nothing, and still re-reads what they hold', async ({ page, context }) => {
  await seedSession(context)
  loadRecordCalls.length = 0
  const farm = farms[0]!
  const binId = '00000000-0000-4000-8000-0000000000c1'
  const loadId = '00000000-0000-4000-8000-0000000000c3'
  const sourceBin = '00000000-0000-4000-8000-0000000000c4'
  const binRows = [
    { id: binId, farm_id: farm.id, name: 'Home bin', capacity_bu: 40_000, location_type: 'on_farm', location_name: null, notes: null, moisture_pct: null, moisture_checked_on: null, created_at: now, updated_at: now },
    { id: sourceBin, farm_id: farm.id, name: 'North dryer bin', capacity_bu: 42_000, location_type: 'on_farm', location_name: null, notes: null, moisture_pct: null, moisture_checked_on: null, created_at: now, updated_at: now },
  ]
  const inventoryRows = [
    { id: '00000000-0000-4000-8000-0000000000c2', farm_id: farm.id, grain_bin_id: binId, crop_year: 2026, commodity_id: commodityId, bushels: 5_000, committed_bushels: 0, measured_at: now, notes: null, created_at: now, updated_at: now },
  ]
  const lotRows = [{ grain_bin_id: binId, commodity_id: commodityId, crop_year: 2026, bushels: 5_000 }]
  // A transfer already on the record, hauled INTO this bin from another one, so voiding it has to take those bushels
  // back out -- which is the void the bin can refuse.
  const loadRows = [
    { id: loadId, farm_id: farm.id, load_date: '2026-11-01', truck_equipment_id: null, truck_name: null, origin_kind: 'bin', origin_grain_bin_id: sourceBin, origin_crop_assignment_id: null, destination_kind: 'bin', destination_buyer: null, destination_grain_contract_id: null, destination_grain_bin_id: binId, commodity_id: commodityId, crop_year: 2026, gross_lbs: null, tare_lbs: null, net_bushels: 1_000, moisture_pct: null, ticket_number: 'T-1', photo_path: null, notes: null, effect_bin_out: true, effect_bin_in: true, effect_contract_delivery: false, effect_harvest: false, voided_at: null, void_reason: null, created_at: now, updated_at: now },
  ]
  // The bins have moved on since, so the compensating movement cannot be written. The server's
  // answer to that is BLOCKED: nothing changes at all, and the movements in the way are named.
  const blockers = [{ id: '00000000-0000-4000-8000-0000000000c5', grain_bin_id: binId, direction: 'out', bushels: 4_500, commodity_id: commodityId, crop_year: 2026, occurred_on: '2026-11-05', source_kind: null }]
  const unexpected = await mockSupabase(page, [farm], [], false, 1, ownerProfile, userId, {}, { grain_contracts: [], grain_bins: binRows, bin_inventory: inventoryRows, bin_transactions: [], bin_lots: lotRows, grain_contract_deliveries: [], grain_contract_audit: [], grain_loads: loadRows, void_blocked_by: blockers })

  page.on('pageerror', (e) => console.log('PAGEERROR:', e.message))
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE:', m.text()) })
  await page.goto('/grain/loads')
  await expect(page.getByRole('heading', { name: 'Loads', exact: true })).toBeVisible()

  // The form reads the bin's lots once and holds that answer.
  await page.getByRole('combobox', { name: 'Bin', exact: true }).selectOption(binId)
  await expect(page.getByText('This bin holds one crop year')).toContainText('5,000 bu')
  loadRecordCalls.length = 0

  // Another truck empties most of the bin -- which is WHY the void below is blocked. The form is
  // now holding a figure it has no way to know is wrong, and only a re-read can correct it.
  lotRows[0]!.bushels = 500

  // The reason prompt is the app's own dialog, not the browser's, and no journey had ever answered
  // it -- the void path had no browser coverage at all before this one.
  await page.getByRole('button', { name: 'Void', exact: true }).first().click()
  await page.getByRole('textbox', { name: 'Reason' }).fill('entered twice')
  await page.getByRole('button', { name: 'Void this load' }).click()

  // The refusal names what is in the way, in the farmer's words, and says nothing was changed.
  await expect(page.getByText('This ticket cannot be voided yet')).toContainText('4,500 bu')
  await expect.poll(() => loadRecordCalls.filter((call) => call.rpc === 'void_grain_load').length).toBe(1)

  // And the lots are read AGAIN, so the screen stops showing 5,000 bu that are not there. A blocked
  // void is precisely the case where later movements changed those bins, so it is the outcome that
  // most needs a fresh list -- and it was the one outcome that skipped the refresh until round 11,
  // with no journey able to reach it at all until this fixture could answer `blocked`.
  //
  // The figure is what makes this an assertion rather than a decoration: without the refresh the
  // form keeps the answer it already had, and 5,000 stays on screen.
  await expect(page.getByText('This bin holds one crop year')).toContainText('500 bu')
  expect(unexpected).toEqual([])
})

test('movements with no crop year are named even when they cancel out, and an empty bin is never called empty', async ({ page, context }) => {
  await seedSession(context)
  const farm = farms[0]!
  const binId = '00000000-0000-4000-8000-000000000096'
  // A bin with no baseline and no contracts, holding only two pre-LD-2 movements that net to zero:
  // 1,000 bushels in and 1,000 out, neither carrying a crop year. Both Codex findings on #52 live
  // here. Filtering the unknown bucket by its NET hid these two rows entirely, and the empty state
  // that then rendered said "Nothing stored or contracted yet" about a farm with unresolved grain.
  const binRows = [{ id: binId, farm_id: farm.id, name: 'Legacy bin', capacity_bu: 40_000, location_type: 'on_farm', location_name: null, notes: null, moisture_pct: null, moisture_checked_on: null, created_at: now, updated_at: now }]
  const movementRows = [
    { id: '00000000-0000-4000-8000-000000000097', farm_id: farm.id, grain_bin_id: binId, direction: 'in', bushels: 1_000, commodity_id: commodityId, crop_year: null, occurred_on: '2026-09-01', note: null, source_kind: null, grain_load_id: null, created_at: now },
    { id: '00000000-0000-4000-8000-000000000098', farm_id: farm.id, grain_bin_id: binId, direction: 'out', bushels: 1_000, commodity_id: commodityId, crop_year: null, occurred_on: '2026-09-02', note: null, source_kind: null, grain_load_id: null, created_at: now },
  ]
  const unexpected = await mockSupabase(page, [farm], [], false, 1, ownerProfile, userId, {}, { grain_contracts: [], grain_bins: binRows, bin_inventory: [], bin_transactions: movementRows, grain_contract_deliveries: [], grain_contract_audit: [], grain_loads: [] })
  await page.goto('/grain/storage')

  const summary = page.getByRole('region', { name: 'Committed and free bushels' })
  await expect(summary).toBeVisible()

  // The two movements are named, and named as movements rather than as a net of zero. Their crop
  // years are still unassigned, and assigning them can move two different years' figures.
  await expect(summary).toContainText('2 movements that cancel out today')
  await expect(summary).toContainText('can change the figures above even where the movements cancel out today')

  // There are no crop-year figures to show, and that is not the same as nothing being stored. The
  // sentence that said so could never be true here, because this component renders nothing at all
  // when it has neither lots nor unresolved movements.
  await expect(page.getByText('Nothing stored or contracted yet')).toHaveCount(0)
  expect(unexpected).toEqual([])
})

test('Today shows a worker without financial access no grain tile and no grain line, and reads no grain table', async ({ page, context }) => {
  await seedSession(context)
  const reads: string[] = []
  page.on('request', (request) => { const url = new URL(request.url()); if (url.pathname.startsWith('/rest/v1/')) reads.push(url.pathname) })
  const unexpected = await mockSupabase(page, [farms[0]], todayNotifications(farms[0]), false, 1, { memberRole: 'worker', canViewFinancials: false, namedRep: false }, userId, {}, todayRows(farms[0]))
  await page.goto('/today')
  await expect(page.getByRole('heading', { name: 'What are you recording?' })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Record' }).getByRole('button')).toHaveText(['Rain', 'Scouting note', 'Spray record', 'Task', 'Harvest', 'Pass due today'])
  await expect(page.getByRole('link', { name: /^Grain:/ })).toHaveCount(0)
  await expect(page.locator('.today-marketing-summary')).toHaveCount(0)
  const nextUp = page.getByRole('region', { name: 'Next up' })
  await expect(nextUp.getByRole('link')).toHaveCount(4)
  await expect(nextUp.getByText('Service overdue')).toBeVisible()
  await expect(nextUp.getByText('Task overdue')).toBeVisible()
  await expect(nextUp.getByText('Program pass due')).toBeVisible()
  await expect(nextUp.getByText('Low inventory')).toBeVisible()
  await expect(page.getByText('Grain alert')).toHaveCount(0)
  await expect(page.getByText('$4.60')).toHaveCount(0)
  await page.getByRole('button', { name: 'Search farm' }).click()
  await page.getByRole('searchbox').fill('Cargill')
  await expect(page.getByText('No matching records found.')).toBeVisible()
  await page.keyboard.press('Escape')
  expect(reads.filter((path) => /grain|production_estimates|marketing_plan|insurance_units|budget|cost_lines/.test(path))).toEqual([])
  expect(unexpected).toEqual([])
})

test('Today hides a pass skipped on this device before it syncs, reading the queue as it stands', async ({ page, context }) => {
  await seedSession(context)
  const queueKey = `farm-rx-programs-write-queue:v1:${projectRef}:${userId}:${farmA}`
  // A device holding queued work also holds the grant records the app wrote when it opened the farm; the gate verifies pending
  // work against them, so they are seeded as the app would have left them (epoch 1, not revoked).
  await context.addInitScript(({ accessKey, access, queueKey: targetQueue, queue, fenceKey, generationKey, epochKey, changedAt, targetUserId, targetFarmId }) => {
    localStorage.setItem(accessKey, JSON.stringify(access))
    localStorage.setItem(targetQueue, JSON.stringify(queue))
    const fence = { version: 2, generation: 1, token: '00000000-0000-4000-8000-000000000099', serverEpoch: 1, revoked: false, changedAt }
    localStorage.setItem(fenceKey, JSON.stringify(fence))
    localStorage.setItem(generationKey, JSON.stringify({ version: fence.version, generation: fence.generation, token: fence.token, serverEpoch: fence.serverEpoch, changedAt: fence.changedAt }))
    localStorage.setItem(epochKey, JSON.stringify({ version: 1, userId: targetUserId, epochs: { [targetFarmId]: 1 }, validatedAt: changedAt }))
  }, {
    accessKey: `farm-rx-access:v1:${projectRef}:${userId}`,
    access: { version: 1, userId, farms: [farmRow(farms[0])], selectedFarmId: farmA, validatedAt: now },
    queueKey,
    queue: { version: 1, entries: [{ version: 1, module: 'programs', operationId: '00000000-0000-4000-8000-000000000a51', userId, farmId: farmA, enqueuedAt: '2026-07-15T11:00:00.000Z', kind: 'skip_program_pass', assignedPassId: passA, skippedOn: '2026-07-15', reason: 'Too wet to spray' }] },
    fenceKey: `farm-rx-revocation-fence:v1:${projectRef}:${userId}:${farmA}`,
    generationKey: `farm-rx-revocation-generation:v1:${projectRef}:${userId}:${farmA}`,
    epochKey: `farm-rx-server-access-epochs:v1:${projectRef}:${userId}`,
    changedAt: now,
    targetUserId: userId,
    targetFarmId: farmA,
  })
  const unexpected = await mockSupabase(page, [farms[0]], todayNotifications(farms[0]), true, 1, ownerProfile, userId, {}, todayRows(farms[0]))
  // The startup replay of that entry fails the way a dead network does, so the entry stays queued; Today reads the queue as it stands.
  await page.route('**/rest/v1/rpc/skip_program_pass', async (route) => { await route.abort('internetdisconnected') })
  await page.goto('/today')
  const nextUp = page.getByRole('region', { name: 'Next up' })
  await expect(nextUp.getByRole('link')).toHaveCount(4)
  await expect(page.getByText('Program pass due')).toHaveCount(0)
  await expect(page.getByText('Corn pass 2 is due')).toHaveCount(0)
  await expect(nextUp.getByText('Fix the planter')).toBeVisible()
  await expect(nextUp.getByText('Grain alert')).toBeVisible()
  expect(await page.evaluate((key) => (JSON.parse(localStorage.getItem(key) ?? '{"entries":[]}') as { entries: unknown[] }).entries.length, queueKey)).toBe(1)
  expect(unexpected).toEqual([])
})

test('Today gives a named rep a view-only front door with grain alerts and no equipment or task reads', async ({ page, context }) => {
  await seedSession(context)
  const reads: string[] = []
  page.on('request', (request) => { const url = new URL(request.url()); if (url.pathname.startsWith('/rest/v1/')) reads.push(url.pathname) })
  const unexpected = await mockSupabase(page, [farms[0]], todayNotifications(farms[0]), true, 1, { memberRole: null, canViewFinancials: false, namedRep: true }, userId, {}, todayRows(farms[0]))
  await page.goto('/today')
  await expect(page.getByRole('heading', { name: 'Your farm today' })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Record' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /^Grain: Corn 2026: 35% sold/ })).toBeVisible()
  const nextUp = page.getByRole('region', { name: 'Next up' })
  await expect(nextUp.getByRole('link')).toHaveCount(2)
  await expect(nextUp.getByText('Low inventory')).toBeVisible()
  await expect(nextUp.getByText('Grain alert')).toBeVisible()
  await expect(page.getByText('Service overdue')).toHaveCount(0)
  await expect(page.getByText('Program pass due')).toHaveCount(0)
  await expect(page.getByRole('link', { name: /spray window|Weather & Spray/ })).toHaveCount(0)
  expect(reads.filter((path) => /equipment|farm_tasks|farm_member_names/.test(path))).toEqual([])
  expect(unexpected).toEqual([])
})


test('settlement records a contract delivery once, accepts an advance, and guards duplicate submits', async ({ page, context }) => {
  await seedSession(context)
  settlementRecordCalls.length = 0
  const farm = farms[0]!
  const contractId = '00000000-0000-4000-8000-000000000071'
  const deliveryId = '00000000-0000-4000-8000-000000000072'
  const contract = { id: contractId, farm_id: farm.id, crop_year: 2026, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null, contract_type: 'forward_cash', buyer: 'Prairie Elevator', bushels: 1000, futures_price: null, basis: null, cash_price: 4.75, delivery_start: '2026-10-01', delivery_end: '2026-11-30', contract_number: 'PE-71', premium_cents_per_bu: 0, notes: null, created_at: now, updated_at: now, sale_date: null, futures_month: null, pricing_deadline: null, delivery_location: null, fee_cents: 0, marketing_type: null, minimum_price: null, deferred_payment_date: null, landlord_name: null, landlord_share_pct: null }
  const ticket = { id:'00000000-0000-4000-8000-000000000074', farm_id:farm.id, load_date:'2026-10-05', origin_kind:'field',
    origin_crop_assignment_id:'00000000-0000-4000-8000-000000000075', origin_grain_bin_id:null, destination_kind:'contract',
    destination_grain_contract_id:contractId, destination_grain_bin_id:null, destination_buyer:null, sale_kind:'contract', effect_contract_delivery:true,
    crop_year:2026, commodity_id:commodityId, truck_equipment_id:null, truck_name:null, gross_lbs:null, tare_lbs:null, net_bushels:605,
    moisture_pct:null, ticket_number:null, photo_path:null, notes:null, voided_at:null, void_reason:null, created_at:now, updated_at:now }
  const delivery = { id: deliveryId, farm_id: farm.id, grain_contract_id: contractId, bushels: 600, delivered_on: '2026-10-05', note: null, created_at: now, grain_load_id: ticket.id }
  const other = { ...contract, id:'00000000-0000-4000-8000-000000000068', buyer:'River Mill', contract_number:'RM-68', bushels:100, cash_price:5 }
  const earlier = { ...delivery, grain_load_id:null, id:'00000000-0000-4000-8000-000000000069', grain_contract_id:other.id, bushels:100, delivered_on:'2026-10-02' }
  const otherBalance = { id:'00000000-0000-4000-8000-000000000070', farm_id:farm.id, grain_load_id:null, grain_contract_delivery_id:earlier.id,
    settled_on:'2026-10-03', wet_bushels:100, dry_bushels:100, paid_bushels:100, shrink_bushels:0, price_dollars_per_bu:5, gross_cents:50000,
    checkoff_cents:0, discounts_cents:0, net_cents:50000, payment_due_on:null, note:null, created_at:now }
  const estimate = grainRows('production_estimates', farm)![0]!
  const nextCrop = { ...estimate, id: '00000000-0000-4000-8000-000000000052', crop_year: 2027 }
  const rows = { production_estimates: [estimate, nextCrop], grain_contracts: [other, contract], grain_contract_deliveries: [earlier, delivery], grain_settlements: [otherBalance], grain_settlement_payments: [], grain_contract_attachments: [], grain_contract_audit: [], grain_loads: [ticket] }
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const unexpected = await mockSupabase(page, [farm], [], true, 1, ownerProfile, userId, {}, rows)
  // A budget outage must not stop a grower collecting payment for last year's crop.
  await page.route('**/rest/v1/crop_budgets?**', route => route.fulfill({ status: 403, json: { message: 'Budget unavailable' } }))
  await page.goto('/grain')
  const crop = page.locator('article.position-card').filter({ hasText: '2026 crop' })
  const next = page.locator('article.position-card').filter({ hasText: '2027 crop' })
  await expect(next.getByRole('link', { name: 'Marketing plan' })).toBeVisible()
  await expect(next).not.toContainText('still owed')
  await next.getByRole('link', { name: 'Marketing plan' }).click()
  await expect(page.getByRole('heading', { name: 'Monthly marketing plan' })).toBeInViewport()
  await expect(page.getByRole('combobox', { name: 'Harvest year', exact: true })).toHaveValue('2027')
  await page.getByRole('link', { name: 'Overview', exact: true }).click()
  await expect(next).toBeVisible()
  await page.getByRole('combobox', { name: 'Harvest year', exact: true }).selectOption('')
  await expect(crop.getByRole('link', { name: '400 bu left to deliver' })).toBeVisible()
  const money = crop.getByRole('link', { name: /Settlements & payments/ })
  await expect(money).toContainText('600 bu to settle')
  await expect(money).toContainText('$500.00 still owed')
  await money.click()
  const panel = page.getByRole('region', { name: 'Settlements and delivery schedule' })
  await expect(panel.getByRole('heading', { name: 'Settlements and delivery schedule' })).toBeInViewport()
  await expect(page.locator('.contracts-picker select')).toHaveValue(estimate.id)
  await expect(panel).toBeVisible()
  await expect(panel.getByText('Check ticket mismatch: 605 load bu vs 600 contract bu')).toBeVisible()
  await expect(panel.getByText(/load has no scale ticket number/)).toHaveCount(1)
  await panel.getByText('Settlement history (1)', { exact: true }).click()
  await expect(panel.getByRole('heading', { name: /Settlement #000070/ })).toBeVisible()
  await page.getByRole('link', { name: 'Settlements', exact: true }).click()
  await expect(panel.getByRole('heading', { name: 'Settlements and delivery schedule' })).toBeInViewport()
  const settleForm = panel.locator('form').filter({ has: page.getByRole('button', { name: 'Save settlement', includeHidden: true }) })
  await expect(settleForm).toBeHidden()
  await panel.getByText('Record a settlement', { exact: true }).click()
  await settleForm.getByLabel('Delivered sale or contract delivery').selectOption(`delivery:${deliveryId}`)
  await settleForm.getByLabel('Wet bushels').fill('600')
  await settleForm.getByLabel('Dry bushels').fill('590')
  await settleForm.getByLabel('Paid bushels').fill('580')
  await settleForm.getByLabel(/Price per .* bu \(\$\)/).fill('4.7525')
  await settleForm.getByLabel('Checkoff ($)').fill('1.25')
  await settleForm.getByLabel('Other discounts ($)').fill('2.50')
  await settleForm.getByLabel('Settlement date').fill('2026-10-06')
  await settleForm.getByLabel('Payment due date').fill('2026-10-30')
  const settleButton = settleForm.getByRole('button', { name: 'Save settlement' })
  await settleForm.evaluate((form: HTMLFormElement) => { const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!; form.requestSubmit(button); form.requestSubmit(button) })
  await expect.poll(() => settlementRecordCalls.filter((call) => call.rpc === 'save_grain_settlement').length).toBe(1)
  await expect(panel.locator('.grain-settlement-summary')).toContainText('$3,252.70')
  await expect(page.locator('tfoot td[data-label="Value"]')).toContainText('$5,156.45')
  expect((settlementRecordCalls.find((call) => call.rpc === 'save_grain_settlement')!.body.p_settlement as Record<string, unknown>).grain_contract_delivery_id).toBe(deliveryId)

  await panel.getByText('Record a buyer payment', { exact: true }).click()
  const paymentForm = panel.locator('form').filter({ has: page.getByRole('button', { name: 'Save payment' }) })
  const balances = paymentForm.getByLabel('Open settlement')
  await expect(balances.locator('option').filter({ hasText:'$500.00' })).toContainText('River Mill · contract delivery · 2026-10-02')
  await expect(balances.locator('option').filter({ hasText:'$2,752.70' })).toContainText('Prairie Elevator · contract delivery · 2026-10-05')
  const newBalance = rows.grain_settlements.find(row => row.grain_contract_delivery_id === deliveryId)!.id
  const fillBalance = paymentForm.getByRole('button', { name: 'Use remaining balance' })
  const amount = paymentForm.getByLabel('Payment amount ($)')
  await balances.selectOption(otherBalance.id)
  await fillBalance.click()
  await expect(amount).toHaveValue('500.00')
  await balances.selectOption(newBalance)
  await expect(amount).toHaveValue('')
  await expect(balances.locator('option:checked')).toContainText('PE-71')
  await amount.fill('2752.71')
  await paymentForm.getByRole('button', { name: 'Save payment' }).click()
  await expect(paymentForm.getByRole('alert')).toContainText('no more than $2,752.70')
  expect(settlementRecordCalls.filter(call => call.rpc === 'save_grain_settlement_payment')).toHaveLength(0)
  await amount.fill('1000.00')
  await paymentForm.getByLabel('Payment date').fill('2026-10-10')
  await paymentForm.getByLabel('Type').selectOption('advance')
  await paymentForm.getByRole('button', { name: 'Save payment' }).click()
  await expect.poll(() => settlementRecordCalls.filter((call) => call.rpc === 'save_grain_settlement_payment').length).toBe(1)
  await expect(panel.locator('.grain-settlement-summary')).toContainText('$2,252.70')
  await expect(panel.getByRole('row').filter({ hasText: 'Advance' })).toContainText('Prairie Elevator · contract delivery · 2026-10-05')
  await expect(panel.getByRole('row').filter({ hasText: 'Advance' })).toContainText('$1,000.00')
  for (const width of [320, 820]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    expect(await panel.locator('input, select, button, summary').evaluateAll(controls =>
      controls.every(control => control.getBoundingClientRect().height >= 48))).toBe(true)
  }
  await page.getByRole('link', { name: 'Overview', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Harvest year', exact: true })).toHaveValue('2026')
  await expect(money).toContainText('$2,252.70 still owed')
  await expect(money).not.toContainText('bu to settle')
  await crop.getByRole('link', { name: '400 bu left to deliver' }).click()
  await expect(page.getByText('Recording a grain delivery')).toBeVisible()
  await page.getByRole('link', { name: 'Settlements', exact: true }).click()
  await expect(panel.getByRole('heading', { name: 'Settlements and delivery schedule' })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await panel.getByText('Record a buyer payment', { exact: true }).click()
  for (const [id, due] of [[newBalance, '1752.70'], [otherBalance.id, '500.00']]) {
    await balances.selectOption(id)
    await fillBalance.click()
    await expect(amount).toHaveValue(due)
    await expect(paymentForm.getByLabel('Type')).toHaveValue('payment')
    await paymentForm.getByRole('button', { name: 'Save payment' }).click()
    await expect(balances.locator(`option[value="${id}"]`)).toHaveCount(0)
    await expect(fillBalance).toHaveCount(0)
  }
  expect(settlementRecordCalls.filter(call => call.rpc === 'save_grain_settlement_payment')).toHaveLength(3)
  await page.getByRole('link', { name: 'Overview', exact: true }).click()
  await expect(money).toContainText('$3,252.70 received')
  await page.reload()
  await expect(money).toContainText('$3,252.70 received')
  await expect(money).not.toContainText('still owed')
  expect(errors).toEqual([])
  expect(unexpected).toEqual([])
})

test('harvest years stay separate and a partial HTA retains its whole delivery obligation', async ({ page, context }) => {
  await seedSession(context)
  const farm = farms[0]!
  const contract = {
    id:'00000000-0000-4000-8000-000000000073', farm_id:farm.id, commodity_id:commodityId, crop_year:2026,
    operating_entity_id:null, enterprise_label:null, contract_type:'hta', buyer:'Prairie Elevator',
    bushels:10000, futures_price:5, basis:null, cash_price:null, delivery_start:null, delivery_end:null,
    contract_number:'HTA-62', premium_cents_per_bu:10, notes:null, created_at:now, updated_at:now,
    futures_month:'2026-12-01', fee_cents:0, marketing_history:[] as unknown[],
  }
  const estimate = grainRows('production_estimates', farm)![0]!
  const rows = {
    production_estimates:[estimate, { ...estimate, id:'00000000-0000-4000-8000-000000000052', crop_year:2025, actual_bushels:3000, drives_math:'actual' }],
    grain_contracts:[contract],
  }
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const unexpected = await mockSupabase(page, [farm], [], false, 1, ownerProfile, userId, {}, rows)
  await page.route('**/rest/v1/rpc/amend_grain_contract', async route => {
    const body = route.request().postDataJSON()
    expect(body.p_farm_id).toBe(farm.id)
    expect(body.p_contract_id).toBe(contract.id)
    expect(body.p_expected).toBe(now)
    expect(body.p_request).toMatchObject({ kind:'price', bushels:2000, value:-0.3, reason:'Elevator confirmation' })
    contract.marketing_history.push({ request:body.p_request, before:{crop_year:2026}, by:userId, at:now, price:4.8 })
    contract.updated_at = '2026-07-16T12:00:00.000Z'
    await fulfillJson(route, contract)
  })
  await page.goto('/grain/contracts')
  const year = page.getByRole('combobox', { name:'Harvest year', exact:true })
  await year.selectOption('2025')
  await expect(page.locator('tr.contract-row')).toHaveCount(0)
  await year.selectOption('2026')
  await expect(page.locator('tr.contract-row')).toHaveCount(1)
  const panel = page.locator('.grain-amend')
  await panel.locator('summary').click()
  await panel.getByLabel('Bushels').fill('2000')
  await panel.getByLabel('Basis $/bu').fill('-0.30')
  await panel.getByLabel('Reason or reference').fill('Elevator confirmation')
  await panel.getByRole('button', { name:'Save amendment' }).click()
  await expect(page.getByRole('dialog')).toContainText('2,000 bu at $4.80/bu')
  await page.getByRole('button', { name:'Record amendment' }).click()
  await expect(page.locator('.grain-history')).toContainText('2,000 bu priced')
  await expect(page.locator('tfoot td[data-label="Bushels"]')).toHaveText('10,000')
  await expect(page.locator('tfoot td[data-label="Value"]')).toContainText('9,600')
  await page.locator('.grain-history summary').click()
  await expect(page.locator('.grain-history li')).toContainText('Elevator confirmation')
  expect(contract.marketing_history).toHaveLength(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  expect(errors).toEqual([])
  expect(unexpected).toEqual([])
})

test('carryover without planted fields retains actual harvest and rejects a second opening', async ({ page, context }) => {
  await seedSession(context)
  const farm = farms[0]!
  const rows: unknown[] = []
  const unexpected = await mockSupabase(page, [farm], [], true, 1, ownerProfile, userId, {}, { production_estimates:rows })
  await page.route('**/rest/v1/production_estimates?*', async route => {
    const request = route.request()
    if (request.method() === 'GET' && new URL(request.url()).searchParams.has('id')) return fulfillJson(route, [])
    if (request.method() !== 'POST') return route.fallback()
    const record = request.postDataJSON()
    expect(record).toMatchObject({ farm_id:farm.id, crop_year:2025, commodity_id:commodityId, operating_entity_id:null,
      planted_acres:0, expected_bushels:0, actual_bushels:3125.25, aph_yield:170, drives_math:'actual', notes:'Opening position as of 2025-12-31' })
    const saved = { ...record, created_at:now, updated_at:now }
    rows.push(saved)
    await fulfillJson(route, [saved])
  })
  await page.goto('/grain')
  const opening = page.locator('.grain-opening')
  async function enter() {
    if (!await opening.getByLabel('Harvest year').isVisible()) await opening.locator('summary').click()
    await opening.getByLabel('Harvest year').fill('2025')
    await opening.getByRole('combobox', { name:'Crop', exact:true }).selectOption(commodityId)
    await opening.getByLabel('Historical yield').fill('170')
    await opening.getByLabel('Harvested bushels').fill('3125.25')
  }
  await enter()
  await opening.getByLabel('As of').fill('2024-12-31')
  await opening.getByRole('button', { name:'Add opening position' }).click()
  await expect(opening.getByRole('alert')).toContainText('before the harvest year')
  await opening.getByLabel('As of').fill('2025-12-31')
  await opening.getByRole('button', { name:'Add opening position' }).click()
  await expect(page.getByText('Opening position as of 2025-12-31', { exact:true })).toBeVisible()
  await expect(page.locator('.position-hero')).toContainText('3,125')
  await enter()
  await opening.getByLabel('As of').fill('2025-12-31')
  await opening.getByRole('button', { name:'Add opening position' }).click()
  await expect(opening.getByRole('alert')).toContainText('already has a position')
  expect(rows).toHaveLength(1)
  expect(unexpected).toEqual([])
})

test('grain alerts explain automatic delivery and reconfirm an unchanged list of extra recipients', async ({ page, context }) => {
  await seedSession(context)
  const farm = farms[0]!
  const unexpected = await mockSupabase(page, [farm], [], true)
  const saved = { farm_id: farm.id, alert_emails: ['office@example.test'], updated_at: now }
  let confirmed = false
  await page.route('https://*.supabase.co/rest/v1/grain_alert_settings*', async route => {
    const request = route.request()
    expect(new URL(request.url()).searchParams.get('farm_id')).toBe('eq.' + farm.id)
    if (request.method() === 'PATCH') {
      expect(request.postDataJSON()).toMatchObject({
        farm_id: farm.id, alert_emails: saved.alert_emails, recipient_owner_id: userId, recipient_access_epoch: 1,
      })
      confirmed = true
    } else expect(request.method()).toBe('GET')
    await fulfillJson(route, [{ ...saved, recipient_owner_id: confirmed ? userId : null, recipient_access_epoch: confirmed ? 1 : null }])
  })
  await page.goto('/grain/alerts')
  await expect(page.getByText(/even when the app is closed/)).toBeVisible()
  const card = page.locator('.alert-email-card')
  await expect(card).toContainText('Extra copies are paused')
  await expect(card.getByLabel('Email addresses')).toHaveValue('office@example.test')
  await card.getByRole('button', { name: 'Save emails' }).click()
  await expect(card).not.toContainText('Extra copies are paused')
  expect(confirmed).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  await page.route('https://*.supabase.co/rest/v1/farm_memberships*', async route => {
    if (new URL(route.request().url()).searchParams.get('select') !== 'user_id') return route.fallback()
    await fulfillJson(route, [{ user_id: '00000000-0000-4000-8000-00000000b002' }])
  })
  await page.reload()
  await expect(page.getByText('The owner who receives grain alerts can change who gets a copy.')).toBeVisible()
  await expect(card).toHaveCount(0)
  expect(unexpected).toEqual([])
})

test('lender report prints only the selected harvest and exports the sale month and partial price', async ({ page, context }) => {
  await seedSession(context)
  const farm = farms[0]!
  const contract = {
    id:'00000000-0000-4000-8000-000000000073', farm_id:farm.id, commodity_id:commodityId, crop_year:2026,
    operating_entity_id:null, enterprise_label:null, contract_type:'hta', buyer:'Prairie Elevator',
    bushels:10000, futures_price:5, basis:null, cash_price:null, delivery_start:null, delivery_end:null,
    contract_number:'HTA-62', premium_cents_per_bu:10, notes:null, created_at:now, updated_at:now,
    sale_date:'2025-10-20', futures_month:'2026-12-01', fee_cents:0,
    marketing_history:[{ request:{ kind:'price', id:'00000000-0000-4000-8000-000000000072', reason:'October confirmation', value:-0.30, bushels:2000 }, before:{crop_year:2026}, by:userId, at:now, price:4.8 }],
  }
  const estimate = grainRows('production_estimates',farm)![0]
  const unexpected = await mockSupabase(page,[farm],[],true,1,ownerProfile,userId,{}, {
    production_estimates:[{ ...estimate, drives_math:'actual', actual_bushels:12000 }], grain_contracts:[contract],
  })
  await page.goto('/grain/plan')
  await page.getByLabel('What if production drops').fill('25')
  await expect(page.locator('.grain-plan-goals')).toContainText('1,000 bu short of commitments')
  await page.getByRole('button',{ name:'Lender position report' }).click()
  const report = page.locator('.grain-lender-report')
  await expect(report).toContainText('$9,600.00')
  await expect(report.locator('tbody tr')).toHaveCount(36)
  const download = page.waitForEvent('download')
  await report.getByRole('button',{ name:'Download CSV' }).click()
  const file = await download
  const csv = await (await import('node:fs/promises')).readFile(await file.path(),'utf8')
  expect(csv.split('\r\n').find(line => line.startsWith('"2025-10"'))).toContain('"10000"')
  expect(csv.split('\r\n').find(line => line.startsWith('"2025-10"'))).toContain('"9600"')
  expect(csv.split('\r\n').find(line => line.startsWith('"2026-10"'))).not.toContain('"9600"')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  await page.emulateMedia({ media:'print' })
  await expect(report).toBeVisible()
  await expect(page.getByText('Monthly marketing plan',{exact:true})).toBeHidden()
  await expect(report.locator('tbody tr').last()).toBeVisible()
  expect(unexpected).toEqual([])
})

test('purchase contract entry persists sale terms and private contract documents', async ({ page, context }) => {
  await seedSession(context)
  const farm = farms[0]!
  const contractRows: Record<string, unknown>[] = []
  const attachmentRows: Record<string, unknown>[] = []
  const unexpected = await mockSupabase(page, [farm], [], false, 1, ownerProfile, userId, {}, {
    grain_contracts: contractRows,
    grain_contract_attachments: attachmentRows,
  })
  const contractWrites: Record<string, unknown>[] = []
  const storageCalls: Array<{ method: string; path: string; headers: Record<string, string>; body: unknown }> = []
  let finishSecondSale!: () => void
  const secondSale = new Promise<void>(resolve => { finishSecondSale = resolve })
  let uploadAttempts = 0
  let deleteAttempts = 0
  let objectExists = false
  await context.route('**/object/sign/farm-rx-grain-contracts/test.pdf?token=synthetic', route =>
    route.fulfill({ status: 200, contentType: 'text/plain', body: 'Synthetic contract' }))
  await page.route('https://*.supabase.co/rest/v1/grain_contracts*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET') {
      if (url.searchParams.has('id')) { await fulfillJson(route, []); return }
      await fulfillJson(route, contractRows)
      return
    }
    if (request.method() !== 'POST') { await route.fallback(); return }
    const body = request.postDataJSON() as Record<string, unknown>
    contractWrites.push(body)
    if (contractWrites.length === 2) await secondSale
    const saved = { ...body, created_at: now, updated_at: now }
    contractRows.push(saved)
    await fulfillJson(route, saved)
  })
  await page.route('https://*.supabase.co/rest/v1/grain_contract_attachments*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET') {
      const contractFilter = url.searchParams.get('grain_contract_id')?.replace(/^eq\./, '')
      await fulfillJson(route, attachmentRows.filter((row) => !contractFilter || row.grain_contract_id === contractFilter))
      return
    }
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>
      const saved = { ...body, created_at: now }
      attachmentRows.splice(0, attachmentRows.length, saved)
      await fulfillJson(route, saved)
      return
    }
    if (request.method() === 'PATCH') {
      const id = url.searchParams.get('id')?.replace(/^eq\./, '')
      const row = attachmentRows.find((item) => item.id === id)
      if (row) Object.assign(row, request.postDataJSON() as Record<string, unknown>)
      await fulfillJson(route, row ? [row] : [])
      return
    }
    if (request.method() === 'DELETE') {
      const id = url.searchParams.get('id')?.replace(/^eq\./, '')
      const index = attachmentRows.findIndex((item) => item.id === id)
      const removed = index < 0 ? [] : attachmentRows.splice(index, 1)
      await fulfillJson(route, removed.map((row) => ({ id: row.id })))
      return
    }
    await route.fallback()
  })
  await page.route('https://*.supabase.co/storage/v1/object/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    let body: unknown = null
    try { body = request.postDataJSON() } catch { /* binary file upload */ }
    storageCalls.push({ method: request.method(), path: url.pathname, headers: request.headers(), body })
    if (request.method() === 'POST' && /\/storage\/v1\/object\/farm-rx-grain-contracts\//.test(url.pathname)) {
      uploadAttempts += 1
      objectExists = true
      if (uploadAttempts === 1 || uploadAttempts === 3) { await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'Synthetic interrupted upload' }) }); return }
      await fulfillJson(route, { Key: url.pathname }); return
    }
    if (request.method() === 'POST' && /\/storage\/v1\/object\/sign\/farm-rx-grain-contracts\//.test(url.pathname)) { await fulfillJson(route, { signedURL: '/storage/v1/object/sign/farm-rx-grain-contracts/test.pdf?token=synthetic' }); return }
    if (request.method() === 'DELETE' && url.pathname.endsWith('/storage/v1/object/farm-rx-grain-contracts')) {
      deleteAttempts += 1
      objectExists = false
      // Simulate a lost response after the object was removed. The metadata tombstone must remain
      // and a later retry must treat missing storage as success.
      if (deleteAttempts === 2) { await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'Synthetic lost removal response' }) }); return }
      await fulfillJson(route, {})
      return
    }
    unexpected.push(`UNEXPECTED storage ${request.method()} ${url.pathname}`)
    await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'Unexpected storage request' }) })
  })

  await page.goto('/grain/contracts')
  const entry = page.locator('form.contract-entry')
  await entry.getByLabel('Buyer').fill('Browser Test Elevator')
  await entry.getByRole('spinbutton', { name: 'Bushels', exact: true }).fill('2400')
  await entry.getByRole('button', { name: 'Enter futures and basis' }).click()
  await entry.getByLabel('Futures $/bu').fill('5.125')
  await entry.getByLabel('Basis $/bu').fill('-0.375')
  await expect(entry.locator('output')).toContainText('$4.75')
  await entry.locator('summary').click()
  await entry.getByLabel('Sale date').fill('2026-07-13')
  await entry.getByLabel('Futures month').fill('2026-12')
  await entry.getByLabel('Delivery location').fill('North scale')
  await entry.getByLabel('Pricing deadline').fill('2026-11-15')
  await entry.getByLabel('Fees, total dollars').fill('12.34')
  await entry.getByLabel('Landlord name').fill('Landlord Test')
  await entry.getByLabel('Landlord share of gross bushels, %').fill('25')
  await entry.getByRole('button', { name: 'Add contract' }).click()
  await expect.poll(() => contractWrites.length).toBe(1)
  expect(contractWrites[0]).toMatchObject({ contract_type: 'forward_cash', buyer: 'Browser Test Elevator', bushels: 2400, cash_price: 4.75, futures_price: 5.125, basis: -0.375, sale_date: '2026-07-13', futures_month: '2026-12-01', delivery_location: 'North scale', pricing_deadline: '2026-11-15', fee_cents: 1234, landlord_name: 'Landlord Test', landlord_share_pct: 25 })
  const contractId = String(contractWrites[0]!.id)
  const row = page.locator('tr.contract-row').filter({ hasText: 'North scale' })
  await expect(row).toContainText('Sold')
  await expect(row).toContainText('Futures 2026-12')
  await expect(row).toContainText('North scale')
  await expect(row).toContainText('Fees $12.34')
  await expect(row).toContainText('Landlord Test: 25%')

  // Delayed-price is a real unpriced purchase contract: there is no price box to accidentally fill
  // with a made-up value, but its bushels still show in the saved farm position.
  await entry.getByRole('spinbutton', { name: 'Bushels', exact: true }).fill('3000')
  const arrangement = entry.getByLabel('Sales arrangement')
  const viewport = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 844 })
  expect(await arrangement.evaluate(select => select.scrollWidth <= select.clientWidth)).toBe(true)
  await arrangement.selectOption('delayed_price')
  await page.setViewportSize(viewport)
  await expect(entry.getByLabel('Cash $/bu')).toHaveCount(0)
  await entry.getByRole('button', { name: 'Add contract' }).click()
  await expect.poll(() => contractWrites.length).toBe(2)
  expect(contractWrites[1]).toMatchObject({ contract_type: 'forward_cash', buyer: 'Browser Test Elevator', bushels: 3000, cash_price: null, marketing_type: 'delayed_price', minimum_price: null })

  const nextBushels = entry.getByRole('spinbutton', { name: 'Bushels', exact: true })
  await expect(nextBushels).toBeDisabled()
  finishSecondSale()
  await expect(nextBushels).toBeEditable()
  await expect(nextBushels).toHaveValue('')

  // A floor contract keeps its minimum while the cash price is open; it never enters the priced total.
  await nextBushels.fill('1800')
  await entry.getByLabel('Sales arrangement').selectOption('minimum_price')
  await expect(entry.getByLabel('Cash $/bu')).toHaveCount(0)
  await entry.getByLabel('Minimum cash price, $/bu').fill('3.80')
  await entry.getByRole('button', { name: 'Add contract' }).click()
  await expect.poll(() => contractWrites.length).toBe(3)
  expect(contractWrites[2]).toMatchObject({ contract_type: 'forward_cash', buyer: 'Browser Test Elevator', bushels: 1800, cash_price: null, marketing_type: 'minimum_price', minimum_price: 3.8 })

  const document = row.locator('xpath=following-sibling::tr[1]').locator('.contract-actions')
  await document.getByLabel('Contract document').setInputFiles({ name: 'signed.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-synthetic') })
  await expect(document.getByText('Upload is unfinished. Choose the same file to retry it, or cancel it.')).toBeVisible()
  expect(attachmentRows[0]).toMatchObject({ upload_state: 'uploading', file_name: 'signed.pdf' })
  // The first response is lost after Storage created the object. Retrying clears that exact path,
  // reuploads the same file, and only then marks the reservation ready.
  await document.getByLabel('Retry unfinished upload with the same file').setInputFiles({ name: 'signed.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-synthetic') })
  await expect.poll(() => attachmentRows.length).toBe(1)
  await expect(document.getByText('Document saved privately.')).toBeVisible()
  const attachment = attachmentRows[0]!
  expect(attachment).toMatchObject({ farm_id: farm.id, grain_contract_id: contractId, file_name: 'signed.pdf', content_type: 'application/pdf', size_bytes: Buffer.byteLength('%PDF-synthetic'), upload_state: 'ready' })
  expect(attachment.object_path).toMatch(new RegExp(`^${farm.id}/${contractId}/${attachment.id}\\.pdf$`))
  const uploadCall = storageCalls.find((call) => call.method === 'POST' && call.path.includes('/farm-rx-grain-contracts/'))
  expect(uploadCall?.headers['x-farm-rx-expected-user-id']).toBe(userId)
  expect(uploadCall?.headers['x-farm-rx-access-epochs']).toContain(farm.id)
  expect(storageCalls.filter((call) => call.method === 'POST' && call.path.includes('/farm-rx-grain-contracts/'))).toHaveLength(2)
  expect(storageCalls.some((call) => call.method === 'DELETE' && call.path.endsWith('/storage/v1/object/farm-rx-grain-contracts'))).toBe(true)

  const opened = page.waitForEvent('popup')
  await document.getByRole('button', { name: 'Open signed.pdf' }).click()
  const tab = await opened
  await expect(tab.locator('body')).toContainText('Synthetic contract')
  expect(await tab.evaluate(() => window.opener === null)).toBe(true)
  await tab.close()
  const signCall = storageCalls.find((call) => call.method === 'POST' && call.path.includes('/object/sign/'))
  expect(signCall?.headers['x-farm-rx-expected-user-id']).toBe(userId)
  expect(signCall?.headers['x-farm-rx-access-epochs']).toContain(farm.id)

  await document.getByRole('button', { name: 'Remove' }).click()
  const removeDialog = page.getByRole('dialog')
  await expect(removeDialog).toBeVisible()
  await expect(removeDialog).toContainText('signed.pdf')
  await removeDialog.getByRole('button', { name: 'Remove document' }).click()
  await expect(document.getByText('Removal is unfinished. Finish removal to clear this document.')).toBeVisible()
  expect(attachmentRows[0]).toMatchObject({ upload_state: 'removing' })
  await document.getByRole('button', { name: 'Finish document removal' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Finish removal' }).click()
  await expect.poll(() => attachmentRows.length).toBe(0)

  // A failed upload keeps its reservation and can be explicitly canceled after its exact object is cleaned up.
  await document.getByLabel('Contract document').setInputFiles({ name: 'cancel-me.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-cancel') })
  await expect(document.getByText('Upload is unfinished. Choose the same file to retry it, or cancel it.')).toBeVisible()
  expect(attachmentRows[0]).toMatchObject({ upload_state: 'uploading', file_name: 'cancel-me.pdf' })
  await document.getByRole('button', { name: 'Cancel unfinished upload' }).click()
  await expect.poll(() => attachmentRows.length).toBe(0)
  expect(objectExists).toBe(false)
  // The shared client must also add both headers on retries, removal and cancellation.
  const removals = storageCalls.filter(call => call.method === 'DELETE')
  expect(removals.length).toBeGreaterThanOrEqual(3)
  for (const call of removals) {
    expect(call.headers['x-farm-rx-expected-user-id']).toBe(userId)
    expect(call.headers['x-farm-rx-access-epochs']).toContain(farm.id)
  }
  expect(unexpected).toEqual([])
})

test('completed spray handoff filters to the matching unlinked spray pass and never saves on selection', async ({ page, context }) => {
  await seedSession(context)
  const crop = '00000000-0000-4000-8000-000000000051'
  const otherCrop = '00000000-0000-4000-8000-000000000052'
  const assignment = '00000000-0000-4000-8000-000000000611'
  const otherAssignment = '00000000-0000-4000-8000-000000000612'
  const matchingPass = '00000000-0000-4000-8000-000000000621'
  const unrelatedSpray = '00000000-0000-4000-8000-000000000622'
  const nonSpray = '00000000-0000-4000-8000-000000000623'
  const linkedPass = '00000000-0000-4000-8000-000000000624'
  const application = '00000000-0000-4000-8000-000000000631'
  const alreadyLinkedApplication = '00000000-0000-4000-8000-000000000632'
  const staleApplication = '00000000-0000-4000-8000-000000000633'
  const recordRows = [
    { id: application, farm_id: farmA, crop_assignment_id: crop, application_date: '2026-07-14', applied_acres: 72, status: 'completed' },
    { id: alreadyLinkedApplication, farm_id: farmA, crop_assignment_id: crop, application_date: '2026-07-12', applied_acres: 70, status: 'completed' },
  ]
  const assignedPass = (id: string, sequence: number, name: string, activity_type: 'spray' | 'fertility', status: 'planned' | 'applied', application_record_id: string | null = null) => ({
    id, assignment_id: assignment, source_program_pass_id: null, source_revision: 1, sequence, name,
    pass_type: activity_type === 'spray' ? 'post' : 'planter_fertility', activity_type,
    timing_label: null, target_date: null, planting_offset_days: null, reminder_lead_days: 3, notes: null,
    due_on: '2026-07-14', due_source: 'manual', is_field_override: false, status,
    applied_on: status === 'applied' ? '2026-07-12' : null, applied_acres: status === 'applied' ? 70 : null,
    skipped_on: null, skip_reason: null, cancelled_at: null, cancel_reason: null, application_record_id, products: [],
  })
  const assignmentRows = [
    { assignment_id: assignment, farm_id: farmA, program_id: '00000000-0000-4000-8000-000000000641', program_name_snapshot: 'Corn protection', program_kind_snapshot: 'chemical', assignment_status: 'active', template_revision: 1, current_template_revision: 1, crop_assignment_id: crop, field_id: fieldA, field_name: 'North Forty', commodity_id: commodityId, commodity_name: 'Corn', crop_year: 2026, planting_sequence: 1, planting_date: '2026-04-20', planted_acres: 80, passes: [assignedPass(matchingPass, 1, 'Post-emerge spray', 'spray', 'planned'), assignedPass(nonSpray, 2, 'Side-dress', 'fertility', 'planned'), assignedPass(linkedPass, 3, 'Earlier spray', 'spray', 'applied', alreadyLinkedApplication)] },
    { assignment_id: otherAssignment, farm_id: farmA, program_id: '00000000-0000-4000-8000-000000000642', program_name_snapshot: 'Other crop plan', program_kind_snapshot: 'chemical', assignment_status: 'active', template_revision: 1, current_template_revision: 1, crop_assignment_id: otherCrop, field_id: fieldA, field_name: 'North Forty', commodity_id: 'soybeans', commodity_name: 'Soybeans', crop_year: 2026, planting_sequence: 1, planting_date: '2026-04-21', planted_acres: 60, passes: [{ ...assignedPass(unrelatedSpray, 1, 'Soybean spray', 'spray', 'planned'), assignment_id: otherAssignment }] },
  ]
  const crops = [
    { id: crop, farm_id: farmA, field_id: fieldA, commodity_id: commodityId, crop_year: 2026, planting_sequence: 1, planting_date: '2026-04-20', planted_acres: 80, fields: { name: 'North Forty', latitude: null, longitude: null, is_active: true }, commodities: { name: 'Corn' } },
    { id: otherCrop, farm_id: farmA, field_id: fieldA, commodity_id: 'soybeans', crop_year: 2026, planting_sequence: 1, planting_date: '2026-04-21', planted_acres: 60, fields: { name: 'North Forty', latitude: null, longitude: null, is_active: true }, commodities: { name: 'Soybeans' } },
  ]
  const moduleRows: Record<string, unknown[]> = {
    programs: [], program_assignment_tracker: assignmentRows, program_assignment_costs: [], program_crop_cost_rollups: [], program_inventory_matches: [],
  }
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, moduleRows)
  const rpcCalls: Array<Record<string, unknown>> = []
  await page.route('https://*.supabase.co/**', async (route) => {
    const url = new URL(route.request().url())
    const rest = url.pathname.match(/^\/rest\/v1\/([^/]+)$/)?.[1]
    if (route.request().method() === 'GET' && rest === 'application_records' && exactQuery(url, programsSharedShapes.application_records!(farms[0]))) { await fulfillJson(route, recordRows); return }
    if (route.request().method() === 'GET' && rest === 'crop_assignments' && exactQuery(url, programsSharedShapes.crop_assignments!(farms[0]))) { await fulfillJson(route, crops); return }
    if (route.request().method() === 'POST' && url.pathname === '/rest/v1/rpc/mark_program_pass_applied') {
      rpcCalls.push(route.request().postDataJSON() as Record<string, unknown>)
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'Synthetic handoff refusal for browser regression' }) })
      return
    }
    if (route.request().method() === 'POST' && rest === 'application_records') throw new Error('A linked pass must not directly create an application record.')
    await route.fallback()
  })

  await page.goto(`/programs?application=${application}`)
  await expect(page.getByRole('region', { name: 'Completed spray handoff' })).toContainText('Choose the program pass that matches this spray')
  await expect(page.getByRole('heading', { name: 'Corn · North Forty · 2026' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: /North Forty/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Link completed spray record' })).toHaveCount(1)
  await expect(page.getByRole('heading', { name: /Post-emerge spray/ })).toBeVisible()
  await expect(page.getByText('Soybean spray')).toHaveCount(0)
  await expect(page.getByText('Side-dress')).toHaveCount(0)
  await page.getByRole('button', { name: 'Link completed spray record' }).click()
  await expect(page.getByRole('heading', { name: 'Confirm what was applied' })).toBeVisible()
  await expect(page.getByLabel('Applied date')).toHaveValue('2026-07-14')
  await expect(page.getByLabel('Applied acres')).toHaveValue('72')
  await expect(page.getByLabel('Application record (optional)')).toHaveValue(application)
  await expect(page.getByRole('status').filter({ hasText: 'links it to the spray record you picked' })).toBeVisible()
  await page.getByRole('button', { name: 'Confirm applied' }).click()
  await expect(page.locator('.form-error')).toContainText('Farm Rx could not mark this pass applied right now. Please try again.')
  expect(rpcCalls).toHaveLength(1)
  expect(rpcCalls[0]).toMatchObject({
    p_farm_id: farmA,
    p_assigned_pass_id: matchingPass,
    p_applied_on: '2026-07-14',
    p_applied_acres: 72,
    p_application_record_id: application,
    p_create_application_record: false,
    p_actual_products: [],
  })

  await page.goto(`/programs?application=${staleApplication}`)
  await expect(page.getByRole('region', { name: 'Completed spray handoff' })).toContainText('not available in the current farm')
  await expect(page.getByRole('button', { name: 'Link completed spray record' })).toHaveCount(0)
  expect(rpcCalls).toHaveLength(1)

  await page.goto(`/programs?application=${alreadyLinkedApplication}`)
  await expect(page.getByRole('region', { name: 'Completed spray handoff' })).toContainText('already linked to Earlier spray')
  await expect(page.getByRole('button', { name: 'Link completed spray record' })).toHaveCount(0)
  expect(rpcCalls).toHaveLength(1)
  expect(unexpected).toEqual([])
})

function makeBudgetMutationRows() {
  const moduleRows: Record<string, unknown[]> = {
    crop_budgets: [], budget_cost_lines: [], profitability_matrix_steps: [], budget_field_allocations: [],
  }
  return { moduleRows, budgets: moduleRows.crop_budgets!, costs: moduleRows.budget_cost_lines! }
}

async function installBudgetMutationRoutes(page: Page, stores: ReturnType<typeof makeBudgetMutationRows>, failure?: 'cost' | 'create-response') {
  let failCostSave = failure === 'cost'
  const attemptedCostWrites: Record<string, unknown>[] = []
  const budgetWrites: Record<string, unknown>[] = []
  const budgetPatches: Record<string, unknown>[] = []
  await page.route('https://*.supabase.co/**', async (route) => {
    const url = new URL(route.request().url())
    const rest = url.pathname.match(/^\/rest\/v1\/([^/]+)$/)?.[1]
    const method = route.request().method()
    if (url.pathname === '/rest/v1/rpc/replace_profitability_matrix_steps' && method === 'POST') {
      await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: 'Permission to edit this farm' }) })
      return
    }
    if (url.pathname === '/rest/v1/rpc/create_crop_budget_with_matrix' && method === 'POST') {
      const payload = route.request().postDataJSON() as { p_farm_id: string; p_budget: Record<string, unknown>; p_matrix_steps: unknown[] }
      expect(payload.p_farm_id).toBe(farmA)
      expect(payload.p_matrix_steps.length).toBeGreaterThan(0)
      budgetWrites.push(payload.p_budget)
      const created = { ...payload.p_budget, farm_id: farmA, created_at: now, updated_at: now }
      stores.budgets.push(created)
      if (failure === 'create-response') {
        await route.fulfill({ status: 502, json: { message: 'Lost response after commit' } })
        return
      }
      await fulfillJson(route, created)
      return
    }
    if (rest === 'crop_budgets' && method === 'GET' && url.searchParams.has('id')) {
      const id = url.searchParams.get('id')?.replace(/^eq\./, '')
      await fulfillJson(route, stores.budgets.filter((row) => row.id === id))
      return
    }
    if (rest === 'crop_budgets' && method === 'PATCH') {
      const id = url.searchParams.get('id')?.replace(/^eq\./, '')
      const current = stores.budgets.find((row) => row.id === id)
      if (!current) { await fulfillJson(route, []); return }
      const patch = route.request().postDataJSON() as Record<string, unknown>
      budgetPatches.push(patch)
      Object.assign(current, patch)
      await fulfillJson(route, current)
      return
    }
    if (rest === 'budget_cost_lines' && method === 'GET' && url.searchParams.has('id')) {
      const id = url.searchParams.get('id')?.replace(/^eq\./, '')
      await fulfillJson(route, stores.costs.filter((row) => row.id === id))
      return
    }
    if (rest === 'budget_cost_lines' && method === 'POST') {
      const payload = route.request().postDataJSON() as Record<string, unknown>
      attemptedCostWrites.push(payload)
      if (failCostSave) {
        failCostSave = false
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'Synthetic one-time cost save failure' }) })
        return
      }
      const created = { ...payload, created_at: now, updated_at: now, university_default_amount: payload.university_default_amount ?? null,
        equipment_period_start: null, equipment_period_end: null, equipment_total_source_amount: null, equipment_allocation_acres: null,
        equipment_included_row_count: null, equipment_excluded_null_cost_count: null, equipment_captured_at: null }
      stores.costs.push(created)
      await fulfillJson(route, created)
      return
    }
    await route.fallback()
  })
  return { attemptedCostWrites, budgetWrites, budgetPatches }
}

test('University 2027 presets create labeled corn budgets with their own assumptions', async ({ page, context }) => {
  await seedSession(context)
  const stores = makeBudgetMutationRows()
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, stores.moduleRows)
  const writes = await installBudgetMutationRoutes(page, stores)
  await page.goto('/profitability/budgets')

  await page.getByRole('button', { name: "Start from U of I's 2027 estimate" }).click()
  await expect(page.getByLabel('Budget name')).toHaveValue('2027 Corn — U of I central high-productivity')
  await expect.poll(() => stores.costs.length).toBe(2)
  expect(stores.budgets).toHaveLength(1)
  expect(stores.budgets[0]).toMatchObject({ crop_year: 2027, commodity_id: commodityId, name: '2027 Corn — U of I central high-productivity', expected_yield_per_acre: 245, expected_price_per_bushel: 5, notes: null })
  expect(stores.costs.map((line) => [line.label, line.amount_per_acre])).toEqual([
    ['[U of I 2027] Published non-land costs — replace before itemizing', 885],
    ['[U of I 2027] Cash rent', 321],
  ])
  await expect(page.getByRole('button', { name: 'Add typical lines' })).toHaveCount(0)
  await expect(page.getByLabel(/Published non-land costs.*dollars per acre/)).toHaveValue('885')
  await expect(page.getByLabel(/Published non-land costs.*dollars per acre/)).toBeEditable()
  await expect(page.getByLabel(/Published non-land costs.*name/)).not.toBeEditable()
  await expect(page.getByLabel(/Published non-land costs.*category/)).toBeDisabled()
  await expect(page.getByLabel(/Cash rent dollars per acre/)).toHaveValue('321')
  await expect(page.getByRole('button', { name: 'Add cost', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Add calculated cost' })).toHaveCount(0)
  await expect(page.locator('.total-bar').first()).toContainText('$1,206.00')

  await page.getByRole('button', { name: 'Start from Purdue 2027' }).click()
  await expect.poll(() => stores.budgets.length).toBe(2)
  await expect.poll(() => stores.costs.length, { timeout: 15000 }).toBe(14)
  await expect(page.getByLabel('Budget name')).toHaveValue('2027 Corn — Purdue average-soil')
  const purdue = stores.budgets.find((row) => String(row.name).includes('Purdue'))
  expect(purdue).toMatchObject({ crop_year: 2027, commodity_id: commodityId, name: '2027 Corn — Purdue average-soil', expected_yield_per_acre: 200, expected_price_per_bushel: 5.1, notes: null })
  expect(stores.costs.filter((line) => line.budget_id === purdue?.id).reduce((sum, line) => sum + Number(line.amount_per_acre), 0)).toBe(1178)
  expect(stores.costs.filter((line) => line.budget_id === purdue?.id).every((line) => String(line.label).startsWith('[Purdue 2027] '))).toBe(true)
  expect(writes.budgetWrites.map((row) => row.crop_year)).toEqual([2027, 2027])
  expect(writes.budgetWrites.map((row) => row.notes)).toEqual([expect.stringMatching(/^farmrx:setup:U of I 2027$/), expect.stringMatching(/^farmrx:setup:Purdue 2027$/)])
  expect(writes.budgetPatches.map((row) => row.notes)).toEqual([null, null])
  expect(unexpected).toEqual([])
})

test('Preplant setup finds a saved budget after a lost create response without duplicating it', async ({ page, context }) => {
  await seedSession(context)
  const stores = makeBudgetMutationRows()
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, stores.moduleRows)
  const writes = await installBudgetMutationRoutes(page, stores, 'create-response')
  await page.goto('/profitability/budgets')
  await page.getByRole('button', { name: "Start from U of I's 2027 estimate" }).click()
  await page.getByRole('button', { name: 'Finish saving this preset' }).click()
  await expect(page.getByLabel('Budget name')).toHaveValue('2027 Corn — U of I central high-productivity')
  expect(writes.budgetWrites).toHaveLength(1)
  expect(stores.budgets).toHaveLength(1)
  expect(stores.budgets[0]?.notes).toBeNull()
  expect(stores.costs).toHaveLength(2)
  expect(unexpected).toEqual([])
})

test('A failed university cost write stays marked incomplete and resumes missing lines', async ({ page, context }) => {
  await seedSession(context)
  const stores = makeBudgetMutationRows()
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, stores.moduleRows)
  const writes = await installBudgetMutationRoutes(page, stores, 'cost')
  await page.goto('/profitability/budgets')
  await page.getByRole('button', { name: "Start from U of I's 2027 estimate" }).click()

  await expect(page.getByRole('alert').filter({ hasText: 'Finish setup before using its breakeven' })).toBeVisible()
  await expect(page.locator('#targets')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Finish saving this preset' })).toBeVisible()
  expect(stores.budgets).toHaveLength(1)
  expect(stores.budgets[0]?.name).toBe('2027 Corn — U of I central high-productivity')
  expect(stores.budgets[0]?.notes).toBe('farmrx:setup:U of I 2027')
  expect(stores.costs).toHaveLength(0)
  await page.getByRole('button', { name: 'Finish saving this preset' }).click()
  await expect(page.getByLabel('Budget name')).toHaveValue('2027 Corn — U of I central high-productivity')
  await expect.poll(() => stores.costs.length).toBe(2)
  expect(stores.costs.map((line) => line.label)).toEqual([
    '[U of I 2027] Published non-land costs — replace before itemizing',
    '[U of I 2027] Cash rent',
  ])
  expect(stores.budgets[0]?.name).toBe('2027 Corn — U of I central high-productivity')
  expect(stores.budgets[0]?.notes).toBeNull()
  expect(writes.budgetWrites).toHaveLength(1)
  expect(writes.attemptedCostWrites).toHaveLength(3)
  expect(writes.budgetPatches.map((row) => row.notes)).toEqual([null])
  expect(unexpected).toEqual([])
})

test('Seed bag and planting population calculate an auditable per-acre budget line', async ({ page, context }) => {
  await seedSession(context)
  const stores = makeBudgetMutationRows()
  const budgetId = '00000000-0000-4000-8000-000000007151'
  stores.budgets.push({ farm_id: farmA, id: budgetId, crop_year: 2027, commodity_id: commodityId, operating_entity_id: null, enterprise_label: null,
    name: '2027 Corn budget', expected_yield_per_acre: 200, expected_price_per_bushel: 5, rp_coverage_pct: null, rp_aph_yield: null,
    rp_projected_price: null, rp_premium_per_acre: null, copied_from_budget_id: null, notes: null, created_at: now, updated_at: now })
  const unexpected = await mockSupabase(page, [farms[0]], [], true, 1, ownerProfile, userId, {}, stores.moduleRows)
  const writes = await installBudgetMutationRoutes(page, stores)
  await page.goto(`/profitability/budgets?budget=${budgetId}`)
  await page.getByLabel('Input line name').fill('Hybrid A')
  const add = page.getByRole('button', { name: 'Add calculated cost' })
  const kind = page.getByLabel('Input type', { exact: true })
  await kind.selectOption('chemical')
  await expect(add).toBeDisabled()
  await page.getByLabel('Whole program cost per acre ($)').fill('0')
  await expect(add).toBeEnabled()
  await kind.selectOption('fertilizer')
  await expect(page.getByLabel('Price per ton ($)')).toHaveValue('')
  await page.getByLabel('Price per ton ($)').fill('700')
  await expect(add).toBeDisabled()
  await page.getByLabel('Applied pounds per acre').fill('0')
  await expect(add).toBeEnabled()
  await page.getByLabel('Price per ton ($)').fill('  ')
  await expect(add).toBeDisabled()
  await kind.selectOption('seed')
  await page.getByLabel('Seeds per bag').fill('80000')
  await page.getByLabel('Planting population (seeds/ac)').fill('34000')
  await expect(add).toBeDisabled()
  await page.getByLabel('Price per bag ($)').fill('350')
  await expect(page.getByRole('status').filter({ hasText: 'Calculated: $148.75/ac' })).toContainText('34,000 seeds/ac ÷ 80,000 seeds/bag × $350.00/bag')
  await add.click()
  await expect.poll(() => stores.costs.length).toBe(1)
  expect(stores.costs[0]).toMatchObject({ budget_id: budgetId, category: 'seed', label: 'Hybrid A — 34,000 seeds/ac ÷ 80,000 seeds/bag × $350.00/bag', amount_per_acre: 148.75 })
  expect(writes.attemptedCostWrites).toHaveLength(1)
  await page.reload()
  await page.getByRole('button', { name: 'Plan prices' }).click()
  await expect(page.locator('#targets')).toContainText('$148.75')
  expect(unexpected).toEqual([])
})

test('Marketing this week gives a first plan step when the 2027 crop has no targets and flags its stale bid', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date(now))
  const { cashBids, planWrites, unexpected } = await cornPlanFixture(page, context, {
    commodities: [...rowsFor('commodities', farms[0]), { id: 'soybeans', name: 'Soybeans', crop_family: 'soybeans', traits: {}, is_active: true, created_at: now, updated_at: now }],
    usda_market_reports: [{ report_id: '3192', name: 'Illinois Grain Bids', geography: 'IL', geography_label: 'Illinois', verified_at: now, verification_note: null, created_at: now, updated_at: now }],
  })
  farmRegions[farmA] = 'IL'
  cashBids.push({ id: '00000000-0000-4000-8000-000000007279', farm_id: farmA, elevator: 'Little Egypt', commodity_id: 'soybeans',
    bid_date: '2026-07-15', basis: 0.175, cash_price: 12.76, delivery_start: null, delivery_end: null, notes: '[USDA MARS 3192 · Illinois]',
    feed_source: 'usda_mars', feed_report_id: '3192', feed_geography: 'IL', created_at: now, updated_at: now })
  cashBids.push({ id: '00000000-0000-4000-8000-000000007280', farm_id: farmA, elevator: 'Old quote', commodity_id: commodityId,
    bid_date: '2026-07-09', basis: -0.3, cash_price: 5.25, delivery_start: '2027-10-01', delivery_end: '2027-10-31', notes: null, created_at: now, updated_at: now })
  await page.goto('/today')
  const actions = page.getByRole('region', { name: 'Marketing this week' })
  await expect(actions).toBeVisible()
  await expect(actions).toContainText('Set your first monthly target')
  await expect(actions).not.toContainText('Old quote')
  await actions.locator('summary').click()
  await expect(actions.getByText('Check a fresh cash bid')).toBeVisible()
  await actions.getByRole('link', { name: 'Record bid' }).click()
  await expect(page.locator('#grain-bid-elevator')).toBeFocused()
  const form = page.getByRole('form', { name: 'Record a cash bid' })
  await expect(page.locator('.basis-card')).toContainText('Corn 2027')
  const beans = page.locator('.basis-usda').filter({ hasText: 'USDA bids for Soybeans' })
  await expect(beans).toBeVisible()
  await beans.locator('summary').click()
  await expect(beans.getByRole('listitem')).toContainText('Cash $12.76')
  await form.getByLabel('Elevator').fill('old   QUOTE')
  await expect(page.locator('.basis-chart rect')).toHaveCount(1)
  await expect(form.getByLabel('Cash price')).toHaveValue('')
  await page.route('https://*.supabase.co/rest/v1/cash_bids*', async route => {
    const id = new URL(route.request().url()).searchParams.get('id')
    if (route.request().method() === 'GET' && id) return fulfillJson(route, cashBids.filter(row => 'eq.' + row.id === id))
    if (route.request().method() !== 'POST') return route.fallback()
    const row = { ...route.request().postDataJSON(), created_at: now, updated_at: now }
    cashBids.push(row)
    await fulfillJson(route, (route.request().headers()['accept'] ?? '').includes('vnd.pgrst.object') ? row : [row])
  })
  await form.getByLabel('Elevator').fill('Pioneer')
  await form.getByLabel('Cash price').fill('5.18')
  await expect(form.getByLabel('Basis ($/bu)')).toBeEditable()
  await form.getByRole('button', { name: 'Save and add another' }).click()
  await expect(page.locator('.basis-card')).toContainText('choose a delivery month')
  await form.getByLabel('Delivery month').fill('2027-10')
  await form.getByRole('button', { name: 'Save and add another' }).click()
  await expect(form.getByLabel('Elevator')).toHaveValue('')
  await expect(form.getByLabel('Cash price')).toHaveValue('')
  await expect(form.getByLabel('Basis ($/bu)')).toHaveValue('')
  await expect(form.getByLabel('Delivery month')).toHaveValue('2027-10')
  await expect(form.getByLabel('Bid date')).toHaveValue(now.slice(0, 10))
  await expect(form.getByLabel('Basis ($/bu)')).not.toHaveAttribute('required')
  await form.getByLabel('Elevator').fill('Pioneer')
  await expect(page.locator('.basis-card')).toContainText('No basis recorded for this elevator yet')
  await expect(page.locator('.basis-card')).toContainText('basis unknown')
  await form.getByLabel('Cash price').fill('5.1800123')
  await form.getByLabel('Basis ($/bu)').fill('-0.20')
  await form.getByRole('button', { name: 'Save bid' }).click()
  await expect(page.locator('.basis-card')).toContainText('up to six decimals')
  await form.getByLabel('Cash price').fill('5.180012')
  await form.getByRole('button', { name: 'Save bid' }).click()
  await expect(page.locator('.marketing-plan-builder .position-bid input')).toHaveValue('5.180012')
  expect(cashBids).toHaveLength(4)
  expect(cashBids[2]).toMatchObject({ farm_id: farmA, elevator: 'Pioneer', commodity_id: commodityId, cash_price: 5.18, basis: null,
    delivery_start: '2027-10-01', delivery_end: '2027-10-31' })
  expect(cashBids[3]).toMatchObject({ farm_id: farmA, elevator: 'Pioneer', commodity_id: commodityId,
    cash_price: 5.180012, basis: -0.2, delivery_start: '2027-10-01', delivery_end: '2027-10-31' })
  await expect(page.locator('.marketing-plan-builder .position-bid input')).toHaveValue('5.180012')
  const preview = page.locator('.marketing-plan-builder .sale-preview')
  await preview.locator('summary').click()
  await expect(preview.getByLabel('Sale bid')).toHaveValue('5.180012')
  expect(planWrites()).toBe(0)
  expect(unexpected).toEqual([])
})

test('Marketing this week shows an upcoming 2027 target against a fresh local bid and carries the same crop into its plan', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date(now))
  const { cashBids, targets, settings, budget, estimate, estimates, planWrites, unexpected } = await cornPlanFixture(page, context)
  cashBids.push({ id: '00000000-0000-4000-8000-000000007281', farm_id: farmA, elevator: 'Home elevator', commodity_id: commodityId,
    bid_date: '2026-07-15', basis: -0.2, cash_price: 5.25, delivery_start: '2027-10-01', delivery_end: '2027-10-31', notes: null, created_at: now, updated_at: now })
  targets.push({ id: '00000000-0000-4000-8000-000000007282', farm_id: farmA, crop_year: 2027, commodity_id: commodityId,
    operating_entity_id: null, enterprise_label: null, target_month: '2027-03-01', target_pct_of_production: 10, target_price: 4.90,
    breakeven_relative_pct: null, deadline: '2027-03-01', notes: null, created_at: now, updated_at: now })
  await page.goto('/today')
  const actions = page.getByRole('region', { name: 'Marketing this week' })
  await expect(actions).toBeVisible()
  await expect(actions).toContainText('Review the March target')
  await expect(actions).toContainText('18,000 bu')
  await expect(actions).toContainText('$4.90')
  await expect(actions).toContainText(/meets/i)
  await expect(actions).toContainText('$5.25')
  await expect(actions).toContainText('Home elevator')
  // Grain's existing on-open alert check runs only after leaving Today.
  expect(unexpected).toEqual([])
  const alerts: unknown[] = []
  await page.route('https://*.supabase.co/functions/v1/deliver-grain-alert', async route => {
    alerts.push(route.request().postDataJSON())
    await fulfillJson(route, {})
  })
  await actions.getByRole('link', { name: /review marketing plan/i }).click()
  const plan = page.locator('.marketing-plan-builder')
  await expect(plan).toContainText(budget.name)
  const planActions = plan.getByRole('region', { name: 'Marketing this week' })
  await expect(planActions).toContainText('18,000 bu')
  await expect(planActions).toContainText('$4.90')
  await expect(planActions).toContainText(/meets.*\$0.18\/bu below the \$5.43\/bu goal/)
  await expect.poll(() => alerts).toEqual([expect.objectContaining({
    kind: 'price_target', farmId: farmA, targetId: targets[0]!.id, observationId: cashBids[0]!.id,
  })])
  estimates.push({ ...estimate, id: '00000000-0000-4000-8000-000000007284', crop_year: 2026 })
  settings.push({ id: '00000000-0000-4000-8000-000000007283', farm_id: farmA, crop_year: 2027, commodity_id: commodityId,
    operating_entity_id: null, enterprise_label: null, harvest_month: 10, pre_harvest_limit_pct: 40, storage_capacity_bushels: null,
    cash_needed_by: null, cash_need_amount: null, timing_by_month: { '2027-03-01': { delivery_month: '2027-11-01', payment_date: null } },
    created_at: now, updated_at: now })
  await page.reload()
  await expect(planActions).toContainText('November 2027 delivery')
  await expect(planActions).not.toContainText('meets')
  await planActions.getByRole('link', { name: 'Record bid' }).click()
  const delivery = page.locator('.basis-entry').getByLabel('Delivery month')
  await expect(delivery).toHaveValue('2027-11')
  await delivery.fill('2027-12')
  await page.locator('.grain-year select').selectOption('2026')
  await expect(delivery).toHaveValue('')
  await page.locator('.grain-year select').selectOption('2027')
  await expect(delivery).toHaveValue('2027-11')
  expect(planWrites()).toBe(0)
  expect(unexpected).toEqual([])
})

test('Proposed corn sale changes only the preview, leaving actual sales, receipts and the printed season intact', async ({page, context}) => {
  await page.clock.setFixedTime(new Date(now))
  const { farm, estimate, contracts, settings, targets, planWrites, unexpected } = await cornPlanFixture(page, context)
  Object.assign(estimate, { aph_yield: 200, expected_bushels: 200000 })
  const scope = { farm_id: farmA, commodity_id: commodityId, crop_year: 2027, operating_entity_id: null, enterprise_label: null, created_at: now, updated_at: now }
  const contract = { ...todayRows(farm).grain_contracts![0] as object, ...scope, sale_date: '2027-02-05',
    bushels: 40000, delivery_start: '2027-10-01', delivery_end: '2027-11-30' }
  contracts.push(contract)
  const timing = { delivery_month: '2027-10-01', payment_date: '2027-11-01' }
  settings.push({ ...scope, id: '00000000-0000-4000-8000-000000007290', harvest_month: 10, pre_harvest_limit_pct: 40,
    cash_needed_by: '2027-11-01', cash_need_amount: 185000, storage_capacity_bushels: 100000,
    timing_by_month: { '2027-03-01': timing, '2027-05-01': timing } })
  for (const [i, month] of ['03','05','07','09','11'].entries()) {
    targets.push({ ...scope, id: '00000000-0000-4000-8000-00000000729' + (i + 1), target_month: '2027-' + month + '-01',
      target_price: 4.9, target_pct_of_production: month === '11' ? 20 : 10, breakeven_relative_pct: null, deadline: null, notes: null })
  }
  const before = structuredClone({ contracts, targets, settings })
  await page.goto('/grain/plan')
  const plan = page.locator('.marketing-plan-builder')
  const sale = plan.locator('.sale-preview')
  await sale.getByText('What if I sell?').click()
  await expect(sale).toContainText('40,000 bu left under your preharvest limit')
  await sale.getByLabel('Bushels to sell').fill('20000')
  await sale.getByLabel('Sale bid').fill('5.10')
  const result = sale.getByRole('status')
  await expect(sale.getByLabel('Later bid')).toHaveValue('4.75')
  await expect(result).toContainText('$102,000.00 gross')
  await expect(result).toContainText('60,000 bu committed')
  await expect(result).toContainText('$5,000.00 total')
  await expect(result).toContainText('$7,000.00 more')
  await expect(result).toContainText('140,000 bu')
  await expect(result).toContainText('$4.72/bu')
  await expect(result).toContainText('$5.08/bu')
  await sale.getByLabel('Later bid').fill('4.60')
  await expect(result).toContainText('-$16,000.00 total')
  await sale.getByLabel('Sale bid').fill('5.100125')
  await expect(result).toContainText('-$15,997.50 total')
  await sale.getByLabel('Sale bid').fill('0')
  await expect(sale.getByRole('button', {name: 'Review sale'})).toBeEnabled()
  await sale.getByLabel('Sale bid').fill('5.1001251')
  await expect(sale.getByRole('button', {name: 'Review sale'})).toHaveCount(0)
  await expect(result).toContainText('six decimals')
  await sale.getByLabel('Sale bid').fill('5.10')
  await sale.getByLabel('Bushels to sell').fill('160001')
  await expect(result).toContainText('Only 160,000 bu')
  await sale.getByLabel('Bushels to sell').fill('160000')
  await expect(result).toContainText('All grain would be priced')
  await expect(result).toContainText('$54,000.00 total')
  await expect(result).toContainText('80,000 bu preharvest limit')
  const season = plan.locator('.season-marketing-summary')
  await season.locator('summary').click()
  await expect(season).toContainText('120,000 bu')
  await expect(season.getByRole('row').filter({ hasText: 'Feb 2027' })).toContainText('40,000 bu')
  await expect(season).toContainText('$190,000.00')
  await expect(season).toContainText('$185,000.00')
  expect(await season.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await expect(season).toContainText('-$2,000.00')
  await expect(season).not.toContainText('$54,000.00')
  await expect(season).toContainText('Nov 1, 2027')
  await expect(season).toContainText('$0.00')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await page.emulateMedia({media:'print'})
  await expect(season.locator('table')).toBeVisible()
  await expect(sale).toBeHidden()
  await page.emulateMedia({media:'screen'})
  await page.getByRole('button', { name: 'Lender position report' }).click()
  const lender = page.locator('.grain-lender-report')
  await expect(season.locator('table')).toBeHidden()
  await page.emulateMedia({media:'print'})
  await expect(lender.locator('tbody tr').last()).toBeVisible()
  await expect(season).toBeHidden()
  await page.emulateMedia({media:'screen'})
  await season.locator('summary').press('Enter')
  await expect(lender).toBeHidden()
  await page.emulateMedia({media:'print'})
  await expect(season.locator('table')).toBeVisible()
  await page.emulateMedia({media:'screen'})
  expect({ contracts, targets, settings }).toEqual(before)
  Object.assign(settings[0], { cash_needed_by: null, cash_need_amount: null,
    timing_by_month: { '2027-03-01': timing, '2027-05-01': { ...timing, payment_date: '2027-12-15' } } })
  await page.reload()
  await season.locator('summary').click()
  await expect(season).toContainText('Nov 1, 2027 · $95,000.00 after hauling')
  await expect(season).toContainText('Dec 15, 2027 · $95,000.00 after hauling')
  await expect(season).not.toContainText('Cash needed')
  expect(planWrites()).toBe(0)
  expect(unexpected).toEqual([])
})

test('Best net bid compares only fresh quotes for the next planned delivery and keeps the chosen sale unsaved', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date(now))
  const elevatorCosts: Record<string, unknown>[] = [
    { farm_id: farmA, elevator_key: 'river', cost_per_bushel: 0.34, updated_at: now },
  ]
  const { farm, estimate, contracts, settings, targets, cashBids, planWrites, unexpected } =
    await cornPlanFixture(page, context, { grain_elevator_costs: elevatorCosts })
  Object.assign(estimate, { aph_yield: 200, expected_bushels: 200000 })
  const scope = { farm_id: farmA, commodity_id: commodityId, crop_year: 2027, operating_entity_id: null, enterprise_label: null, created_at: now, updated_at: now }
  contracts.push({ ...todayRows(farm).grain_contracts![0] as object, ...scope, sale_date: '2026-07-05', bushels: 40000,
    cash_price: 4.20, delivery_start: '2027-10-01', delivery_end: '2027-10-31' })
  settings.push({ ...scope, id: '00000000-0000-4000-8000-000000007400', harvest_month: 10, pre_harvest_limit_pct: 40,
    cash_needed_by: null, cash_need_amount: null, storage_capacity_bushels: null,
    timing_by_month: { '2027-03-01': { delivery_month: '2027-10-01', payment_date: null } } })
  targets.push({ ...scope, id: '00000000-0000-4000-8000-000000007401', target_month: '2027-03-01',
    target_price: 4.90, target_pct_of_production: 30, breakeven_relative_pct: null, deadline: null, notes: null })
  const quote = { farm_id: farmA, commodity_id: commodityId, basis: -0.2, notes: null, updated_at: now, created_at: now }
  cashBids.push(
    { ...quote, id: '00000000-0000-4000-8000-000000007402', elevator: 'Home elevator', bid_date: '2026-07-14',
      cash_price: 5.10, delivery_start: '2027-10-01', delivery_end: '2027-10-31' },
    { ...quote, id: '00000000-0000-4000-8000-000000007403', elevator: 'River', bid_date: '2026-07-15',
      cash_price: 5.25, delivery_start: '2027-10-01', delivery_end: '2027-10-31' },
    { ...quote, id: '00000000-0000-4000-8000-000000007404', elevator: 'Wrong month', bid_date: '2026-07-15',
      cash_price: 5.80, delivery_start: '2027-11-01', delivery_end: '2027-11-30' },
    { ...quote, id: '00000000-0000-4000-8000-000000007405', elevator: 'Old bid', bid_date: '2026-07-01',
      cash_price: 6, delivery_start: '2027-10-01', delivery_end: '2027-10-31' })
  await page.route('https://*.supabase.co/functions/v1/deliver-grain-alert', route => fulfillJson(route, {}))
  await page.goto('/today')
  const best = page.locator('.best-net-bid')
  await expect(best).toContainText('Best net bid')
  await expect(best).toContainText('Home elevator')
  await expect(best).toContainText('River')
  await expect(best).toContainText('$800 more')
  await expect(best).toContainText('20,000 bu')
  const nextSale = page.getByRole('region', { name: 'Next planned sale' })
  await expect(nextSale).toContainText('Home elevator')
  await expect(nextSale).toContainText('$4.95/bu')
  await expect(nextSale).toContainText('$99,000.00')
  await expect(nextSale).toContainText('$7,000.00')
  await expect(nextSale).toContainText('$5,000.00 projected crop profit')
  await expect(nextSale).toContainText('40,000 bu left under your preharvest limit')
  await expect(nextSale).toContainText('$4.72/bu')
  await expect(nextSale).toContainText('$5.08/bu')
  await expect(nextSale.getByRole('button', { name: 'Review 20,000 bu sale' })).toBeVisible()
  const originalContracts = structuredClone(contracts)
  await nextSale.getByRole('button', { name: 'Review 20,000 bu sale' }).click()
  const directReview = page.locator('form.contract-entry')
  await expect(directReview).toContainText('New sale for')
  await expect(directReview.getByLabel('Buyer')).toHaveValue('Home elevator')
  await expect(directReview.getByLabel('Bushels', { exact: true })).toHaveValue('20000')
  await expect(directReview.getByLabel('Cash $/bu')).toHaveValue('5.1')
  await expect(directReview.getByLabel('Hauling and fees ($/bu)')).toHaveValue('0.15')
  await expect(directReview.getByLabel('Start', { exact: true })).toHaveValue('2027-10-01')
  await expect(directReview.getByLabel('End', { exact: true })).toHaveValue('2027-10-31')
  expect(contracts).toEqual(originalContracts)
  await page.goto('/today')
  await expect(page.getByRole('region', { name: 'Next planned sale' })).toBeVisible()
  const week = page.getByRole('region', { name: 'Marketing this week' })
  await expect(week).toContainText('Home elevator at $5.10/bu')
  await expect(page.locator('.today-marketing-summary')).toContainText('$54,000.00')
  await week.getByRole('link', { name: 'Review marketing plan' }).click()
  const position = page.locator('.marketing-position-summary')
  await expect(position.locator('.best-net-bid')).toContainText('$800 more')
  const compare = position.locator('.marketing-bid-compare')
  await compare.locator('summary').click()
  const row = (name: string) => compare.locator('.marketing-bid-row').filter({ hasText: name })
  await expect(row('Home elevator')).toContainText('$4.95')
  await expect(row('River')).toContainText('$4.91')
  await expect(row('Wrong month')).not.toContainText('Best net')
  await expect(row('Old bid').getByRole('button')).toBeDisabled()
  const homeCost = row('Home elevator').getByLabel('Home elevator hauling and fees per bushel')
  await homeCost.fill('0.40')
  await expect(position.locator('.best-net-bid')).toContainText('River')
  await expect(position.locator('.best-net-bid')).toContainText('$4,200 more')
  await row('Home elevator').getByRole('button', { name: 'Undo edit' }).click()
  await expect(position.locator('.best-net-bid')).toContainText('$800 more')
  expect(elevatorCostCalls).toEqual([])
  expect(staleElevatorCostCalls).toEqual([])
  const saved = { contracts: structuredClone(contracts), targets: structuredClone(targets), settings: structuredClone(settings) }
  const preview = position.locator('.sale-preview')
  await preview.locator('summary').click()
  await expect(preview.getByLabel('Sale bid')).toHaveValue('5.1')
  await preview.getByRole('button', { name: 'Use 20,000 bu' }).click()
  await expect(preview.getByLabel('Bushels to sell')).toHaveValue('20000')
  await expect(preview).toContainText('$5,000.00 total')
  await homeCost.fill('0.40')
  await expect(best).toContainText('River pays $4,200 more')
  await expect(preview.getByLabel('Sale bid')).toHaveValue('5.1')
  await row('Home elevator').getByRole('button', { name: 'Undo edit' }).click()
  await row('River').getByRole('button', { name: /Use October 2027 bid/ }).click()
  await expect(preview.getByLabel('Sale bid')).toHaveValue('5.25')
  await expect(preview).toContainText('$4,200.00 total')
  await preview.getByRole('button', { name: 'Review sale' }).click()
  const form = page.locator('form.contract-entry')
  await expect(form.getByLabel('Buyer')).toHaveValue('River')
  await expect(form.getByLabel('Cash $/bu')).toHaveValue('5.25')
  expect(contracts).toHaveLength(1)
  expect(planWrites()).toBe(0)
  expect({ contracts, targets, settings }).toEqual(saved)
  expect(elevatorCostCalls).toEqual([])
  await page.goto('/today')
  cashBids.find(bid => bid.elevator === 'River')!.cash_price = 5.29
  await page.reload()
  await expect(page.locator('.best-net-bid')).toContainText('tie')
  await expect(page.getByRole('region', { name: 'Next planned sale' })).toHaveCount(0)
  cashBids.find(bid => bid.elevator === 'River')!.cash_price = 5.25
  settings[0]!.timing_by_month = {}
  await page.reload()
  await expect(page.getByRole('region', { name: 'Next planned sale' })).toHaveCount(0)
  settings[0]!.timing_by_month = { '2027-03-01': { delivery_month: '2027-10-01', payment_date: null } }
  cashBids.find(bid => bid.elevator === 'Home elevator')!.bid_date = '2026-07-01'
  cashBids.find(bid => bid.elevator === 'River')!.delivery_start = '2027-11-01'
  cashBids.find(bid => bid.elevator === 'River')!.delivery_end = '2027-11-30'
  await page.reload()
  await expect(page.getByRole('region', { name: 'Next planned sale' })).toHaveCount(0)
  expect(unexpected).toEqual([])
})


test('Today sets a missing delivery month on its next target and preserves other plan checks across a stale save', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date(now))
  const costs: Record<string, unknown>[] = [{ farm_id: farmA, elevator_key: 'river elevator', cost_per_bushel: 0.34, updated_at: now }]
  const { estimate, cashBids, settings, targets, planWrites, unexpected } = await cornPlanFixture(page, context, { grain_elevator_costs: costs })
  Object.assign(estimate, { aph_yield: 200, expected_bushels: 200000 })
  const scope = { farm_id: farmA, commodity_id: commodityId, crop_year: 2027, operating_entity_id: null, enterprise_label: null, created_at: now, updated_at: now }
  settings.push({ ...scope, id: '00000000-0000-4000-8000-000000007460', harvest_month: 10, pre_harvest_limit_pct: 40,
    cash_needed_by: '2027-11-01', cash_need_amount: 185000, storage_capacity_bushels: 100000,
    timing_by_month: { '2027-05-01': { delivery_month: '2027-11-01', payment_date: '2027-12-15' } } })
  targets.push(
    { ...scope, id: '00000000-0000-4000-8000-000000007461', target_month: '2027-03-01',
      target_price: 4.90, target_pct_of_production: 10, breakeven_relative_pct: null, deadline: null, notes: null },
    { ...scope, id: '00000000-0000-4000-8000-000000007462', target_month: '2027-05-01',
      target_price: 4.95, target_pct_of_production: 10, breakeven_relative_pct: null, deadline: null, notes: null })
  const originalTargets = structuredClone(targets)
  const quote = { farm_id: farmA, commodity_id: commodityId, basis: -0.2, notes: null, updated_at: now, created_at: now }
  cashBids.push(
    { ...quote, id: '00000000-0000-4000-8000-000000007463', elevator: 'Home elevator', bid_date: '2026-07-14',
      cash_price: 5.10, delivery_start: '2027-10-01', delivery_end: '2027-10-31' },
    { ...quote, id: '00000000-0000-4000-8000-000000007464', elevator: 'River Elevator', bid_date: '2026-07-15',
      cash_price: 5.25, delivery_start: '2027-10-01', delivery_end: '2027-10-31' })
  let attempts = 0
  await page.route('**/rest/v1/rpc/save_marketing_plan_and_targets', async route => {
    if (++attempts === 1) {
      settings[0] = { ...settings[0]!, cash_need_amount: 175000, updated_at: '2026-07-15T13:00:00.000Z' }
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'P0001', message: 'MARKETING_PLAN_SETTINGS_CHANGED' }) })
    }
    return route.fallback()
  })
  await page.route('https://*.supabase.co/functions/v1/deliver-grain-alert', route => fulfillJson(route, {}))
  await page.goto('/today')
  const card = page.locator('.today-marketing-summary')
  const month = card.getByLabel('Delivery month')
  const save = card.getByRole('button', { name: 'Save month' })
  await expect(month).toHaveValue('')
  await expect(save).toBeDisabled()
  await expect(month.getByRole('option', { name: 'September 2027' })).toHaveCount(0)
  await expect(card).not.toContainText('Best net bid')
  await month.selectOption({ label: 'October 2027' })
  expect(attempts).toBe(0)
  await save.click()
  await expect(card).toContainText('These plan checks changed. Reload to review them before saving again.')
  await expect.poll(() => attempts).toBe(1)
  expect(planWrites()).toBe(0)
  expect(targets).toEqual(originalTargets)
  await card.getByRole('button', { name: /reload plan/i }).click()
  await expect(card.getByLabel('Delivery month')).toHaveValue('')
  expect(settings[0]!.timing_by_month).toEqual({ '2027-05-01': { delivery_month: '2027-11-01', payment_date: '2027-12-15' } })
  await month.selectOption({ label: 'October 2027' })
  await save.click()
  await expect(card.locator('.best-net-bid')).toContainText('Home elevator pays $800 more than River Elevator on 20,000 bu.')
  await expect(card).toContainText('Saved October 2027 delivery for the March 2027 target.')
  await expect(month).toHaveCount(0)
  await expect.poll(() => attempts).toBe(2)
  expect(planWrites()).toBe(1)
  expect(targets).toEqual(originalTargets)
  expect(settings[0]).toMatchObject({ harvest_month: 10, pre_harvest_limit_pct: 40, cash_needed_by: '2027-11-01',
    cash_need_amount: 175000, storage_capacity_bushels: 100000,
    timing_by_month: {
      '2027-03-01': { delivery_month: '2027-10-01', payment_date: null },
      '2027-05-01': { delivery_month: '2027-11-01', payment_date: '2027-12-15' },
    } })
  await page.reload()
  await expect(card.locator('.best-net-bid')).toContainText('$800 more')
  expect(settings[0]!.timing_by_month).toMatchObject({ '2027-05-01': { delivery_month: '2027-11-01', payment_date: '2027-12-15' } })
  expect(targets).toEqual(originalTargets)
  expect(unexpected).toEqual([])
})

test('Today can set delivery before bids or plan settings exist and keeps the choice offline', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date(now))
  const { targets, settings, planWrites, unexpected } = await cornPlanFixture(page, context)
  targets.push({ id: '00000000-0000-4000-8000-000000007466', farm_id: farmA, commodity_id: commodityId, crop_year: 2027,
    operating_entity_id: null, enterprise_label: null, target_month: '2027-11-01', target_price: 4.9, target_pct_of_production: 10,
    breakeven_relative_pct: null, deadline: null, notes: null, updated_at: now, created_at: now })
  await page.route('https://*.supabase.co/functions/v1/deliver-grain-alert', route => fulfillJson(route, {}))
  await page.goto('/today')
  const card = page.locator('.today-marketing-summary')
  const month = card.getByLabel('Delivery month')
  const save = card.getByRole('button', { name: 'Save month' })
  await expect(month).toBeVisible()
  await expect(month.getByRole('option', { name: 'October 2027' })).toHaveCount(0)
  await month.selectOption({ label: 'January 2028' })
  await context.setOffline(true)
  await save.click()
  await expect(card.getByRole('alert')).toContainText('Connect to the internet')
  await expect(month).toHaveValue('2028-01-01')
  expect(planWrites()).toBe(0)
  const reopened = page.waitForResponse(response => response.url().includes('/rest/v1/marketing_plan_settings?'))
  await context.setOffline(false)
  await reopened
  await expect(month).toHaveValue('2028-01-01')
  expect(planWrites()).toBe(0)
  await save.evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await expect(card).toContainText('Saved January 2028 delivery for the November 2027 target.')
  await expect(card.locator('.best-net-bid')).toHaveCount(0)
  expect(planWrites()).toBe(1)
  expect(settings[0]?.timing_by_month).toEqual({ '2027-11-01': { delivery_month: '2028-01-01', payment_date: null } })
  expect(targets).toHaveLength(1)
  expect(unexpected).toEqual([])
})

test('Missing elevator-cost table keeps a one-time bid comparison and budget fallback available', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date(now))
  const { cashBids, targets, settings, planWrites, contracts, unexpected } = await cornPlanFixture(page, context)
  await page.route('https://*.supabase.co/functions/v1/deliver-grain-alert', route => fulfillJson(route, {}))
  await page.route('**/rest/v1/grain_elevator_costs*', route => route.fulfill({
    status: 404,
    contentType: 'application/json',
    body: JSON.stringify({ code: 'PGRST205', message: 'Could not find the grain_elevator_costs table in the schema cache.' }),
  }))
  cashBids.push(
    { id: '00000000-0000-4000-8000-000000007315', farm_id: farmA, commodity_id: commodityId, elevator: 'Town', bid_date: '2026-07-14', basis: -0.2, cash_price: 5.10, delivery_start: '2027-10-01', delivery_end: '2027-10-31', notes: null, created_at: now, updated_at: now },
    { id: '00000000-0000-4000-8000-000000007316', farm_id: farmA, commodity_id: commodityId, elevator: 'River', bid_date: '2026-07-15', basis: -0.2, cash_price: 5.25, delivery_start: '2027-11-01', delivery_end: '2027-11-30', notes: null, created_at: now, updated_at: now },
  )
  settings.push({ id: '00000000-0000-4000-8000-000000007317', farm_id: farmA, crop_year: 2027, commodity_id: commodityId,
    operating_entity_id: null, enterprise_label: null, harvest_month: 10, pre_harvest_limit_pct: 40, storage_capacity_bushels: null,
    cash_needed_by: null, cash_need_amount: null, timing_by_month: { '2027-03-01': { delivery_month: '2027-10-01', payment_date: null } },
    created_at: now, updated_at: now })
  targets.push({ id: '00000000-0000-4000-8000-000000007318', farm_id: farmA, crop_year: 2027, commodity_id: commodityId,
    operating_entity_id: null, enterprise_label: null, target_month: '2027-03-01', target_pct_of_production: 10, target_price: 4.90,
    breakeven_relative_pct: null, deadline: null, notes: null, created_at: now, updated_at: now })
  await page.goto('/grain/plan')
  const compare = page.locator('.marketing-position-summary .marketing-bid-compare')
  await compare.locator('summary').click()
  const river = compare.locator('.marketing-bid-row').filter({ hasText: 'River' })
  const cost = river.getByLabel('River hauling and fees per bushel')
  await expect(cost).toHaveValue('0.15')
  await expect(river.getByRole('button', { name: 'Remember cost' })).not.toBeVisible()
  await expect(river).not.toContainText('Saved for this farm')
  await cost.fill('0.34')
  await expect(river).toContainText('$4.91')
  expect(elevatorCostCalls).toEqual([])
  expect(staleElevatorCostCalls).toEqual([])
  expect([planWrites(), contracts.length, targets.length]).toEqual([0, 0, 1])
  expect(unexpected).toEqual([])
})

test('Review sale carries the chosen October bid to one editable contract and checks the same preharvest limit', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date(now))
  const elevatorCosts: Record<string, unknown>[] = [
    { farm_id: farmA, elevator_key: 'town', cost_per_bushel: 0.12, updated_at: now },
    { farm_id: farmA, elevator_key: 'river', cost_per_bushel: 0.34, updated_at: now },
    { farm_id: farmB, elevator_key: 'town', cost_per_bushel: 0.43, updated_at: now },
  ]
  const steps: Record<string, unknown>[] = []
  const { farm, budget, estimate, contracts, settings, targets, cashBids, planWrites, unexpected } = await cornPlanFixture(page, context, { grain_elevator_costs: elevatorCosts, profitability_matrix_steps: steps })
  steps.push(...[4.30, 4.60, 4.90, 180, 200, 220].map((value, i) => ({
    id: '00000000-0000-4000-8000-00000000732' + i, farm_id: farmA, budget_id: budget.id,
    axis: i < 3 ? 'price' : 'yield', step_order: i % 3, value, created_at: now, updated_at: now, notes: null,
  })))
  Object.assign(estimate, { aph_yield: 200, expected_bushels: 200000 })
  const scope = { farm_id: farmA, commodity_id: commodityId, crop_year: 2027, operating_entity_id: null, enterprise_label: null, created_at: now, updated_at: now }
  contracts.push({ ...todayRows(farm).grain_contracts![0] as object, ...scope, sale_date: '2026-07-05', bushels: 40000,
    delivery_start: '2027-10-01', delivery_end: '2027-10-31', marketing_type: 'deferred_payment', deferred_payment_date: '2027-12-15' })
  settings.push({ ...scope, id: '00000000-0000-4000-8000-000000007310', harvest_month: 10, pre_harvest_limit_pct: 40,
    cash_needed_by: '2027-11-01', cash_need_amount: 185000, storage_capacity_bushels: 100000,
    timing_by_month: { '2027-07-01': { delivery_month: '2027-10-01', payment_date: '2027-11-01' } } })
  targets.push({ ...scope, id: '00000000-0000-4000-8000-000000007311', target_month: '2027-07-01',
    target_price: 4.9, target_pct_of_production: 30, breakeven_relative_pct: null, deadline: null, notes: null })
  const quote = { farm_id: farmA, commodity_id: commodityId, basis: -0.2, notes: null, updated_at: now, created_at: now }
  cashBids.push(
    { ...quote, id: '00000000-0000-4000-8000-000000007312', elevator: 'Town', bid_date: '2026-07-14', cash_price: 5.10, delivery_start: '2027-10-01', delivery_end: '2027-10-31' },
    { ...quote, id: '00000000-0000-4000-8000-000000007313', elevator: 'River', bid_date: '2026-07-15', cash_price: 5.25, delivery_start: '2027-11-01', delivery_end: '2027-11-30' },
    { ...quote, id: '00000000-0000-4000-8000-000000007314', elevator: 'Old bid', bid_date: '2026-07-01', cash_price: 6, delivery_start: '2027-10-01', delivery_end: '2027-10-31' })
  const submittedIds: string[] = []
  await page.route('**/rest/v1/grain_contracts*', async route => {
    const query = new URL(route.request().url()).searchParams
    const id = query.get('id')
    if (route.request().method() === 'GET' && id && query.get('farm_id') === 'eq.' + farmA) {
      return fulfillJson(route, contracts.filter(row => id === 'eq.' + row.id))
    }
    if (route.request().method() !== 'POST') return route.fallback()
    const row = { ...route.request().postDataJSON(), created_at: now, updated_at: now }
    submittedIds.push(row.id)
    if (submittedIds.length === 1) return route.fulfill({ status: 400, json: { code: '23514', message: 'Test rejection' } })
    contracts.push(row)
    await fulfillJson(route, row)
  })
  await page.route('https://*.supabase.co/functions/v1/deliver-grain-alert', route => fulfillJson(route, {}))
  await page.goto('/today')
  const week = page.getByRole('region', { name: 'Marketing this week' })
  await expect(week).toContainText('Town')
  await expect(week).not.toContainText('River')
  await week.getByRole('link', { name: 'Review marketing plan' }).click()
  await expect(week).toContainText('$5.10')
  const position = page.locator('.marketing-position-summary')
  await expect(position).toContainText('20% committed')
  const compare = position.locator('.marketing-bid-compare')
  await compare.locator('summary').click()
  const row = (name: string) => compare.locator('.marketing-bid-row').filter({ hasText: name })
  await expect(row('Old bid').getByRole('button')).toBeDisabled()
  await expect(row('River').getByLabel('River hauling and fees per bushel')).toHaveValue('0.34')
  await expect(row('Town').getByLabel('Town hauling and fees per bushel')).toHaveValue('0.12')
  await expect(row('River')).toContainText('$4.91')
  await expect(row('Town')).toContainText('$4.98')
  expect(elevatorCostCalls).toEqual([])
  await row('Town').getByLabel('Town hauling and fees per bushel').fill('0.16')
  await row('Town').getByRole('button', { name: 'Remember cost' }).click()
  await expect(row('Town')).toContainText('Saved for this farm')
  await expect(row('Town')).toContainText('$4.94')
  await expect(row('River')).toContainText('$4.91')
  expect(elevatorCostCalls.at(-1)).toEqual({ p_farm_id: farmA, p_elevator_key: 'town', p_cost_per_bushel: 0.16, p_expected_updated_at: now })
  elevatorCosts[0]!.updated_at = '2026-07-15T13:00:00.000Z'
  await row('Town').getByLabel('Town hauling and fees per bushel').fill('0.17')
  await row('Town').getByRole('button', { name: 'Remember cost' }).click()
  await expect(row('Town')).toContainText('Someone changed this elevator cost')
  await expect(row('Town').getByLabel('Town hauling and fees per bushel')).toHaveValue('0.17')
  await expect(row('Town')).toContainText('$4.93')
  expect(elevatorCosts[0]!.cost_per_bushel).toBe(0.16)
  expect(staleElevatorCostCalls).toHaveLength(1)
  await page.goto('/today')
  await expect(week).toContainText('Town at $5.10/bu')
  await expect(week).toContainText('Net $4.94/bu after $0.16/bu saved hauling and fees')
  await expect(week).toContainText('Current net goal $4.93/bu')
  await week.getByRole('link', { name: /review marketing plan/i }).click()
  await compare.locator('summary').click()
  await expect(row('Town').getByLabel('Town hauling and fees per bushel')).toHaveValue('0.16')
  await row('River').getByLabel('River hauling and fees per bushel').fill('0.39')
  await row('River').getByRole('button', { name: 'Remember cost' }).click()
  await expect(row('River')).toContainText('Saved for this farm')
  await expect(row('River')).toContainText('$4.86')
  await row('River').getByLabel('River hauling and fees per bushel').fill('0')
  await row('River').getByRole('button', { name: 'Remember cost' }).click()
  await expect(row('River')).toContainText('Saved for this farm')
  await expect(row('River')).toContainText('Net $5.25/bu')
  expect(elevatorCostCalls.at(-1)?.p_cost_per_bushel).toBe(0)
  await expect(row('River').getByRole('button', { name: 'Use budget cost' })).toBeVisible()
  await row('River').getByRole('button', { name: 'Use budget cost' }).click()
  await expect(row('River').getByLabel('River hauling and fees per bushel')).toHaveValue('0.15')
  await expect(row('River')).toContainText('$5.10')
  expect(elevatorCostCalls.at(-1)?.p_cost_per_bushel).toBeNull()
  await expect(row('Town').getByRole('button', { name: 'Use budget cost' })).toBeVisible()
  await row('Town').getByRole('button', { name: 'Use budget cost' }).click()
  await expect(row('Town').getByLabel('Town hauling and fees per bushel')).toHaveValue('0.15')
  await page.reload()
  const reloadedCompare = page.locator('.marketing-position-summary .marketing-bid-compare')
  await reloadedCompare.locator('summary').click()
  const reloadedRows = reloadedCompare.locator('.marketing-bid-row')
  await expect(reloadedRows.filter({ hasText: 'Town' }).first().getByLabel('Town hauling and fees per bushel')).toHaveValue('0.15')
  await expect(reloadedRows.filter({ hasText: 'River' }).first().getByLabel('River hauling and fees per bushel')).toHaveValue('0.15')
  expect([planWrites(), contracts.length, targets.length]).toEqual([0, 1, 1])
  await row('River').getByLabel('River hauling and fees per bushel').fill('0.34')
  await expect(row('River')).toContainText('$4.91')
  await expect(row('Town')).toContainText('$4.95')
  await expect(compare).toContainText('Net goal $4.93/bu')
  await expect(row('Town')).toContainText('$0.02/bu above goal')
  await expect(row('River')).toContainText('$0.02/bu below goal')
  await row('River').getByRole('button', { name: /Use November 2027 bid/ }).click()
  const sale = position.locator('.sale-preview')
  await sale.locator('summary').click()
  await sale.getByLabel('Bushels to sell').fill('20000')
  await expect(sale.getByLabel('Sale bid')).toHaveValue('5.25')
  await expect(sale).toContainText('$4,200.00 total')
  await expect(sale).toContainText('40,000 bu left under your preharvest limit')
  await sale.getByLabel('Sale bid').fill('5.35')
  await expect(sale).toContainText('$6,200.00 total')
  await sale.getByLabel('Sale bid').fill('5.36')
  await expect(sale).toContainText('$6,400.00 total')
  await sale.getByLabel('Sale bid').fill('5.35')
  await expect(sale).toContainText('$6,200.00 total')
  await expect(sale).toContainText('Net $5.01/bu')
  await sale.getByRole('button', { name: 'Review sale' }).click()
  const form = page.locator('form.contract-entry')
  await expect(form.getByLabel('Buyer')).toHaveValue('River')
  await expect(form.getByLabel('Cash $/bu')).toHaveValue('5.35')
  const hauling = form.getByLabel('Hauling and fees ($/bu)')
  await expect(hauling).toHaveValue('0.34')
  await form.getByLabel('Cash $/bu').fill('5.36')
  await expect(hauling).toHaveValue('0.34')
  await form.getByLabel('Buyer').fill('Different buyer')
  await expect(hauling).toHaveValue('')
  await form.getByRole('button', { name: 'Add contract' }).click()
  await expect(hauling).toBeFocused()
  await expect(form.getByLabel('Start', { exact: true })).toHaveValue('2027-11-01')
  expect(contracts).toHaveLength(1)
  await page.goBack()
  await compare.locator('summary').click()
  await expect(row('Town').getByRole('button', { name: 'Selected' })).toHaveAttribute('aria-pressed', 'true')
  await sale.locator('summary').click()
  await sale.getByLabel('Bushels to sell').fill('20000')
  await expect(sale.getByLabel('Sale bid')).toHaveValue('5.1')
  await expect(sale).toContainText('$5,000.00 total')
  await sale.getByLabel('Bushels to sell').fill('50000')
  await expect(sale).toContainText('80,000 bu preharvest limit')
  await sale.getByRole('button', { name: 'Review sale' }).click()
  await expect(form.getByLabel('Buyer')).toHaveValue('Town')
  await expect(hauling).toHaveValue('0.15')
  await hauling.fill('0.34')
  const amount = form.getByRole('spinbutton', { name: 'Bushels', exact: true })
  await expect(amount).toHaveValue('50000')
  await expect(form.getByLabel('Cash $/bu')).toHaveValue('5.1')
  await expect(form.getByLabel('Start', { exact: true })).toHaveValue('2027-10-01')
  await expect(form.getByLabel('End', { exact: true })).toHaveValue('2027-10-31')
  await expect(form).toContainText('preharvest limit')
  await amount.fill('20000')
  await expect(form).not.toContainText('preharvest limit')
  await form.getByLabel('Sale date').fill('2026-07-15')
  expect(contracts).toHaveLength(1)
  await form.getByRole('button', { name: 'Add contract' }).click()
  await expect(form.getByRole('alert')).toBeVisible()
  await hauling.fill('0.42')
  await form.getByRole('button', { name: 'Add contract' }).click()
  await expect(form.getByRole('alert')).toContainText('Retry with the original terms')
  expect(submittedIds).toHaveLength(1)
  await hauling.fill('0.34')
  await form.getByRole('button', { name: 'Add contract' }).click()
  await expect.poll(() => contracts.length).toBe(2)
  expect(submittedIds).toEqual([submittedIds[0], submittedIds[0]])
  expect(contracts[1]).toMatchObject({ buyer: 'Town', crop_year: 2027, bushels: 20000, cash_price: 5.1, delivery_cost_per_bushel: 0.34, fee_cents: 0, delivery_start: '2027-10-01', delivery_end: '2027-10-31' })
  await expect(amount).toHaveValue('')
  await expect(hauling).toHaveCount(0)
  await page.reload()
  await expect(amount).toHaveValue('')
  await expect(page.getByText('Hauling and fees $0.34/bu', { exact: true })).toBeVisible()
  elevatorCosts[0]!.cost_per_bushel = 0.42
  await page.goto('/grain/plan')
  await expect(position).toContainText('30% committed')
  const season = page.locator('.season-marketing-summary')
  await season.locator('summary').click()
  await expect(season).toContainText('$1,200.00')
  await expect(position).toContainText('20,000 bu left')
  await expect(page.locator('.actual-plan-card > .table-scroll tbody tr')).toHaveCount(2)
  await page.route('**/rest/v1/rpc/replace_profitability_matrix_steps', route => {
    const probe = route.request().postDataJSON()
    expect(probe.p_farm_id).not.toBe(farmA)
    expect(probe.p_budget_id).not.toBe(budget.id)
    expect(probe).toMatchObject({ p_steps: [], p_expected_steps: [] })
    return fulfillJson(route, [])
  })
  await page.goto('/profitability?budget=' + budget.id + '#targets')
  const matrix = page.locator('#targets')
  await expect(matrix.getByLabel('Explore')).toHaveValue('sales')
  await matrix.getByLabel('Profit shown').selectOption('total')
  await expect(matrix.locator('.matrix-answer')).toContainText('$1,200.00 total')
  // A 10¢ rate increase affects the 40,000 legacy bushels. The 20,000 with a recorded rate stay fixed.
  await matrix.getByLabel('Extra hauling').fill('0.25')
  await expect(matrix.locator('.matrix-answer')).toContainText('-$2,800.00 total')
  await expect(matrix.getByRole('button', { name: /200 bu\/ac, \$4\.85\/bu/ })).toHaveText('-$2,800.00')
  await expect(matrix.locator('.profit-matrix tbody tr').filter({ hasText: '200 est.' }).locator('td').last()).toHaveText('$5.23')
  await matrix.getByLabel('Extra hauling').fill('0.15')
  await expect(matrix.locator('.matrix-answer')).toContainText('$1,200.00 total')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  expect([planWrites(), contracts.length, targets.length]).toEqual([0, 2, 1])
  expect(elevatorCostCalls.map(call => [call.p_farm_id, call.p_elevator_key, call.p_cost_per_bushel])).toEqual([[farmA, 'town', 0.16], [farmA, 'river', 0.39], [farmA, 'river', 0], [farmA, 'river', null], [farmA, 'town', null]])
  expect(staleElevatorCostCalls).toHaveLength(1)
  expect(unexpected).toEqual([])
})

async function cornCashGoalFixture(page: Page, context: BrowserContext) {
  await page.clock.setFixedTime(new Date(now))
  const offers: object[] = []
  const saleLimits: object[] = []
  const costs = [
    { farm_id: farmA, elevator_key: 'town', cost_per_bushel: 0.15, updated_at: now },
    { farm_id: farmA, elevator_key: 'river', cost_per_bushel: 0.34, updated_at: now },
  ]
  const { farm, estimate, contracts, settings, targets, cashBids, planWrites, unexpected } = await cornPlanFixture(page, context, {
    grain_elevator_costs: costs,
    grain_settlements: [],
    grain_settlement_payments: [],
    firm_offers: offers,
    grain_sale_limits: saleLimits,
  })
  Object.assign(estimate, { aph_yield: 200, expected_bushels: 200000 })
  const scope = { farm_id: farmA, commodity_id: commodityId, crop_year: 2027, operating_entity_id: null, enterprise_label: null, created_at: now, updated_at: now }
  contracts.push({ ...todayRows(farm).grain_contracts![0] as object, ...scope, sale_date: '2027-02-05', bushels: 40000,
    delivery_start: '2027-10-01', delivery_end: '2027-10-31' })
  const settingsRow = { ...scope, id: '00000000-0000-4000-8000-000000007330', harvest_month: 10, pre_harvest_limit_pct: 40,
    cash_needed_by: '2027-11-01', cash_need_amount: 185000, storage_capacity_bushels: 100000,
    timing_by_month: { '2027-07-01': { delivery_month: '2027-10-01', payment_date: '2027-12-15' } } }
  settings.push(settingsRow)
  targets.push({ ...scope, id: '00000000-0000-4000-8000-000000007331', target_month: '2027-07-01',
    target_price: 4.9, target_pct_of_production: 30, breakeven_relative_pct: null, deadline: null, notes: null })
  const quote = { farm_id: farmA, commodity_id: commodityId, basis: null, notes: null, updated_at: now, created_at: now,
    delivery_start: '2027-10-01', delivery_end: '2027-10-31' }
  cashBids.push(
    { ...quote, id: '00000000-0000-4000-8000-000000007332', elevator: 'Town', bid_date: '2026-07-14', cash_price: 5.10 },
    { ...quote, id: '00000000-0000-4000-8000-000000007333', elevator: 'River', bid_date: '2026-07-15', cash_price: 5.35 })
  await page.route('https://*.supabase.co/functions/v1/deliver-grain-alert', route => fulfillJson(route, {}))
  return { scope, contracts, settingsRow, cashBids, offers, saleLimits, planWrites, unexpected }
}

test('Cash deadline counts a proposed sale only when its estimated payment meets the deadline', async ({ page, context }) => {
  const { contracts, settingsRow, cashBids, planWrites, unexpected } = await cornCashGoalFixture(page, context)
  await page.goto('/today')
  const saleToday = page.getByRole('region', { name: 'Next planned sale' })
  const todayCash = saleToday.getByRole('region', { name: 'Cash deadline' })
  await expect(todayCash).toContainText('Cash needed by Nov 1, 2027')
  await expect(todayCash).toContainText('$185,000.00')
  const todayDate = todayCash.getByLabel('Expected payment date')
  await expect(todayDate).toHaveValue('2027-12-15')
  await expect(todayCash).toContainText('After the deadline')
  await expect(todayCash).not.toContainText('bu total')
  await expect(todayCash).toContainText('$185,000.00 still needed')
  await todayDate.fill('2027-09-30')
  await expect(todayCash).toContainText('Earliest payment is Oct 1, 2027')
  await expect(todayCash).not.toContainText('bu total')
  await expect(todayCash).toContainText('$185,000.00 still needed')
  await todayDate.fill('2027-11-01')
  await expect(todayCash).toContainText('$84,800.00 still needed')
  await expect(todayCash).toContainText('36,927 bu total for the cash goal (16,927 bu more)')
  await expect(todayCash).toContainText('Estimate only')
  await saleToday.getByRole('button', { name: 'Review 20,000 bu sale' }).click()
  const contractForm = page.locator('form.contract-entry')
  const reviewCash = contractForm.getByRole('region', { name: 'Cash deadline' })
  await expect(reviewCash).toContainText('Expected payment Nov 1, 2027')
  await expect(reviewCash).toContainText('$84,800.00 still needed')
  await expect(reviewCash).toContainText('Estimate only')
  await expect(contractForm.getByLabel('Sales arrangement')).toHaveValue('')
  await contractForm.getByLabel('Fees, total dollars').fill('250')
  await expect(reviewCash).toContainText('$85,050.00 still needed')
  await expect(reviewCash).toContainText('36,977 bu total')
  await contractForm.getByLabel('Premium, cents per bu').fill('10')
  await expect(reviewCash).toContainText('36,253 bu total')
  await contractForm.getByLabel('Premium, cents per bu').fill('0')
  await contractForm.getByLabel('Sales arrangement').selectOption('deferred_payment')
  await expect(reviewCash.locator('input')).toHaveCount(0)
  await expect(contractForm.getByLabel('Payment date')).toHaveValue('')
  await contractForm.getByLabel('Payment date').fill('2027-11-02')
  await expect(reviewCash).toContainText('After the deadline')
  await expect(reviewCash).not.toContainText('bu total')
  await expect(reviewCash).toContainText('$185,000.00 still needed')
  await contractForm.getByLabel('Payment date').fill('2027-11-01')
  await expect(reviewCash).toContainText('$85,050.00 still needed')
  await contractForm.getByLabel('Sales arrangement').selectOption('')
  await contractForm.getByLabel('Buyer').fill('Other elevator')
  await expect(reviewCash).toHaveCount(0)
  await contractForm.getByLabel('Hauling and fees ($/bu)').fill('0.10')
  await expect(reviewCash).toContainText('Check the payment date')
  await page.goBack()
  await todayDate.fill('2027-12-05')
  await saleToday.getByRole('button', { name: 'Review 20,000 bu sale' }).click()
  await expect(contractForm.getByLabel('Buyer')).toHaveValue('River')
  await expect(reviewCash).toContainText('Expected payment Dec 5, 2027')
  await expect(reviewCash).toContainText('$185,000.00 still needed')
  expect([contracts.length, planWrites()]).toEqual([1, 0])

  await page.goto('/grain/plan')
  const plan = page.locator('.marketing-plan-builder')
  const position = plan.locator('.marketing-position-summary')
  await expect(position).toBeVisible()
  const compare = position.locator('.marketing-bid-compare')
  await compare.locator('summary').click()
  const row = (name: string) => compare.locator('.marketing-bid-row').filter({ hasText: name })
  const riverDate = row('River').getByLabel('River expected payment date')
  const townDate = row('Town').getByLabel('Town expected payment date')
  await expect(riverDate).toHaveValue('2027-12-15')
  await riverDate.fill('2027-11-01')
  await expect(row('River').getByRole('region', { name: 'Cash deadline' })).toContainText('$84,800.00 still needed')
  await expect(row('River').getByRole('region', { name: 'Cash deadline' })).toContainText('Estimate only')
  await expect(townDate).toHaveValue('2027-12-15')
  await expect(row('Town')).toContainText('After the deadline')
  await townDate.fill('2027-11-01')
  await expect(row('Town').getByRole('region', { name: 'Cash deadline' })).toContainText('$86,000.00 still needed')
  await expect(row('Town')).toContainText('37,374 bu total')
  await expect(row('River')).toContainText('36,927 bu total')
  await expect(townDate).toHaveValue('2027-11-01')
  await expect(riverDate).toHaveValue('2027-11-01')

  const whatIf = plan.locator('.sale-preview')
  await whatIf.getByText('What if I sell?').click()
  await whatIf.getByRole('button', { name: 'Use 20,000 bu' }).click()
  const previewCash = whatIf.getByRole('region', { name: 'Cash deadline' })
  const previewDate = previewCash.getByLabel('Expected payment date')
  await expect(previewDate).toHaveValue('2027-11-01')
  await previewDate.fill('2027-12-15')
  await expect(previewCash).toContainText('After the deadline')
  await expect(previewCash.getByRole('button')).toHaveCount(0)
  await previewDate.fill('2027-11-01')
  await whatIf.getByLabel('Bushels to sell').fill('36926')
  await expect(previewCash).toContainText('$0.74 still needed')
  await previewCash.getByRole('button', { name: 'Try 36,927 bu' }).click()
  await expect(whatIf.getByLabel('Bushels to sell')).toHaveValue('36927')
  await expect(previewCash).toContainText('$185,004.27 net')
  await expect(previewCash).toContainText('Would cover')
  await expect(previewCash.getByRole('button')).toHaveCount(0)
  await whatIf.getByLabel('Bushels to sell').fill('36926.15')
  await expect(previewCash).toContainText('Would cover')
  await expect(previewCash.getByRole('button')).toHaveCount(0)
  await whatIf.getByLabel('Bushels to sell').fill('20000')
  await expect(previewCash).toContainText('$84,800.00 still needed')
  await whatIf.getByLabel('Bushels to sell').fill('10000')
  await expect(previewCash).toContainText('$134,900.00 still needed')
  await whatIf.getByLabel('Bushels to sell').fill('40000')
  await expect(previewCash).toContainText('Would cover')
  await expect(previewCash).toContainText('Estimate only')
  await whatIf.getByLabel('Bushels to sell').fill('40001')
  await expect(previewCash).toHaveCount(0)
  expect(settingsRow.timing_by_month['2027-07-01'].payment_date).toBe('2027-12-15')
  expect([contracts.length, planWrites()]).toEqual([1, 0])

  Object.assign(settingsRow.timing_by_month['2027-07-01'], { payment_date: null })
  await page.goto('/today')
  const noPaymentToday = page.getByRole('region', { name: 'Next planned sale' })
  const unknownCash = noPaymentToday.getByRole('region', { name: 'Cash deadline' })
  await expect(unknownCash.getByLabel('Expected payment date')).toHaveValue('')
  await expect(unknownCash).toContainText('Check the payment date')
  await expect(unknownCash).not.toContainText('bu total')
  const review = noPaymentToday.getByRole('button', { name: 'Review 20,000 bu sale' })
  await expect(review).toBeEnabled()
  await review.click()
  await expect(page.locator('form.contract-entry').getByRole('region', { name: 'Cash deadline' })).toContainText('Check the payment date')
  expect([contracts.length, planWrites()]).toEqual([1, 0])

  settingsRow.cash_needed_by = '2027-09-30'
  await page.goto('/today')
  await expect(todayCash.getByLabel('Expected payment date')).toHaveValue('')
  await expect(todayCash).toContainText('Earliest payment is after the deadline')
  await expect(todayCash).toContainText('$185,000.00 still needed')

  Object.assign(settingsRow, { cash_needed_by: null, cash_need_amount: null })
  await page.goto('/today')
  await expect(saleToday).toBeVisible()
  await expect(page.getByRole('region', { name: 'Cash deadline' })).toHaveCount(0)
  await page.goto('/grain/plan')
  await compare.locator('summary').click()
  await expect(position.getByRole('region', { name: 'Cash deadline' })).toHaveCount(0)
  const noDeadline = page.locator('.sale-preview')
  await noDeadline.getByText('What if I sell?').click()
  await noDeadline.getByLabel('Bushels to sell').fill('20000')
  await expect(noDeadline.getByRole('region', { name: 'Cash deadline' })).toHaveCount(0)

  // A typed price uses budget hauling without adding a cost override to the contract.
  Object.assign(settingsRow, { cash_needed_by: '2027-11-01', cash_need_amount: 185000 })
  cashBids.length = 0
  await page.goto('/grain/plan')
  await whatIf.getByText('What if I sell?').click()
  await whatIf.getByLabel('Sale bid').fill('5.10')
  await previewDate.fill('2027-09-30')
  await expect(previewCash).toContainText('Earliest payment is Oct 1, 2027')
  await previewDate.fill('2027-11-01')
  await expect(whatIf.getByLabel('Bushels to sell')).toHaveValue('')
  await previewCash.getByRole('button', { name: 'Try 37,374 bu' }).click()
  await expect(whatIf.getByLabel('Bushels to sell')).toHaveValue('37374')
  await whatIf.getByLabel('Bushels to sell').fill('20000')
  await expect(previewCash).toContainText('$86,000.00 still needed')
  await whatIf.getByRole('button', { name: 'Review sale' }).click()
  await contractForm.getByLabel('Buyer').fill('Other elevator')
  await expect(contractForm.getByLabel('Hauling and fees ($/bu)')).toHaveCount(0)
  await expect(reviewCash).toContainText('$86,000.00 still needed')

  await page.goto('/grain/plan')
  await whatIf.getByText('What if I sell?').click()
  await whatIf.getByLabel('Bushels to sell').fill('20000')
  await whatIf.getByLabel('Sale bid').fill('5.10')
  await expect(previewDate).toHaveValue('')
  await whatIf.getByRole('button', { name: 'Review sale' }).click()
  await expect(reviewCash).toContainText('Check the payment date')
  await contractForm.locator('summary').click()
  await contractForm.getByLabel('Sales arrangement').selectOption('deferred_payment')
  await contractForm.getByLabel('Payment date').fill('2027-11-01')
  await expect(reviewCash).toContainText('$86,000.00 still needed')
  await expect(contractForm.getByLabel('Hauling and fees ($/bu)')).toHaveCount(0)
  expect([contracts.length, planWrites()]).toEqual([1, 0])
  expect(unexpected).toEqual([])
})

test('Cash deadline counts open offers and honors the tighter sale limit through review', async ({ page, context }) => {
  const { scope, offers, saleLimits, contracts, settingsRow, planWrites, unexpected } = await cornCashGoalFixture(page, context)
  settingsRow.timing_by_month['2027-07-01'].payment_date = '2027-11-01'
  offers.push({ ...scope, id: '00000000-0000-4000-8000-000000007334', status: 'open', buyer: 'Town', offer_type: 'cash',
    expires_on: null, bushels: 5000, price: 5.20, basis: null, contract_month: '2027-10', filled_contract_id: null, delivery_location: null, notes: null })
  await page.goto('/today')
  const nextSale = page.getByRole('region', { name: 'Next planned sale' })
  const cash = nextSale.getByRole('region', { name: 'Cash deadline' })
  await expect(cash).toContainText('35,000 bu available')
  await expect(cash).toContainText('$9,650.00 short')
  await expect(cash).not.toContainText('36,927 bu')
  saleLimits.push({ ...scope, id: '00000000-0000-4000-8000-000000007335', sale_limit_bushels: 75000 })
  await page.goto('/today')
  await expect(cash).toContainText('30,000 bu available')
  await expect(cash).toContainText('$34,700.00 short')
  await nextSale.getByRole('button', { name: 'Review 20,000 bu sale' }).click()
  const form = page.locator('form.contract-entry')
  await form.getByLabel('Fees, total dollars').fill('250')
  await expect(form).toContainText('30,000 bu available')
  await expect(form).toContainText('$34,950.00 short')
  expect([contracts.length, planWrites()]).toEqual([1, 0])
  expect(unexpected).toEqual([])
})
