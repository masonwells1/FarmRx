import { Window } from 'happy-dom'
import React, { createElement, useState } from 'react'
import { act } from 'react'
import { MemoryRouter } from 'react-router'
import { Basis, Bins, displayBushels, LoadsTab, movementSourceLabel } from './GrainModule'
import { ConfirmDialogHost } from './components/ConfirmDialog'
import { fieldsSeedForRegression } from './data/MockFieldsRepository'
import { BIN_UNDATED_GRAIN, loadDateInFutureProblem, netBushelsFromWeights, typedAmount, typedAmountProblem, typedLoadDraft, typedNumberText, STANDARD_BUSHEL_LBS, validateGrainLoad, validateGrainLoadShape, type BinTransaction, type CashBid, type GrainBin, type GrainContract, type GrainLoad, type GrainLoadDraft, type GrainServices, type GrainWorkspace } from './data/grain'
import { grainLoadPayload } from './data/SupabaseGrainDataGateway'
import { farmCalendarDate } from './data/farmDates'
import { farmerError } from './lib/farmerErrors'
import { useSaveReceipt } from './lib/saveReceipt'

/** Grain usability (bins and loads): the bin form follows the bin that was tapped, the movement form
 * has its own button, and the load form shows every problem at once, works net bushels out from the
 * scale weights, asks before an over-delivery, and keeps an unconfirmed ticket locked to its id. */

function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message) }
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const stamp = '2026-10-01T00:00:00.000Z'

