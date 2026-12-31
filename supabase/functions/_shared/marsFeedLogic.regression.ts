import { MARS_COMMODITY_MAP, fnv1a64Hex, marketDateFor, marsDate, marsReportUrl, parseMarsReport } from './marsFeedLogic'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

const reportId = '2850'
const row = (overrides: Record<string, unknown> = {}) => ({
  report_date: '07/15/2026',
  published_date: '07/15/2026 16:05:00',
  market_location_name: 'Cedar Rapids',
  commodity: 'Corn',
  class: 'Yellow',
  grade: 'US 2',
  basis: '-0.35',
  price: '4.12',
  delivery_start: '2026-07-15',
  delivery_end: '2026-07-31',
  ...overrides,
})

// 1. The results wrapper and a bare array both parse; anything else is an unrecognized shape with no rows.
const wrapped = parseMarsReport({ results: [row()] }, { reportId })
assert(wrapped.shape === 'results' && wrapped.rowCount === 1 && wrapped.observations.length === 1 && wrapped.skipped.length === 0, 'The results wrapper must parse one row.')
const bare = parseMarsReport([row()], { reportId })
assert(bare.shape === 'array' && bare.observations.length === 1, 'A bare array must parse one row.')
const odd = parseMarsReport({ report: 'nothing here' }, { reportId })
assert(odd.shape === 'unrecognized' && odd.rowCount === 0 && odd.observations.length === 0, 'An unrecognized body yields no rows and says so.')

// 2. The observation the fan-out receives: dates normalized, numbers finite, the whitelist applied, the note carrying nothing extra.
const one = wrapped.observations[0]!
assert(one.bid_date === '2026-07-15' && one.elevator === 'Cedar Rapids' && one.commodity_id === 'corn_yellow' && one.basis === -0.35 && one.cash_price === 4.12 && one.delivery_start === '2026-07-15' && one.delivery_end === '2026-07-31' && one.source_note === null, `The parsed observation is wrong: ${JSON.stringify(one)}`)
assert(wrapped.reportDate === '2026-07-15', 'The report date is the newest bid date seen.')
assert(one.observation_key === '2850|~~~Yellow~US 2~~~~~~~~~|2026-07-15|Cedar Rapids|corn_yellow|2026-07-15|2026-07-31|', `The key is the documented identity: ${one.observation_key}`)
assert(wrapped.columns.join(',') === 'basis,class,commodity,delivery_end,delivery_start,grade,market_location_name,price,published_date,report_date', `Columns seen are reported sorted: ${wrapped.columns.join(',')}`)

