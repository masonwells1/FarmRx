import assert from 'node:assert/strict'
import { manualCashBidsForDelivery, normalizeBidDelivery, todayCashBid, todayMarketingChoices } from './todayMarketing'
import type { CashBid, GrainWorkspace, ProductionEstimate } from './grain'
import type { BudgetCostLine, CropBudget, ProfitabilityData } from './profitability'

const farm = '00000000-0000-4000-8000-000000000001'
const stamp = '2026-12-29T12:00:00Z'
const scope = (commodity: string, year: number) => ({ farm_id: farm, commodity_id: commodity, crop_year: year, operating_entity_id: null, enterprise_label: null })
const estimate = (commodity: string, year: number): ProductionEstimate => ({ ...scope(commodity, year), id: `${commodity}-${year}`, planted_acres: 1000, aph_yield: 200, expected_bushels: 200000, actual_bushels: null, drives_math: 'projected', notes: null, created_at: stamp, updated_at: stamp })
const budget = (commodity: string, year: number): CropBudget => ({ ...scope(commodity, year), id: `budget-${commodity}-${year}`, name: `${commodity} ${year}`, expected_yield_per_acre: 200, expected_price_per_bushel: 4.9, marketing_active: true, profit_goal_per_acre: 50, delivery_cost_per_bushel: 0.15, rp_coverage_pct: null, rp_aph_yield: null, rp_projected_price: null, rp_premium_per_acre: null, copied_from_budget_id: null, created_at: stamp, updated_at: stamp })
const bid = (commodity: string, id: string, date: string, cash_price: number | null, feed_source: string | null = null): CashBid => ({ ...scope(commodity, 2027), id, elevator: 'Home elevator', bid_date: date, basis: -0.2, cash_price, delivery_start: null, delivery_end: null, notes: null, feed_source, feed_report_id: null, feed_geography: null, created_at: stamp, updated_at: stamp })

const costs = ['corn_yellow', 'soybeans'].map((commodity): BudgetCostLine => ({ id: `cost-${commodity}`, budget_id: `budget-${commodity}-2027`, category: 'custom', name: 'All crop costs', amount_per_acre: 900, created_at: stamp, updated_at: stamp }))
const profitability: ProfitabilityData = { budgets: [budget('corn_yellow', 2027), budget('soybeans', 2027)], cost_lines: costs, matrix_steps: [], allocations: [] }
const farmRow = { id: farm, name: 'Test farm', time_zone: 'America/Chicago', share_with_rep: false, created_by: farm, created_at: stamp, updated_at: stamp }
const grain = { fields: { farm: farmRow, commodities: [{ id: 'corn_yellow', name: 'Yellow corn', crop_family: 'corn' }, { id: 'soybeans', name: 'Soybeans', crop_family: 'soybeans' }], entities: [], crop_assignments: [] }, production_estimates: [estimate('corn_yellow', 2026), estimate('corn_yellow', 2027), estimate('soybeans', 2027)], cash_bids: [bid('corn_yellow', 'past-cash', '2027-10-15', 4.75), bid('corn_yellow', 'basis-only', '2027-10-28', null), bid('corn_yellow', 'future-cash', '2028-01-15', 5.2), bid('soybeans', 'other-crop', '2027-10-29', 6), bid('corn_yellow', 'mars', '2027-10-30', 5.9, 'usda_mars')] } as unknown as GrainWorkspace
const choices = todayMarketingChoices(grain, profitability, 'corn_yellow-2026')
assert.deepEqual(choices.map(choice => choice.label), ['Yellow corn 2027', 'Soybeans 2027'], 'A corn estimate without an active 2026 budget still gets the available current marketing crops.')
assert.equal(todayCashBid(grain, choices[0]!.scope, '2027-10-30')?.id, 'past-cash', 'Use the newest dated, eligible cash price. Ignore future cash, basis-only, another commodity, and USDA feed quotes.')
const freshOctober = { ...bid('corn_yellow', 'oct-current', '2027-10-25', 5.1), delivery_start: '2027-10-01', delivery_end: '2027-10-31' }
const freshNovember = { ...bid('corn_yellow', 'nov-current', '2027-10-25', 5.25), delivery_start: '2027-11-01', delivery_end: '2027-11-30' }
const staleOctober = { ...bid('corn_yellow', 'oct-old', '2027-10-20', 5.4), delivery_start: '2027-10-01', delivery_end: '2027-10-31' }
const quoteWorkspace = { ...grain, cash_bids: [freshOctober, freshNovember, staleOctober, ...grain.cash_bids] } as GrainWorkspace
const quotes = manualCashBidsForDelivery(quoteWorkspace, choices[0]!.scope, '2027-10-25', new Date('2027-10-25T18:00:00Z'), '2027-10')
assert.deepEqual(quotes.map(row => [row.bid.id, row.fresh, row.matchesDelivery]), [
  ['oct-current', true, true], ['nov-current', true, false], ['oct-old', false, true], ['past-cash', false, true],
], 'Keep manual quote alternatives visible, match the planned month, and mark old quotes non-actionable.')
assert.equal(normalizeBidDelivery({ ...freshOctober, delivery_end: null }).delivery_end, '2027-10-01')
const endOnly = { ...freshNovember, delivery_start: null }
for (const month of ['2027-10', '2027-11']) {
  const quote = manualCashBidsForDelivery({ ...grain, cash_bids: [endOnly] }, choices[0]!.scope,
    '2027-10-25', new Date('2027-10-25T18:00:00Z'), month)[0]!
  assert.equal(quote.matchesDelivery, month === '2027-11', 'A lone end date covers only that day, not every month from the bid date.')
  assert.equal(quote.deliveryMonth, '2027-11')
  assert.equal(quote.bid.delivery_start, '2027-11-30', 'The comparison must label the bid as November delivery, not October spot.')
}
assert.equal(endOnly.delivery_start, null, 'Reading a quote must not change the saved bid.')
const longWindow = { ...freshOctober, delivery_start: '2027-09-01', delivery_end: '2027-11-30' }
assert.equal(manualCashBidsForDelivery({ ...grain, cash_bids: [longWindow] }, choices[0]!.scope,
  '2027-10-25', new Date('2027-10-25T18:00:00Z'), '2027-10')[0]?.deliveryMonth, '2027-10', 'Show the matching month within the window.')
assert.equal(todayMarketingChoices({ ...grain, fields: { ...grain.fields, farm: { ...farmRow, id: 'another-farm' } } }, profitability, 'missing').length, 0, 'Never match another farm’s budget.')
console.log('Today marketing summary crop selection and bid regressions passed.')