// ---------------------------------------------------------------- pure helpers
assert(netBushelsFromWeights('80000', '30000', STANDARD_BUSHEL_LBS.corn) === '892.86', 'Corn: 50,000 lb net is 892.86 bu at 56 lb/bu.')
assert(netBushelsFromWeights('62000', '32000', STANDARD_BUSHEL_LBS.soybeans) === '500.00', 'Soybeans: 30,000 lb net is 500 bu at 60 lb/bu.')
assert(netBushelsFromWeights('30000', '30000', 56) === null && netBushelsFromWeights('20000', '30000', 56) === null, 'No figure unless the loaded truck weighs more than the empty one.')
assert(netBushelsFromWeights('', '30000', 56) === null && netBushelsFromWeights('abc', '30000', 56) === null, 'No figure from a blank or a word.')
assert(typedNumberText('1,200') === '1200' && typedNumberText('12,345.5') === '12345.5' && typedNumberText(' 1 200 ') === '1200' && typedNumberText('1,234,567') === '1234567', 'Thousands commas and spaces are dropped.')
assert(typedNumberText('1200,5') === '1200,5' && typedNumberText('892,86') === '892,86' && typedNumberText('1,2') === '1,2' && typedNumberText('1,2345') === '1,2345', 'A decimal or misplaced comma is kept, so the box is refused instead of being read as another amount.')
// Review of #68: the boxes keep what was typed and the read is one strict rule, on the whole text. A comma is a thousands mark
// only when the whole amount is grouped in thousands, so "1200,500" and "45210,125" are refused, never read 1,000 times too big.
assert(typedNumberText('1,000,000') === '1000000' && typedNumberText('2,500,000.25') === '2500000.25' && typedNumberText('1,234,567') === '1234567', `Thousands-grouped amounts lose every comma: ${typedNumberText('1,000,000')}`)
for (const refused of ['1200,500', '45210,125', ',500', '1,2345', '1200,5', '892,86', '12,34', '1,200,5']) {
  assert(typedNumberText(refused) === refused && typedAmount(refused) === null && typedAmountProblem(refused, 'bushels', 'NOT')?.startsWith('A comma in bushels is read only as a thousands mark'), `"${refused}" must keep its comma and be refused by name, not read as ${typedNumberText(refused)}: ${typedAmountProblem(refused, 'bushels', 'NOT')}`)
}
assert(typedAmount('1,000,000') === 1_000_000 && typedAmount('2,500,000.25') === 2_500_000.25 && typedAmount('1,200') === 1_200 && typedAmount(' 1 200 ') === 1_200 && typedAmount('1,200.') === 1_200 && typedAmount('') === null && typedAmount('1e3') === null && typedAmount('0x10') === null, 'typedAmount reads grouped thousands, and nothing that is not a plain amount.')
// Review of #68: zeros after the second decimal change nothing, so they are not refused; a real third decimal still is.
assert(typedAmountProblem('1200.500', 'bushels', 'NOT') === null && typedAmount('1200.500') === 1200.5 && typedAmountProblem('5,000.120', 'bushels', 'NOT') === null && typedAmount('5,000.120') === 5000.12 && typedAmountProblem('1200.5000', 'bushels', 'NOT') === null, `Trailing zeros past two decimals are fine: ${typedAmountProblem('1200.500', 'bushels', 'NOT')} / ${typedAmountProblem('5,000.120', 'bushels', 'NOT')}`)
assert(typedAmountProblem('1200.501', 'bushels', 'NOT') === 'Bushels can have at most 2 decimals.' && typedAmountProblem('1200.0001', 'bushels', 'NOT') === 'Bushels can have at most 2 decimals.', 'A third decimal that is not zero is still refused.')
// Review of #68: a load's net is still worked out from weights typed with thousands commas.
assert(netBushelsFromWeights('80,000', '30,000', STANDARD_BUSHEL_LBS.corn) === '892.86' && netBushelsFromWeights('80000,5', '30000', 56) === null, `Weights typed "80,000" / "30,000" give 892.86 bu of corn: ${netBushelsFromWeights('80,000', '30,000', STANDARD_BUSHEL_LBS.corn)}`)
// Sweep #13/#14: one rule for every bushel and pound box -- plain digits, at most two decimals, and a decimal comma named.
assert(typedAmountProblem('1200.', 'bushels', 'x') === null && typedAmountProblem('.5', 'bushels', 'x') === null && typedAmountProblem('-5', 'bushels', 'x') === null && typedAmountProblem('', 'bushels', 'x') === null, 'A trailing dot, a leading dot and a minus (left to the box’s own "more than zero") are readable.')
assert(typedAmountProblem('1e3', 'bushels', 'NOT') === 'NOT' && typedAmountProblem('0x10', 'bushels', 'NOT') === 'NOT' && typedAmountProblem('0b101', 'bushels', 'NOT') === 'NOT', 'Exponent, hex and binary text are not bushels.')
assert(typedAmountProblem('1250.125', 'bushels', 'NOT') === 'Bushels can have at most 2 decimals.', 'A third decimal is refused, not rounded by the server.')
assert(typedAmountProblem('1200,5', 'bushels', 'NOT')?.startsWith('A comma in bushels is read only as a thousands mark'), 'A decimal comma is named, not called "not a number".')
assert(netBushelsFromWeights('1e5', '30000', 56) === null && netBushelsFromWeights('0x186A0', '30000', 56) === null, 'Sweep #13: no net figure is worked from exponent or hex weights.')
const baseDraft: GrainLoadDraft = { load_date: '2026-10-01', truck_equipment_id: '', truck_name: '', origin_kind: 'field', origin_grain_bin_id: '', origin_crop_assignment_id: uid(1), origin_crop_year: '', origin_commodity_id: '', destination_kind: 'buyer', sale_kind: 'sale', destination_buyer: 'Co-op', destination_grain_contract_id: '', destination_grain_bin_id: '', gross_lbs: '', tare_lbs: '', net_bushels: '100', moisture_pct: '', ticket_number: '', notes: '', effect_bin_out: true, effect_bin_in: true, effect_contract_delivery: true, effect_harvest: true }
assert(validateGrainLoadShape({ ...baseDraft, net_bushels: '892.857' }).includes('Net bushels can have at most 2 decimals.'), 'Sweep #5/#31: a three-decimal net is refused before it is sent, so a retry always matches what was stored.')
assert(validateGrainLoadShape({ ...baseDraft, net_bushels: '1e3' }).includes('Type net bushels as a number, like 1000.') && validateGrainLoadShape({ ...baseDraft, gross_lbs: '0x186A0' }).includes('Type the gross weight as a number of pounds.'), 'Sweep #13: exponent and hex text are refused in a load, as in a delivery.')
assert(validateGrainLoadShape({ ...baseDraft, net_bushels: '1200,5' }).some((problem) => problem.startsWith('A comma in net bushels is read only as a thousands mark')), 'Sweep #14: a decimal comma in net bushels is named.')
assert(validateGrainLoadShape({ ...baseDraft, net_bushels: 'abc' }).includes('Type net bushels as a number, like 1000.'), 'A word in net bushels is named as not a number, not as zero.')
assert(validateGrainLoadShape({ ...baseDraft, net_bushels: '' }).includes('Net bushels must be more than zero.'), 'A blank net still asks for more than zero.')
assert(validateGrainLoadShape({ ...baseDraft, net_bushels: '1,200', gross_lbs: '80,000', tare_lbs: '30,000' }).length === 0 && validateGrainLoadShape({ ...baseDraft, net_bushels: '-1,200' }).includes('Net bushels must be more than zero.') && validateGrainLoadShape({ ...baseDraft, net_bushels: '45210,125' }).some((problem) => problem.startsWith('A comma in net bushels')) && validateGrainLoadShape({ ...baseDraft, gross_lbs: '80,000', tare_lbs: '90,000' }).includes('The loaded truck has to weigh more than the empty one.'), 'A load is checked on the amounts read by the one rule.')
assert(JSON.stringify(typedLoadDraft({ ...baseDraft, net_bushels: '1,050.5', gross_lbs: '80,000', tare_lbs: ' 30 000 ' })) === JSON.stringify({ ...baseDraft, net_bushels: '1050.5', gross_lbs: '80000', tare_lbs: '30000' }), 'What a load sends is its typed amounts read by the one rule.')
assert(validateGrainLoadShape({ ...baseDraft, gross_lbs: 'x' }).includes('Type the gross weight as a number of pounds.'), 'A word in gross weight is named, not silently dropped.')
assert(validateGrainLoadShape({ ...baseDraft, moisture_pct: '55' }).includes('Moisture must be between 0 and 40 percent.'), 'Load moisture is held to the same 0-40 as a bin reading.')
assert(loadDateInFutureProblem('2026-10-02', '2026-10-01') === 'The date hauled cannot be in the future.' && loadDateInFutureProblem('2026-10-01', '2026-10-01') === null, 'Only a date after today is refused.')
// Sweep #38: bushels are rounded to the cent before choosing whole or two decimals, so a sum's float noise never shows.
// Review of #68: a figure that is not a number at all shows a dash, never a confident 0 or "NaN"; -0 is 0.
assert(displayBushels(Number.NaN) === '—' && displayBushels(Number.POSITIVE_INFINITY) === '—' && displayBushels(Number.NEGATIVE_INFINITY) === '—' && displayBushels(-0) === '0', `Not-a-number bushels show a dash: ${displayBushels(Number.NaN)} / ${displayBushels(Number.POSITIVE_INFINITY)} / ${displayBushels(-0)}`)
assert(displayBushels(5374.4 + 2267.7 + 100.9) === '7,743' && displayBushels(0.8 - (0.7 + 0.1)) === '0' && displayBushels(-1e-12) === '0' && displayBushels(1000.5) === '1,000.50' && displayBushels(892.857) === '892.86', `Summed decimal bushels read as the cent figure, never 7,743.00, 0.00 or -0: ${displayBushels(5374.4 + 2267.7 + 100.9)} / ${displayBushels(-1e-12)}`)
assert(movementSourceLabel('grain_load') === 'From a load ticket' && movementSourceLabel('manual entry') === 'Entered by hand' && movementSourceLabel(null) === 'Entered by hand', 'Bin history speaks in words, not stored codes.')
assert(farmerError(new Error('delivery would exceed the remaining contract bushels; confirm over-delivery to record it'), 'record this load').startsWith('This load is more than what is left on the contract.'), 'An over-delivery refusal says what to change, not "try again".')
assert(farmerError({ message: 'this movement would make the bin balance negative' }, 'add this movement').startsWith('That bin does not hold that many bushels'), 'A short bin is named.')
assert(farmerError(new Error('This movement would put more grain in the bin than it holds.'), 'record this load').startsWith('That would put more grain in the bin than it holds.'), 'A full bin is named.')
// The per-lot refusal a load out of a bin most often meets, in the server's words and the mock's.
assert(farmerError({ code: 'FR001', message: 'this bin does not hold that many bushels of the 2026 crop' }, 'record this load').startsWith('That bin does not hold that many bushels of that crop year.'), 'The per-lot refusal is named, not "try again".')
assert(farmerError(new Error('That bin does not hold enough of the 2026 crop.'), 'record this load').startsWith('That bin does not hold that many bushels of that crop year.'), 'The mock per-lot refusal is named too.')
assert(farmerError({ message: 'this bin still holds nonzero lots: corn_yellow; empty those lots before storing another crop' }, 'add this movement') === 'That bin still holds another crop. Empty it before putting a different crop in.', 'A bin holding another crop is named.')
// The over-delivery words fit the screen they appear on.
assert(farmerError(new Error('delivery would exceed the remaining contract bushels'), 'record this delivery').startsWith('This delivery is more than what is left on the contract. Reload,'), 'On a contract there is no load and no box to untick.')
assert(movementSourceLabel('harvest_import') === 'Harvest import', 'An unknown source is shown in words rather than as "Other".')
// Full review: the load wording is chosen by the Loads form's own action, not by the word "load" inside another one.
assert(farmerError(new Error('delivery would exceed the remaining contract bushels'), 'reload your firm offers').startsWith('This delivery is more than'), 'An action that merely contains "load" must not get the Loads form wording.')
assert(farmerError(new Error('delivery would exceed the remaining contract bushels'), 'record this load').includes('Untick the “delivered against” box'), 'The Loads wording names the box to untick in words a farmer can find.')
assert(farmerError(new Error('Connect to the internet before using the harvest total.'), 'use the harvest total') === 'Connect to the internet before using the harvest total.', 'Harvest reconciliation offline keeps its own plain instruction.')
const contractDraft: GrainLoadDraft = { ...baseDraft, destination_kind: 'contract', destination_buyer: '', destination_grain_contract_id: uid(2) }
assert(grainLoadPayload(uid(3), { ...contractDraft, allow_overdelivery: true }).allow_overdelivery === true, 'A confirmed over-delivery travels with the save.')
assert(!('allow_overdelivery' in grainLoadPayload(uid(3), { ...baseDraft, allow_overdelivery: true })), 'No delivery happens on a buyer load, so the flag is not sent.')
// Review: an inner space is a thousands mark only inside thousands groups, and the save layer reads by the screen's rule.
assert(typedNumberText('1200 500') === '1200 500' && typedAmount('1200 500') === null && typedAmount('45210 125') === null && typedAmount(' 1 200 ') === 1200 && typedAmount('1 000 000') === 1_000_000, 'An inner space never merges two numbers: "1200 500" is refused, not read as 1,200,500.')
const commaPayload = grainLoadPayload(uid(3), { ...baseDraft, gross_lbs: '80,000', tare_lbs: '30,000', net_bushels: '892.86' })
assert(commaPayload.gross_lbs === 80_000 && commaPayload.tare_lbs === 30_000 && grainLoadPayload(uid(3), { ...baseDraft, net_bushels: '1,200' }).net_bushels === 1200, `The load payload reads typed weights and net by the screen's rule, never null for "80,000": ${JSON.stringify(commaPayload)}`)
assert(!('allow_overdelivery' in grainLoadPayload(uid(3), { ...contractDraft, effect_contract_delivery: false, allow_overdelivery: true })), 'An unticked delivery sends no flag.')
assert(!('allow_overdelivery' in grainLoadPayload(uid(3), contractDraft)), 'Nothing confirmed, nothing sent.')