// 3. Skip reasons, one per rule. Nothing is guessed.
const reasons = (overrides: Record<string, unknown>) => parseMarsReport([row(overrides)], { reportId }).skipped.map((skip) => skip.reason)
assert(reasons({ report_date: undefined, published_date: undefined }).join() === 'missing_date', 'No date means skip.')
assert(reasons({ report_date: 'July 15', published_date: undefined }).join() === 'missing_date', 'An unrecognized date form means skip, not a parse guess.')
assert(reasons({ market_location_name: '  ' }).join() === 'missing_location', 'A blank location means skip.')
assert(reasons({ commodity: 'Oats' }).join() === 'commodity_not_whitelisted', 'A commodity off the whitelist means skip.')
assert(reasons({ commodity: 'constructor' }).join() === 'commodity_not_whitelisted', 'Only named commodities can be imported.')
assert(reasons({ basis_unit: 'cents/bu' }).join() === 'unsupported_unit', 'A small cent amount is not a basis in dollars.')
assert(reasons({ class: 'White' }).join() === 'commodity_not_whitelisted', 'White corn must not be recorded as yellow corn.')
assert(reasons({ conventional: false }).join() === 'specialty_bid', 'An explicit false cannot qualify as conventional grain.')
assert(reasons({ 'sale Type': false }).join() === 'not_bid', 'Reject a malformed sale type rather than treating it as an omitted field.')
assert(reasons({ class: 'Non-GMO Yellow' }).join() === 'commodity_not_whitelisted', 'A specialty corn bid is not a conventional yellow bid.')
assert(reasons({ price_unit: 'CWT' }).join() === 'unsupported_unit', 'Per-hundredweight prices are not per-bushel prices.')
assert(reasons({ basis_min: -35, basis_max: 35 }).join() === 'basis_implausible', 'A single bid must not mask impossible range endpoints.')
assert(reasons({ price_min: 'bad' }).join() === 'price_malformed', 'A cash price cannot hide invalid range data.')
assert(parseMarsReport([row({ price_min: 4, price_max: 4.20 })], { reportId }).observations[0]?.cash_price === 4.12, 'Keep the reported price when a valid range is also present.')
const aliases = parseMarsReport([row({ price: 4, cash_price: 6 })], { reportId }).observations[0]
assert(aliases?.cash_price === 4 && aliases.source_note === null, 'Alternate price columns must not become a range.')
assert(reasons({ basis: undefined, basis_min: -35, basis_max: 35 }).join() === 'basis_implausible', 'A midpoint must not hide implausible basis endpoints.')
assert(reasons({ price: undefined, price_min: -2, price_max: 10 }).join() === 'price_implausible', 'A midpoint must not hide an impossible price.')
assert(reasons({ class: 'Yellow', price_unit: 'BU', basis: undefined, basis_min: -3, basis_max: 3, price: undefined, price_min: 0, price_max: 50 }).length === 0, 'Valid per-bushel endpoints must survive the range checks.')
assert(reasons({ commodity: undefined }).join() === 'missing_commodity', 'No commodity means skip.')
assert(reasons({ basis: undefined }).join() === 'missing_basis', 'No basis means skip.')
assert(reasons({ basis: 'n/a' }).join() === 'basis_malformed', 'A non-numeric basis means skip.')
assert(reasons({ basis: '-35' }).join() === 'basis_implausible', 'A basis outside plausible dollars is skipped rather than reinterpreted as cents.')
assert(reasons({ price: 'bid' }).join() === 'price_malformed', 'A non-numeric price means skip.')
assert(reasons({ price: '412' }).join() === 'price_implausible', 'A price outside plausible dollars means skip.')
assert(reasons({ delivery_end: 'soon' }).join() === 'delivery_malformed', 'A malformed delivery date means skip.')
assert(reasons({ delivery_start: '2026-08-01', delivery_end: '2026-07-31' }).join() === 'delivery_order', 'A delivery window ending before it starts means skip.')
assert(parseMarsReport([row(), row()], { reportId }).skipped.map((skip) => skip.reason).join() === 'duplicate_key', 'Two rows with one identity keep the first and skip the second.')
assert(parseMarsReport([row(), 'not a row', null], { reportId }).rowCount === 1, 'Non-object rows are not rows.')

// 4. Optional fields: a missing price is a basis-only observation; a stated range is kept as its midpoint with the range in the note.
const basisOnly = parseMarsReport([row({ price: undefined })], { reportId }).observations[0]!
assert(basisOnly.cash_price === null && basisOnly.source_note === null, 'A missing price is null, not zero.')
const ranged = parseMarsReport([row({ basis: undefined, basis_min: '-0.40', basis_max: '-0.30', price: undefined, price_min: 4.05, price_max: 4.15, delivery_period: 'Harvest' })], { reportId }).observations[0]!
assert(ranged.basis === -0.35 && ranged.cash_price === 4.1 && ranged.source_note === 'basis range -0.4 to -0.3; price range 4.05 to 4.15; delivery Harvest', `A range is kept as its midpoint with the range recorded: ${JSON.stringify(ranged)}`)
const equalRange = parseMarsReport([row({ basis: undefined, basis_min: '-0.30', basis_max: '-0.30' })], { reportId }).observations[0]!
assert(equalRange.basis === -0.3 && equalRange.source_note === null, 'An equal range is the value itself.')
const soybeans = parseMarsReport([row({ commodity: 'SOYBEANS' })], { reportId }).observations[0]!
assert(soybeans.commodity_id === 'soybeans' && MARS_COMMODITY_MAP['soft red winter wheat'] === 'wheat', 'The whitelist is case-insensitive and names the three Farm Rx commodities.')