// ---------------------------------------------------------------- DOM
const win = new Window({ url: 'http://farmrx.test/grain' })
Object.assign(globalThis, { React, window: win, document: win.document, HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement, Node: win.Node, Event: win.Event, InputEvent: win.InputEvent, MouseEvent: win.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: win.navigator })
const { createRoot } = await import('react-dom/client')
const flush = async () => { await Promise.resolve(); await new Promise<void>((resolve) => setTimeout(resolve, 0)) }
const openDialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null
function dialogButton(text: string) { const found = [...document.querySelectorAll('[role="dialog"] button')].find((item) => item.textContent === text) as HTMLButtonElement | undefined; assert(found, `Dialog button ${text} did not render.`); return found }
function control(container: HTMLElement, label: string, scope = 'label') {
  const row = [...container.querySelectorAll(scope)].find((item) => item.textContent?.trim().startsWith(label))
  const element = row?.querySelector('input,select') as HTMLInputElement | HTMLSelectElement | null
  assert(element, `Missing ${label} control.`)
  return element
}
async function change(element: HTMLInputElement | HTMLSelectElement, value: string) {
  await act(async () => {
    const prototype = element instanceof win.HTMLSelectElement ? win.HTMLSelectElement.prototype : win.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event('change', { bubbles: true }))
    element.dispatchEvent(new (win.InputEvent ?? win.Event)('input', { bubbles: true }) as unknown as Event)
    await flush()
  })
}
function button(container: ParentNode, text: string) {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent === text) as HTMLButtonElement | undefined
  assert(found, `Missing ${text} button.`)
  return found
}
async function click(element: HTMLElement) { await act(async () => { element.click(); await flush() }) }

const fields = fieldsSeedForRegression()
const bin = (n: number, name: string, capacity: number): GrainBin => ({ id: uid(n), farm_id: fields.farm.id, name, capacity_bu: capacity, location_type: 'on_farm', location_name: null, notes: null, moisture_pct: null, moisture_checked_on: null, created_at: stamp, updated_at: stamp })
const binA = bin(10, 'Alpha bin', 10_000); const binB = { ...bin(11, 'Bravo bin', 25_000), location_name: 'North yard' }
const fill: BinTransaction = { id: uid(12), farm_id: fields.farm.id, grain_bin_id: binA.id, direction: 'in', bushels: 5_000, commodity_id: 'corn_yellow', crop_year: 2026, occurred_on: '2026-09-20', note: null, source_kind: 'grain_load', grain_load_id: null, created_at: stamp }
const contract: GrainContract = { id: uid(20), farm_id: fields.farm.id, crop_year: 2026, commodity_id: 'corn_yellow', operating_entity_id: null, enterprise_label: null, contract_type: 'forward_cash', buyer: 'Riverside Elevator', bushels: 1_000, futures_price: null, basis: null, cash_price: 4.75, delivery_start: null, delivery_end: null, contract_number: null, premium_cents_per_bu: 0, notes: null, created_at: stamp, updated_at: stamp } as GrainContract
const workspace: GrainWorkspace = {
  fields, production_estimates: [], grain_contracts: [contract], grain_contract_deliveries: [{ id: uid(21), farm_id: fields.farm.id, grain_contract_id: contract.id, bushels: 900, delivered_on: '2026-09-25', note: null, created_at: stamp }], grain_loads: [],
  marketing_plan_targets: [], insurance_units: [], grain_bins: [binA, binB], bin_inventory: [], bin_transactions: [fill], cash_bids: [], usda_market_reports: [], usda_report_dates: [], marketing_alert_rules: [], firm_offers: [], grain_alert_settings: null, grain_sale_limits: [], grain_carry_settings: null, grain_carry_grids: [],
  capabilities: { contract_deliveries: true, contract_price_finalization: true, bin_movements: true, grain_loads: true, grain_load_effects: true, grain_load_bin_lot: true, grain_settlements: true },
} as GrainWorkspace
const savedBins: GrainBin[] = []; const sentLoads: Array<{ id: string; draft: GrainLoadDraft }> = []; const savedBids: CashBid[] = []
let loadMode: 'lost' | 'ok' | 'refuse-over' = 'ok'
let movementWrites = 0
const sentMovements: BinTransaction[] = []
let nextId = 100
const repository = {
  getData: async () => workspace,
  listBinLots: async (binId: string) => binId === binA.id ? [{ commodity_id: 'corn_yellow', crop_year: 2026, bushels: 5_000 }] : [],
  listLoadTrucks: async () => [],
  upsertGrainBin: async (value: GrainBin) => { savedBins.push(value) },
  appendBinTransaction: async (value: BinTransaction) => { movementWrites += 1; sentMovements.push(structuredClone(value)) },
  saveCashBid: async (value: CashBid) => { savedBids.push(value) },
  saveLoad: async (id: string, draft: GrainLoadDraft) => {
    sentLoads.push({ id, draft: structuredClone(draft) })
    if (loadMode === 'lost') throw new TypeError('Failed to fetch')
    if (loadMode === 'refuse-over') throw { code: 'FR001', message: 'delivery would exceed the remaining contract bushels; confirm over-delivery to record it' }
    return { id, farm_id: fields.farm.id, commodity_id: 'corn_yellow', crop_year: 2026, net_bushels: Number(draft.net_bushels) }
  },
} as unknown as GrainServices['grainRepository']
const services = { grainRepository: repository, createGrainId: () => uid(nextId++) } as unknown as GrainServices