// The public Report Detail export mixes spaces and underscores. Its basis is cents per bushel.
assert(marsReportUrl('3192', '2027-01-02') === 'https://marsapi.ams.usda.gov/services/v3.1/reports/3192/Report%20Detail?q=report_begin_date=12/27/2026:01/02/2027', 'Fetch a bounded week of bid details across the year boundary.')
const detail = {
  slug_id: '3192', report_date: '12/30/2026', market_location_name: 'Grain - Illinois',
  trade_loc: 'Little Egypt', delivery_point: 'Country Elevators', commodity: 'Corn', class: 'Yellow',
  'sale Type': 'Bid', basis_unit: '¢/Bu', 'basis Min': '-40', 'basis Max': '17',
  price_unit: '$ Per Bushel', 'price Min': '4.04', 'price Max': '4.61', avg_price: '4.2425',
}
const forward = parseMarsReport([{
  ...detail, current: 'No', delivery_start: '2027-01-01', delivery_end: '2027-01-01',
  'basis Min': '-30', 'basis Max': '24', 'price Min': '4.14', 'price Max': '4.68', avg_price: '4.3000',
}], { reportId: '3192' }).observations[0]
assert(forward?.delivery_start === '2027-01-01' && forward.delivery_end === '2027-01-01' && forward.cash_price === 4.30 && forward.basis === -0.03, 'The Dec 30 Illinois report lists a January bid separately from spot delivery.')
const details = parseMarsReport({ results: [
  detail,
  { ...detail, delivery_point: 'Terminal Elevators' },
  { ...detail, trade_loc: 'Southwest', 'basis Min': '-1', 'basis Max': '3' },
  { ...detail, report_date: '12/29/2026' },
  { ...detail, slug_id: '2850', report_date: '12/31/2026' },
  { ...detail, report_date: '01/01/2027' },
  { ...detail, current: 'No' },
  { ...detail, delivery_point: ' ' },
  { ...detail, basis_unit: null },
  { ...detail, 'sale Type': 'Trade' },
  { ...detail, conventional: 'Organic' },
  { ...detail, 'basis Max': '301' },
] }, { reportId: '3192', marketDate: '2026-12-30' })
const rejectedDay = parseMarsReport([{ ...detail, report_date: '12/29/2026' }, { ...detail, 'sale Type': 'Trade' }], { reportId: '3192' })
assert(rejectedDay.reportDate === '2026-12-30' && rejectedDay.observations.length === 0, 'A prior bid cannot turn an unusable latest report into a successful import.')
const spot = details.observations[0]!
assert(spot?.elevator === 'Little Egypt · Country Elevators' && spot.basis === -0.115 && spot.cash_price === 4.2425 && spot.source_note === 'basis range -0.4 to 0.17', 'Preserve the trade area and published average, converting both basis endpoints to dollars before taking the midpoint.')
assert(details.observations.length === 3 && details.observations[2]?.basis === 0.01, 'Small amounts are cents too. Areas and delivery points must not collapse into one statewide bid.')
assert(details.skipped.sort((a, b) => a.index - b.index).map(s => s.reason).join() === 'earlier_report,wrong_report,future_report,delivery_missing,missing_delivery_point,missing_basis_unit,not_bid,specialty_bid,basis_implausible', 'Do not import historical, mismatched or implausible rows.')

// 5. The key is deterministic, order-independent, and bounded.
const first = parseMarsReport([row(), row({ market_location_name: 'Ames' })], { reportId }).observations.map((item) => item.observation_key)
const second = parseMarsReport([row({ market_location_name: 'Ames' }), row()], { reportId }).observations.map((item) => item.observation_key)
assert(first.sort().join() === second.sort().join(), 'The same rows in another order produce the same keys.')
const longLocation = 'x'.repeat(190)
const long = parseMarsReport([row({ market_location_name: longLocation })], { reportId }).observations[0]!
assert(long.observation_key.startsWith('2850|fnv1a64:') && long.observation_key.length <= 200, 'A long identity is hashed under the report id and stays within 200 characters.')
assert(long.observation_key === parseMarsReport([row({ market_location_name: longLocation })], { reportId }).observations[0]!.observation_key, 'The hashed key is deterministic.')
assert(fnv1a64Hex('') === 'cbf29ce484222325' && fnv1a64Hex('a') === 'af63dc4c8601ec8c', 'FNV-1a 64 matches its published test vectors.')

// 6. Dates and the market day.
assert(marsDate('2026-02-29') === null && marsDate('02/28/2026') === '2026-02-28' && marsDate('2026-07-15T16:05:00Z') === '2026-07-15' && marsDate(20260715) === null, 'Date parsing rejects impossible dates and non-strings.')
assert(marketDateFor(new Date('2026-09-01T00:30:00Z')) === '2026-08-31' && marketDateFor(new Date('2026-09-01T00:30:00Z'), 'Asia/Tokyo') === '2026-09-01', 'The market day is the farm zone\'s day.')

console.log('MARS feed logic regressions passed (shapes, whitelist, skips, ranges, keys, dates).')