const container = document.createElement('div'); document.body.append(container); const root = createRoot(container)
try {
  // ---- Bins: the bin form always shows the bin that was tapped (B0, B26).
  function BinsHarness({ canManageFarm }: { canManageFarm?: boolean }) { const [id, setId] = useState<string | null>(null); return createElement(Bins, { workspace, services, receipt: useSaveReceipt(id), onSaved: async () => undefined, onMovementSaved: async () => undefined, onReceipt: setId, canManageFarm }) }
  await act(async () => { root.render(createElement(MemoryRouter, null, createElement(BinsHarness, { canManageFarm: false }), createElement(ConfirmDialogHost))); await flush() })
  const cards = () => [...container.querySelectorAll('article.bin-card')] as HTMLElement[]
  const cardFor = (name: string) => cards().find((card) => card.textContent?.includes(name))!
  await click(button(cardFor('Alpha bin'), 'Edit bin'))
  assert((control(cardFor('Alpha bin'), 'Name') as HTMLInputElement).value === 'Alpha bin', 'Editing Alpha opens Alpha, inside its own card.')
  await click(button(cardFor('Bravo bin'), 'Edit bin'))
  assert(container.querySelectorAll('form.bin-form').length === 1 && !cardFor('Alpha bin').querySelector('form.bin-form'), 'Only one bin form is open, in the bin being edited.')
  assert((control(cardFor('Bravo bin'), 'Name') as HTMLInputElement).value === 'Bravo bin' && (control(cardFor('Bravo bin'), 'Capacity bushels') as HTMLInputElement).value === '25000', 'Switching to Bravo shows Bravo, never Alpha left over.')
  await click(button(container, 'Add bin'))
  assert(container.querySelectorAll('form.bin-form').length === 1 && (control(container, 'Name') as HTMLInputElement).value === '', 'Add bin opens a blank form and closes the edit.')
  await click(button(cardFor('Bravo bin'), 'Edit bin'))
  const bravoForm = cardFor('Bravo bin').querySelector('form.bin-form') as HTMLFormElement
  assert((control(bravoForm, 'Location name') as HTMLInputElement).value === 'North yard', 'Add then Edit shows the edited bin, not the blank Add values.')
  await act(async () => { bravoForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush() })
  assert(savedBins.length === 1 && savedBins[0]!.id === binB.id && savedBins[0]!.name === 'Bravo bin' && savedBins[0]!.capacity_bu === 25_000 && savedBins[0]!.location_name === 'North yard', `The save carries Bravo's id with Bravo's values: ${JSON.stringify(savedBins[0])}`)
  // ---- Bins: the movement form has its own button (B10), and the empty bin's text (B41, B25).
  const bravo = cardFor('Bravo bin')
  assert((bravo.querySelector('.bin-move') as HTMLElement).hidden, 'The movement form waits behind its own button.')
  assert(bravo.textContent?.includes('Empty') && bravo.textContent.includes('· 0%'), 'An empty bin says Empty and 0%.')
  await click(button(bravo, 'Add or take out grain'))
  assert(!(bravo.querySelector('.bin-move') as HTMLElement).hidden && button(bravo, 'Close'), 'The button opens the form without opening the history.')
  assert(bravo.textContent?.includes('Hauled it on a truck? Record the load under Loads instead.'), 'The movement form points a hauled load at Loads.')
  await change(control(bravo, 'Direction'), 'out')
  assert(bravo.textContent?.includes('ask the farm owner or a manager to name the crop year of those older movements first.'), 'Someone who cannot see "Which crop year were these?" is sent to the farm owner instead.')
  await change(control(bravo, 'Bushels'), 'abc')
  await act(async () => { (bravo.querySelector('form.movement-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush() })
  assert(bravo.textContent?.includes('Type bushels as a number, like 1000.') && !bravo.textContent.includes('greater than zero'), 'A word in Bushels is named as not a number.')
  await change(control(bravo, 'Bushels'), '1,250')
  assert((control(bravo, 'Bushels') as HTMLInputElement).value === '1,250', 'Review of #68: the box keeps "1,250" exactly as typed off a ticket; it is read as 1250 when saved.')
  // Codex review: a decimal comma from some phone keyboards stays and is refused, never saved as 12,005 bu.
  await change(control(bravo, 'Bushels'), '1200,5')
  assert((control(bravo, 'Bushels') as HTMLInputElement).value === '1200,5', 'A decimal comma is kept as typed, not stripped into another amount.')
  await act(async () => { (bravo.querySelector('form.movement-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush() })
  assert(movementWrites === 0 && bravo.textContent?.includes('A comma in bushels is read only as a thousands mark, like 1,200.'), `A decimal comma in Bushels is refused, by name, with nothing written (${movementWrites} writes).`)
  // Sweep #1: an "In" that would otherwise save. A third decimal is refused before any write: the server would round it, its
  // echo would not match what was sent, and each retry would add another movement while the screen said none saved.
  const submitMovement = async () => { await act(async () => { (bravo.querySelector('form.movement-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush() }) }
  await change(control(bravo, 'Direction'), 'in')
  const yearBox = control(bravo, 'Crop year') as HTMLSelectElement
  const inYear = [...yearBox.options].find((option) => option.value)?.value
  assert(inYear, 'An "In" offers a crop year to pick.')
  await change(yearBox, inYear)
  await change(control(bravo, 'Bushels'), '1250.125'); await submitMovement()
  assert(movementWrites === 0 && bravo.textContent?.includes('Bushels can have at most 2 decimals.'), `A third decimal in Bushels is refused with nothing written (${movementWrites} writes).`)
  // Sweep #13: "0x10" is not 16 bu.
  await change(control(bravo, 'Bushels'), '0x10'); await submitMovement()
  assert(movementWrites === 0 && bravo.textContent?.includes('Type bushels as a number, like 1000.'), `Hex text in Bushels is refused with nothing written (${movementWrites} writes).`)
  // Review of #68: a million typed one key at a time stays as typed -- the box is never rewritten under the farmer's fingers.
  const bushelsBox = control(bravo, 'Bushels') as HTMLInputElement
  await change(bushelsBox, '')
  for (const key of '1,000,000') await change(bushelsBox, bushelsBox.value + key)
  assert(bushelsBox.value === '1,000,000', `1,000,000 typed key by key must stay as typed, got ${bushelsBox.value}.`)
  // A comma that is not a thousands mark is refused by name, never read as an amount 1,000 times too big.
  for (const typed of ['1200,500', '45210,125']) {
    await change(control(bravo, 'Bushels'), typed); await submitMovement()
    assert(movementWrites === 0 && (control(bravo, 'Bushels') as HTMLInputElement).value === typed && bravo.textContent?.includes('A comma in bushels is read only as a thousands mark, like 1,200.'), `"${typed}" in Bushels must be refused by name with nothing written (${movementWrites} writes, ${JSON.stringify(sentMovements.map((item) => item.bushels))}).`)
  }
  await change(control(bravo, 'Bushels'), '1,250.12'); await submitMovement()
  assert(Number(movementWrites) === 1 && sentMovements[0]!.bushels === 1250.12, `"1,250.12" saves once, as 1250.12 bu (${movementWrites} writes, ${sentMovements[0]?.bushels}).`)
  const alpha = cardFor('Alpha bin')
  assert(alpha.textContent?.includes('5,000 bu') && alpha.textContent.includes('· 50%'), 'A bin holding grain shows its fill.')
  await act(async () => { root.render(createElement('div')); await flush() })

  // ---- Loads.
  let lastSaved = 0
  function LoadsHarness() { return createElement(LoadsTab, { workspace, services, onSaved: async () => { lastSaved += 1 } }) }
  await act(async () => { root.render(createElement(MemoryRouter, null, createElement(LoadsHarness), createElement(ConfirmDialogHost))); await flush() })
  // Every problem at once, beside the Save button (B12).
  await click(button(container, 'Save load'))
  const listed = [...container.querySelectorAll('ul.load-problems li')].map((item) => item.textContent)
  assert(listed.length >= 3 && listed.includes('Net bushels must be more than zero.') && listed.includes('Pick the bin this load came from.') && listed.includes('Name the buyer or elevator this load went to.'), `Every problem is listed at once: ${JSON.stringify(listed)}`)
  assert(sentLoads.length === 0, 'A form with problems sends nothing.')
  await change(control(container, 'Bin', 'fieldset.load-origin label'), binA.id)
  const remaining = [...container.querySelectorAll('ul.load-problems li')].map((item) => item.textContent)
  assert(!remaining.includes('Pick the bin this load came from.') && remaining.includes('Net bushels must be more than zero.') && remaining.includes('Name the buyer or elevator this load went to.'), `A fixed problem drops off and the rest stay listed: ${JSON.stringify(remaining)}`)
  assert(control(container, 'Net bushels').getAttribute('aria-invalid') === 'true' && control(container, 'Bin', 'fieldset.load-origin label').getAttribute('aria-invalid') !== 'true', 'The box still wrong stays marked; the fixed one does not.')
  assert(container.textContent?.includes('This load is Yellow Corn, 2026 crop.'), 'The bin answers for its one lot.')
  // Net bushels from the scale weights (B3, B37).
  await change(control(container, 'Gross weight'), '80,000')
  await change(control(container, 'Tare weight'), '30,000')
  assert((control(container, 'Net bushels') as HTMLInputElement).value === '892.86' && container.textContent?.includes('Worked out from the scale weights at 56 lb/bu.'), 'Gross and tare fill in net bushels at 56 lb/bu for corn, thousands commas and all.')
  assert((control(container, 'Gross weight') as HTMLInputElement).value === '80,000' && (control(container, 'Tare weight') as HTMLInputElement).value === '30,000', 'Review of #68: the weight boxes keep what was typed off the ticket.')
  await change(control(container, 'Net bushels'), '850')
  await change(control(container, 'Tare weight'), '31000')
  assert((control(container, 'Net bushels') as HTMLInputElement).value === '850', 'A net the farmer typed is never overwritten by the weights.')
  // Against the contract: the option says what is left (B7), and an over-delivery asks first (B1).
  const contractRadio = [...container.querySelectorAll('fieldset.load-destination label')].find((label) => label.textContent?.includes('Against a contract'))!.querySelector('input') as HTMLInputElement
  await click(contractRadio)
  const contractSelect = control(container, 'Contract', 'fieldset.load-destination label') as HTMLSelectElement
  assert([...contractSelect.options].some((option) => option.textContent === 'Riverside Elevator · 2026 · 100 bu left of 1,000'), `The contract option shows what is left: ${[...contractSelect.options].map((option) => option.textContent).join(' | ')}`)
  await change(contractSelect, contract.id)
  assert(container.textContent?.includes('100 bu left to deliver on this contract.'), 'The chosen contract says what is left on it.')
  await click(button(container, 'Save load'))
  assert(openDialog()?.textContent?.includes('This load is 750 bu more than is left on the contract. Record anyway?'), 'The over-delivery is named before any write.')
  await click(dialogButton('Go back'))
  assert(sentLoads.length === 0 && openDialog() === null, 'Go back makes no write.')
  // A lost response keeps the ticket and locks the form to it (B2, B13).
  loadMode = 'lost'
  await click(button(container, 'Save load')); await click(dialogButton('Record anyway'))
  assert(Number(sentLoads.length) === 1 && sentLoads[0]!.draft.allow_overdelivery === true, 'Record anyway sends the confirmation with the save.')
  const locked = container.querySelector('fieldset.load-fields') as HTMLFieldSetElement
  assert(locked.disabled && button(container, 'Retry load') && button(container, 'Start a different ticket'), 'A lost response locks every field behind Retry load.')
  assert(container.textContent?.includes('This load may already be saved, but Farm Rx could not confirm it.'), 'The farmer is told the load may already be saved.')
  loadMode = 'ok'
  await click(button(container, 'Retry load')); await click(dialogButton('Record anyway'))
  assert(Number(sentLoads.length) === 2 && sentLoads[1]!.id === sentLoads[0]!.id && JSON.stringify(sentLoads[1]!.draft) === JSON.stringify(sentLoads[0]!.draft), 'The retry resends the same ticket under the same id.')
  assert(lastSaved === 1 && container.textContent?.includes('Load saved: 850 bu of Yellow Corn, 2026 crop. It took 850 bu out of Alpha bin and recorded 850 bu delivered against Riverside Elevator (2026).') && container.textContent.includes('Don’t add a separate bin movement or delivery for it.'), 'The saved message says what the load already did.')
  assert(!(container.querySelector('fieldset.load-fields') as HTMLFieldSetElement).disabled && button(container, 'Save load'), 'Once saved, the form is open for the next ticket.')
  await change(control(container, 'Gross weight'), '70000')
  assert(!container.textContent?.includes('Load saved:'), 'Typing the next ticket clears the last "Load saved".')
  // Start a different ticket lets go of the old id only after a confirm.
  loadMode = 'lost'
  await change(control(container, 'Net bushels'), '50')
  await click(button(container, 'Save load'))
  const lostId = sentLoads[2]!.id
  // Full review: lost with signal, then retried with none. The first attempt may have committed, so the screen must keep
  // saying "may already be saved", never "most likely was not saved".
  Object.defineProperty(win.navigator, 'onLine', { configurable: true, get: () => false })
  await click(button(container, 'Retry load'))
  assert(sentLoads.at(-1)!.id === lostId && container.textContent?.includes('This load may already be saved') && !container.textContent?.includes('Tap Retry load when you have signal'), `An offline retry of a ticket that went out with signal must keep the may-be-saved wording: ${container.querySelector('.load-message')?.textContent}`)
  Object.defineProperty(win.navigator, 'onLine', { configurable: true, get: () => true })
  const refreshesBefore = lastSaved
  await click(button(container, 'Start a different ticket'))
  assert(openDialog()?.textContent?.includes('The last load may already be saved. Its weights and ticket number are cleared.'), 'Letting go of the ticket says what it clears.')
  await click(dialogButton('Start a different ticket'))
  assert((control(container, 'Net bushels') as HTMLInputElement).value === '' && (control(container, 'Gross weight') as HTMLInputElement).value === '' && lastSaved === refreshesBefore + 1, 'The let-go ticket is cleared, so one tap cannot save it twice, and the loads are read again.')
  loadMode = 'ok'
  await change(control(container, 'Net bushels'), '50')
  await click(button(container, 'Save load'))
  assert(Number(sentLoads.length) === 5 && sentLoads[4]!.id !== lostId, 'A different ticket gets a different id.')
  // Review of #68: a net that is not thousands-grouped is refused by name before anything is sent; a grouped one is read, asked
  // about against the contract, and sent as the number it reads as, with the weights typed off the ticket.
  for (const typed of ['1200,500', '45210,125']) {
    await change(control(container, 'Net bushels'), typed)
    await click(button(container, 'Save load'))
    const refusal = [...container.querySelectorAll('ul.load-problems li')].map((item) => item.textContent)
    assert(Number(sentLoads.length) === 5 && openDialog() === null && refusal.some((problem) => problem?.startsWith('A comma in net bushels is read only as a thousands mark')), `"${typed}" net bushels must be refused by name with nothing sent: ${JSON.stringify(refusal)} ${openDialog()?.textContent ?? ''}`)
  }
  await change(control(container, 'Gross weight'), '90,000')
  await change(control(container, 'Tare weight'), '31,000')
  await change(control(container, 'Net bushels'), '1,050.5')
  await click(button(container, 'Save load'))
  assert(openDialog()?.textContent?.includes('This load is 950.50 bu more than is left on the contract. Record anyway?'), `"1,050.5" is read as 1050.5 against the 100 bu left: ${openDialog()?.textContent}`)
  await click(dialogButton('Record anyway'))
  assert(Number(sentLoads.length) === 6 && sentLoads[5]!.draft.net_bushels === '1050.5' && sentLoads[5]!.draft.gross_lbs === '90000' && sentLoads[5]!.draft.tare_lbs === '31000', `The load is sent as the amounts it reads as: ${JSON.stringify(sentLoads[5]?.draft)}`)
  await act(async () => { root.render(createElement('div')); await flush() })

  // ---- Basis: a basis typed in cents is asked about before it is saved (C8), and the date is the farmer's.
  await act(async () => { root.render(createElement(MemoryRouter, null, createElement(Basis, { workspace, services, onSaved: async () => undefined }), createElement(ConfirmDialogHost))); await flush() })
  const basisForm = container.querySelector('form.basis-entry') as HTMLFormElement
  assert((control(basisForm, 'Crop') as HTMLSelectElement).value === 'corn_yellow', 'The crop starts on one this farm grows.')
  assert((control(basisForm, 'Basis') as HTMLInputElement).step === 'any' && !(control(basisForm, 'Basis') as HTMLInputElement).getAttribute('inputmode'), 'Basis takes a quarter cent and keeps a keyboard with a minus key.')
  await change(control(basisForm, 'Elevator'), 'Riverside Elevator')
  await change(control(basisForm, 'Basis'), '-35')
  await change(control(basisForm, 'Bid date'), '2026-09-30')
  await act(async () => { basisForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush() })
  assert(openDialog()?.textContent?.includes('Basis of -$35.00 per bushel?'), 'A basis that looks like cents is asked about.')
  await click(dialogButton('Go back'))
  assert(savedBids.length === 0 && (control(basisForm, 'Basis') as HTMLInputElement).value === '-35', 'Going back saves nothing and keeps what was typed.')
  await change(control(basisForm, 'Basis'), '-0.35')
  await act(async () => { basisForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush() })
  assert(Number(savedBids.length) === 1 && savedBids[0]!.basis === -0.35 && savedBids[0]!.bid_date === '2026-09-30', `A dollar basis saves with the date the farmer picked: ${JSON.stringify(savedBids[0])}`)
  assert((control(basisForm, 'Bid date') as HTMLInputElement).value !== '2026-09-30', 'After a save the date goes back to today, so the next bid is not back-dated.')
  const basisInput = control(basisForm, 'Basis') as HTMLInputElement
  assert(basisInput.getAttribute('aria-describedby') === 'basis-sign-hint' && !basisInput.closest('label')?.textContent?.includes('Under futures'), 'The sign hint describes the Basis box without being part of its name.')
  await act(async () => { root.render(createElement('div')); await flush() })

  // ---- Basis list: a quarter-cent basis is shown whole, and bids from every elevator are not drawn as one trend.
  const bids = [
    { id: uid(60), farm_id: fields.farm.id, elevator: 'Riverside Elevator', commodity_id: 'corn_yellow', bid_date: '2026-09-29', basis: -0.1275, cash_price: 4.1225, delivery_start: null, delivery_end: null, notes: null, feed_source: null, feed_report_id: null, feed_geography: null, created_at: stamp, updated_at: stamp },
    { id: uid(61), farm_id: fields.farm.id, elevator: 'Hilltop Grain', commodity_id: 'corn_yellow', bid_date: '2026-09-30', basis: -0.3, cash_price: null, delivery_start: null, delivery_end: null, notes: null, feed_source: null, feed_report_id: null, feed_geography: null, created_at: stamp, updated_at: stamp },
  ] as CashBid[]
  await act(async () => { root.render(createElement(MemoryRouter, null, createElement(Basis, { workspace: { ...workspace, cash_bids: bids }, services, onSaved: async () => undefined }), createElement(ConfirmDialogHost))); await flush() })
  assert(container.textContent?.includes('-$0.1275') && container.textContent.includes('Cash $4.1225'), 'A quarter-cent basis and cash price are not rounded to the cent.')
  assert(!container.querySelector('svg.basis-chart') && container.textContent?.includes('Latest bids from every elevator. Type an elevator to see its trend.'), 'With no elevator typed, the bids are listed, not drawn as one trend.')
  await change(control(container.querySelector('form.basis-entry') as HTMLElement, 'Elevator'), 'Riverside Elevator')
  assert(container.querySelector('svg.basis-chart'), 'One elevator typed, its trend is drawn.')
  await act(async () => { root.render(createElement('div')); await flush() })

  // ---- Sweep #26: with no elevator typed, the list is the farm's own bids. A day of USDA feed rows under market-location names
  // must not read as elevator bids or push yesterday's own bid out of the last eight.
  const feedRows = Array.from({ length: 9 }, (_, index) => ({ ...bids[1]!, id: uid(80 + index), elevator: `USDA location ${index + 1}`, bid_date: '2026-10-01', basis: -0.4, cash_price: 4.05, notes: '[USDA MARS 2850 · Iowa]', feed_source: 'usda_mars', feed_report_id: '2850', feed_geography: 'IA' })) as CashBid[]
  const ownBid = { ...bids[0]!, bid_date: '2026-09-30' }
  await act(async () => { root.render(createElement(MemoryRouter, null, createElement(Basis, { key: 'feed', workspace: { ...workspace, cash_bids: [ownBid, ...feedRows] }, services, onSaved: async () => undefined }), createElement(ConfirmDialogHost))); await flush() })
  const basisRows = container.querySelector('.basis-list')?.textContent ?? ''
  assert(basisRows.includes('Riverside Elevator') && !basisRows.includes('USDA location'), `The every-elevator list must keep the farm's own bid and leave out feed rows: ${basisRows}`)
  await act(async () => { root.render(createElement('div')); await flush() })

  // ---- Sweep #3: an older "Out" with no crop year, beside an "In" whose year was named, nets below zero in the unnamed bucket.
  // The bin card says that grain was taken out with no crop year; it never shows a minus badge.
  const binD = bin(15, 'Delta bin', 20_000)
  const namedIn: BinTransaction = { ...fill, id: uid(16), grain_bin_id: binD.id, bushels: 10_000, crop_year: 2025, source_kind: 'manual' }
  const unnamedOut: BinTransaction = { ...fill, id: uid(17), grain_bin_id: binD.id, direction: 'out', bushels: 2_000, crop_year: null, occurred_on: '2026-09-21', source_kind: 'manual' }
  const reconciling = { ...workspace, grain_bins: [binD], bin_transactions: [namedIn, unnamedOut] } as GrainWorkspace
  function ReconcilingBins() { return createElement(Bins, { workspace: reconciling, services, receipt: useSaveReceipt(null), onSaved: async () => undefined, onMovementSaved: async () => undefined, onReceipt: () => undefined, canManageFarm: true }) }
  await act(async () => { root.render(createElement(MemoryRouter, null, createElement(ReconcilingBins), createElement(ConfirmDialogHost))); await flush() })
  const badges = [...container.querySelectorAll('article.bin-card .commodity-badge')].map((item) => item.textContent ?? '')
  assert(badges.includes('2025 Yellow Corn · 10,000 bu') && badges.includes('Yellow Corn · 2,000 bu taken out with no crop year') && !badges.some((badge) => badge.includes('-2,000')), `An unnamed lot below zero must read as grain taken out, never as a minus badge: ${JSON.stringify(badges)}`)
  await act(async () => { root.render(createElement('div')); await flush() })

  // ---- Loads, second form: net bushels follow the crop, a repeated ticket is asked about, a voided
  // ticket copies into a new one, and an over-delivery the server refused is asked about next time.
  const cornCrop = fields.crop_assignments.find((assignment) => assignment.commodity_id === 'corn_yellow')!
  const soyCrop = fields.crop_assignments.find((assignment) => assignment.commodity_id === 'soybeans')!
  const loadRow = (n: number, patch: Partial<GrainLoad>): GrainLoad => ({ id: uid(n), farm_id: fields.farm.id, load_date: '2026-09-28', truck_equipment_id: null, truck_name: null, origin_kind: 'field', origin_grain_bin_id: null, origin_crop_assignment_id: cornCrop.id, destination_kind: 'buyer', sale_kind: 'sale', destination_buyer: 'Co-op', destination_grain_contract_id: null, destination_grain_bin_id: null, commodity_id: 'corn_yellow', crop_year: cornCrop.crop_year, gross_lbs: null, tare_lbs: null, net_bushels: 600, moisture_pct: null, ticket_number: 'T-1', photo_path: null, notes: null, effect_bin_out: false, effect_bin_in: false, effect_contract_delivery: false, effect_harvest: true, voided_at: null, void_reason: null, created_at: stamp, updated_at: stamp, ...patch })
  const voided = loadRow(71, { net_bushels: 400, ticket_number: 'T-9', effect_harvest: false, voided_at: stamp, void_reason: 'Wrong field' })
  const loadsWorkspace = { ...workspace, grain_loads: [loadRow(70, {}), voided] } as GrainWorkspace
  let refreshes = 0
  await act(async () => { root.render(createElement(MemoryRouter, null, createElement(LoadsTab, { workspace: loadsWorkspace, services, onSaved: async () => { refreshes += 1 } }), createElement(ConfirmDialogHost))); await flush() })
  assert(container.textContent?.includes('In the loads listed below: Yellow Corn'), 'The totals say they cover the listed loads only.')
  const radio = (text: string) => [...container.querySelectorAll('fieldset label')].find((label) => label.textContent?.includes(text))!.querySelector('input') as HTMLInputElement
  await click(radio('Off a field'))
  await change(control(container, 'Gross weight'), '80000')
  await change(control(container, 'Tare weight'), '30000')
  assert((control(container, 'Net bushels') as HTMLInputElement).value === '', 'No crop yet, so no figure.')
  const fieldCrop = () => control(container, 'Field crop', 'fieldset.load-origin label')
  await change(fieldCrop(), cornCrop.id)
  assert((control(container, 'Net bushels') as HTMLInputElement).value === '892.86', 'Weights typed before the crop are worked once the crop is picked.')
  await change(fieldCrop(), soyCrop.id)
  assert((control(container, 'Net bushels') as HTMLInputElement).value === '833.33' && container.textContent?.includes('Worked out from the scale weights at 60 lb/bu.'), `Switching to soybeans works the figure again at 60 lb/bu: ${(control(container, 'Net bushels') as HTMLInputElement).value}`)
  await change(fieldCrop(), cornCrop.id)
  await change(control(container, 'Net bushels'), '890')
  await change(fieldCrop(), soyCrop.id)
  assert((control(container, 'Net bushels') as HTMLInputElement).value === '890' && !container.textContent?.includes('Worked out from the scale weights'), 'A typed net is kept, and the hint does not vouch for it.')
  await change(fieldCrop(), cornCrop.id)
  // A repeated ticket number is asked about, and going back writes nothing (B14).
  await change(control(container, 'Buyer or elevator', 'fieldset.load-destination label'), 'Co-op')
  const classification = control(container, 'Classification', 'fieldset.load-destination label') as HTMLSelectElement
  assert([...classification.options].some((option) => option.value === 'sale') && [...classification.options].some((option) => option.value === 'delayed_pricing'), 'Buyer loads require a deliberate sold or delayed-pricing classification.')
  await change(classification, 'sale')
  await change(control(container, 'Ticket number', 'label'), 't-1')
  assert(container.textContent?.includes('Ticket t-1 was already saved on'), 'The repeated ticket is pointed out as it is typed.')
  const before = sentLoads.length
  await click(button(container, 'Save load'))
  assert(openDialog()?.textContent?.includes('Ticket t-1 is already entered'), 'Save asks about the repeated ticket first.')
  await click(dialogButton('Go back'))
  assert(sentLoads.length === before && openDialog() === null, 'Going back from a repeated ticket writes nothing.')
  // Copy to a new ticket asks before replacing a typed one, and copies what the voided ticket did (B19).
  await click(button(container, 'Copy to a new ticket'))
  assert(openDialog()?.textContent?.includes('Replace the ticket you are typing?'), 'A typed ticket is not replaced without asking.')
  await click(dialogButton('Replace it'))
  assert((control(container, 'Net bushels') as HTMLInputElement).value === '400' && (control(container, 'Ticket number', 'label') as HTMLInputElement).value === 'T-9', 'The voided ticket is copied into the form.')
  const harvestBox = [...container.querySelectorAll('fieldset.load-effects label')].find((label) => label.textContent?.includes('harvest'))!.querySelector('input') as HTMLInputElement
  assert(!harvestBox.checked, 'A record-only voided ticket copies as record-only.')
  await click(button(container, 'Save load'))
  const copied = sentLoads.at(-1)!
  assert(sentLoads.length === before + 1 && copied.id !== voided.id && copied.draft.net_bushels === '400' && copied.draft.ticket_number === 'T-9' && copied.draft.effect_harvest === false, `The copy saves as a new ticket with the copied values: ${JSON.stringify(copied)}`)
  // The server refuses an over-delivery this screen did not see; the next Save asks (finding 4).
  await click(radio('Out of a bin'))
  await change(control(container, 'Bin', 'fieldset.load-origin label'), binA.id)
  await click(radio('Against a contract'))
  await change(control(container, 'Contract', 'fieldset.load-destination label'), contract.id)
  await change(control(container, 'Net bushels'), '50.5')
  const deliveryBox = [...container.querySelectorAll('fieldset.load-effects label')].find((label) => label.textContent?.includes('delivered against'))!.querySelector('input') as HTMLInputElement
  if (!deliveryBox.checked) await click(deliveryBox)
  loadMode = 'refuse-over'
  const refreshesBeforeRefusal = refreshes
  await click(button(container, 'Save load'))
  assert(openDialog() === null && container.textContent?.includes('This load is more than what is left on the contract.') && refreshes === refreshesBeforeRefusal + 1, 'The refusal is named and the contracts are read again.')
  loadMode = 'ok'
  await click(button(container, 'Save load'))
  assert(openDialog()?.textContent?.includes('This load is more than is left on the contract. Record anyway?'), 'With a stale list, the next Save still asks about the over-delivery.')
  await click(dialogButton('Record anyway'))
  // Sweep #27: both halves of the message give the saved figure the same way (en-US, two decimals), not "50.50" then "50.5".
  assert(sentLoads.at(-1)!.draft.allow_overdelivery === true && container.textContent?.includes('Load saved: 50.50 bu of Yellow Corn, 2026 crop. It recorded 50.50 bu delivered against Riverside Elevator (2026).'), `Record anyway sends the confirmation, and the saved message is in the past tense with one figure: ${container.querySelector('.load-message')?.textContent}`)
  // Full review: a bin whose grain has no crop year (older movements) shows bushels but names no lot. Adding an "In" for that
  // grain would count it twice, so neither the form nor the validation ever suggests one; they say to name the year instead.
  const binC = bin(13, 'Charlie bin', 20_000)
  const undated: BinTransaction = { ...fill, id: uid(14), grain_bin_id: binC.id, crop_year: null, bushels: 3_000, source_kind: 'manual' }
  const undatedWorkspace = { ...workspace, grain_bins: [...workspace.grain_bins, binC], bin_transactions: [...workspace.bin_transactions, undated] } as GrainWorkspace
  const undatedProblems = validateGrainLoad({ ...baseDraft, origin_kind: 'bin', origin_crop_assignment_id: '', origin_grain_bin_id: binC.id, net_bushels: '100' }, undatedWorkspace, [])
  assert(undatedProblems.includes(BIN_UNDATED_GRAIN) && !undatedProblems.some((problem) => problem.includes('add an "In"')), `A bin holding only undated grain must ask for its crop year, never a second "In": ${JSON.stringify(undatedProblems)}`)
  const emptyProblems = validateGrainLoad({ ...baseDraft, origin_kind: 'bin', origin_crop_assignment_id: '', origin_grain_bin_id: binB.id, net_bushels: '100' }, undatedWorkspace, [])
  assert(emptyProblems.some((problem) => problem.includes('add an "In"')), 'A bin showing no grain at all may still be told to add an "In".')
  await act(async () => { root.render(createElement(MemoryRouter, null, createElement(LoadsTab, { key: 'undated', workspace: undatedWorkspace, services, onSaved: async () => undefined, canManageFarm: true }), createElement(ConfirmDialogHost))); await flush() })
  await change(control(container, 'Bin', 'fieldset.load-origin label'), binC.id)
  const lotLines = [...container.querySelectorAll('.load-lot')].map((item) => item.textContent ?? '').join(' | ')
  assert(lotLines.includes('This bin’s 3,000 bu have no crop year yet. Name it under “Which crop year were these?” on Bins & basis.') && !lotLines.includes('add an “In”'), `The load form must send undated grain to the crop-year list, not to a second "In": ${lotLines}`)
  // Full review: a comma is a thousands separator only. "892,86" (a decimal comma) is refused, never read as 89,286.
  await change(control(container, 'Net bushels'), '1,250')
  assert((control(container, 'Net bushels') as HTMLInputElement).value === '1,250' && container.textContent?.includes('1,250 bu'), 'A thousands comma stays as typed in the box and is read as 1,250 bu.')
  await change(control(container, 'Net bushels'), '892,86')
  assert((control(container, 'Net bushels') as HTMLInputElement).value === '892,86', 'A decimal comma is kept as typed, so it can be refused.')
  await click(button(container, 'Save load'))
  assert([...container.querySelectorAll('ul.load-problems li')].some((item) => item.textContent?.startsWith('A comma in net bushels is read only as a thousands mark')) && control(container, 'Net bushels').getAttribute('aria-invalid') === 'true', 'A decimal comma is named, and the Net bushels box is marked.')
  // Sweep #5/#31: a net the column would round is refused on the screen, so the server is never sent a figure it judges
  // differently (over-delivery) or stores differently (a retried ticket refused as "different details").
  const sentBeforeThreeDecimals = sentLoads.length
  await change(control(container, 'Net bushels'), '500.005')
  await click(button(container, 'Save load'))
  assert([...container.querySelectorAll('ul.load-problems li')].some((item) => item.textContent === 'Net bushels can have at most 2 decimals.') && sentLoads.length === sentBeforeThreeDecimals && openDialog() === null, 'A three-decimal net is refused before any question or write.')

  // ---- Sweep #24: 100.1 + 200.2 delivered on a 300.3 bu contract is float noise short of 300.3. The contract is delivered
  // in full: it is not listed as open with "0.00 bu left", and typing its buyer offers no shortcut onto it.
  const exactFill: GrainContract = { ...contract, id: uid(30), buyer: 'Hilltop Grain', bushels: 300.3 }
  const exactWorkspace = { ...workspace, grain_contracts: [contract, exactFill], grain_contract_deliveries: [...workspace.grain_contract_deliveries, { id: uid(31), farm_id: fields.farm.id, grain_contract_id: exactFill.id, bushels: 100.1, delivered_on: '2026-09-26', note: null, created_at: stamp }, { id: uid(32), farm_id: fields.farm.id, grain_contract_id: exactFill.id, bushels: 200.2, delivered_on: '2026-09-27', note: null, created_at: stamp }] } as GrainWorkspace
  await act(async () => { root.render(createElement(MemoryRouter, null, createElement(LoadsTab, { key: 'exact-fill', workspace: exactWorkspace, services, onSaved: async () => undefined }), createElement(ConfirmDialogHost))); await flush() })
  await change(control(container, 'Bin', 'fieldset.load-origin label'), binA.id)
  const hasShortcut = (buyer: string) => [...container.querySelectorAll('button')].some((item) => item.textContent?.startsWith(`Apply to the ${buyer}`))
  await change(control(container, 'Buyer or elevator', 'fieldset.load-destination label'), 'Riverside Elevator')
  assert(hasShortcut('Riverside Elevator'), 'Test setup: an open contract with the typed buyer is offered as a shortcut.')
  await change(control(container, 'Buyer or elevator', 'fieldset.load-destination label'), 'Hilltop Grain')
  assert(!hasShortcut('Hilltop Grain'), 'A contract delivered in full in decimals is not offered as the shortcut for its buyer.')
  await click([...container.querySelectorAll('fieldset.load-destination label')].find((label) => label.textContent?.includes('Against a contract'))!.querySelector('input') as HTMLInputElement)
  const exactSelect = control(container, 'Contract', 'fieldset.load-destination label') as HTMLSelectElement
  const exactOptions = [...exactSelect.options].map((option) => option.textContent)
  const openContractIndex = exactOptions.indexOf('Riverside Elevator · 2026 · 100 bu left of 1,000'); const fullContractIndex = exactOptions.indexOf('Hilltop Grain · 2026 · delivered in full')
  assert(openContractIndex >= 0 && fullContractIndex > openContractIndex, `The decimal contract reads "delivered in full" and sorts after the open one: ${exactOptions.join(' | ')}`)
  await change(exactSelect, exactFill.id)
  assert(container.textContent?.includes('This contract is delivered in full. Saving will ask before recording more.'), 'The chosen decimal contract says it is delivered in full, not "0.00 bu left".')

  // ---- Codex review: a new load and a new cash bid are dated, and capped, by the farm's calendar day, as deliveries and
  // the alert sweep are. The farthest-ahead zone and one 25 hours behind it: one is always on another day from this device.
  const zones = ['Pacific/Kiritimati', 'Pacific/Pago_Pago']
  assert(zones.some((zone) => farmCalendarDate(new Date(), zone) !== farmCalendarDate(new Date(), null)), 'Test setup: one farm must sit on another calendar day from this device.')
  for (const zone of zones) {
    const zoned = { ...workspace, fields: { ...fields, farm: { ...fields.farm, time_zone: zone } } } as GrainWorkspace
    await act(async () => { root.render(createElement(MemoryRouter, null, createElement(LoadsTab, { key: `load-${zone}`, workspace: zoned, services, onSaved: async () => undefined }), createElement(ConfirmDialogHost))); await flush() })
    const hauled = control(container, 'Date hauled') as HTMLInputElement; const loadDay = farmCalendarDate(new Date(), zone)
    assert(hauled.value === loadDay && hauled.getAttribute('max') === loadDay, `${zone}: a new load must be dated and capped at the farm's day ${loadDay}, got ${hauled.value} / ${hauled.getAttribute('max')}.`)
    await act(async () => { root.render(createElement(MemoryRouter, null, createElement(Basis, { key: `bid-${zone}`, workspace: zoned, services, onSaved: async () => undefined }), createElement(ConfirmDialogHost))); await flush() })
    const bidDay = control(container, 'Bid date') as HTMLInputElement; const farmDay = farmCalendarDate(new Date(), zone)
    assert(bidDay.value === farmDay && bidDay.getAttribute('max') === farmDay, `${zone}: a new cash bid must be dated and capped at the farm's day ${farmDay}, got ${bidDay.value} / ${bidDay.getAttribute('max')}.`)
  }

} finally {
  await act(async () => { root.unmount() }); container.remove(); win.close()
}
console.log('Grain bins and loads usability regression passed')
