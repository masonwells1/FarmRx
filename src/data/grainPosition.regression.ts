import { marketingPlanRows } from './grainMarketingPlan'
import { amendPreview, priceLots, readHistory } from './grainAmendments'
import assert from 'node:assert/strict'
import type { CashBid, GrainContract, GrainWorkspace } from './grain'
import { calculateGrainPosition, finalCashPrice } from './grainPosition'
import { cropYearBids, latestBasis } from './basisMath'

const farm = '00000000-0000-4000-8000-000000000001'
const base: GrainContract = { id: 'c1', farm_id: farm, crop_year: 2026, commodity_id: 'corn_yellow', operating_entity_id: null, enterprise_label: null, contract_type: 'hta', buyer: 'Elevator', bushels: 10000, futures_price: null, basis: null, cash_price: null, delivery_start: null, delivery_end: null, contract_number: null, premium_cents_per_bu: 0, notes: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }
const near = (actual: number | null, expected: number, message: string) => assert.ok(actual !== null && Math.abs(actual - expected) < 1e-9, `${message}: expected ${expected}, got ${actual}`)

// A finished HTA exactly as finalize_contract_price_leg stores it: cash_price already includes the premium.
// $5.00 futures - $0.30 basis + 10¢ premium = $4.80, never $4.90.
const finishedHta = { ...base, futures_price: 5, basis: -0.3, premium_cents_per_bu: 10, cash_price: 4.8 }
near(finalCashPrice(finishedHta), 4.8, 'A finished HTA counts its premium once')
near(finalCashPrice({ ...finishedHta, contract_type: 'basis' }), 4.8, 'A finished basis contract counts its premium once')
near(calculateGrainPosition(10000, [finishedHta], 0, null).finalRevenue, 48000, 'Revenue on 10,000 bu is $48,000, not $49,000')
assert.equal(finalCashPrice({ ...base, futures_price: 5 }), null, 'An HTA with basis open is not fully priced')
assert.equal(finalCashPrice({ ...base, contract_type: 'basis', basis: -0.3 }), null, 'A basis contract with futures open is not fully priced')
// A cash or purchase (forward cash) contract's cash price is the elevator's price; the premium is on top of it.
near(finalCashPrice({ ...base, contract_type: 'forward_cash', cash_price: 4.5, premium_cents_per_bu: 5 }), 4.55, 'A forward cash contract adds its premium to the cash price')
near(finalCashPrice({ ...base, contract_type: 'cash_spot', cash_price: 4.5 }), 4.5, 'A spot sale is its cash price')

// All grain under basis contracts with futures open: nothing is fully priced and nothing is outside a contract.
const allBasis = calculateGrainPosition(10000, [{ ...base, contract_type: 'basis', basis: -0.3 }], 0, null)
assert.equal(allBasis.finalBushels, 0, 'Nothing is fully priced')
assert.equal(allBasis.partiallyPricedBushels, 10000, 'Every bushel is partly priced')
assert.equal(allBasis.outrightOpen, 0, 'No bushels are outside a contract')

// Price some, roll the remaining futures, then price the rest. The first piece never moves.
const original = { ...base, futures_price: 5, futures_month: '2026-12-01', premium_cents_per_bu: 10, marketing_history: [] }
const piece = { id:'piece', kind:'price' as const, bushels: 2000, value: -0.3, reason:'first allocation' }
const floor: GrainContract = { ...base, contract_type:'forward_cash', marketing_type:'minimum_price', minimum_price:3.75, marketing_history:[] }
assert.throws(() => amendPreview(floor,{...piece,value:3.50},'practice',floor.updated_at), /contract minimum/)
const atFloor = amendPreview({ ...floor, premium_cents_per_bu:10 },{ ...piece, value:3.65, bushels:10000 },'practice',floor.updated_at)
assert.equal(priceLots(atFloor).average, 3.75)
assert.throws(() => amendPreview(atFloor,{kind:'correct',id:'correction',reason:'price',crop_year:2026,value:3.64},'practice',floor.updated_at), /contract minimum/)
const first = amendPreview(original, piece, 'practice', original.updated_at)
assert.equal(priceLots(first).remaining, 8000)
assert.equal(amendPreview(first, piece, 'practice', original.updated_at), first)
assert.throws(() => amendPreview(first, { ...piece, bushels: 500 }, 'practice', original.updated_at))
assert.throws(() => amendPreview(first, { ...piece, id:'excess', bushels: 8000.01 }, 'practice', original.updated_at))
const partial = calculateGrainPosition(12000, [first], -0.25, 4)
assert.deepEqual([partial.finalBushels, partial.partiallyPricedBushels, partial.outrightOpen, partial.finalRevenue], [2000,8000,2000,9600])
const direct = [{ sale_date:'2026-10-13', bushels:1000, settledBushels:500, grossCents:240000 }]
const withLoad = calculateGrainPosition(12000, [first], -0.25, 4, direct)
assert.deepEqual([withLoad.finalBushels,withLoad.outrightOpen,withLoad.awaitingSettlement,withLoad.finalRevenue], [2500,1000,500,12000])
const october = marketingPlanRows(2026,12000,[],[{ ...first, sale_date:'2026-10-03' }],direct)
assert.equal(october.pricedRevenue,12000)
assert.equal(october.rows.find(row => row.targetMonth === '2026-10-01')?.actualBushels,11000)
assert.equal(october.rows.find(row => row.targetMonth === '2026-10-01')?.pricedRevenue,12000)
const moved = amendPreview(first, { id:'year', kind:'correct', crop_year:2025, sale_date:'2026-03-11', value:null, reason:'old crop' }, 'practice', original.updated_at)
assert.equal(moved.sale_date,'2026-03-11')
assert.deepEqual(calculateGrainPosition(12000, [moved], -0.25, 4).finalBushels, 2000)
assert.throws(() => amendPreview(moved, { ...piece, id:'excess', bushels:8001 }, 'practice', original.updated_at))
const rolled = amendPreview(first, { id:'roll', kind:'roll', month:'2027-03-01', spread:0.15, fee_cents:4500, reason:'roll' }, 'practice', original.updated_at)
const priced = amendPreview(rolled,{ ...piece, id:'last', value:-0.25, bushels:8000 }, 'practice', original.updated_at)
assert.equal(finalCashPrice(priced), 4.96)
assert.equal(calculateGrainPosition(10000, [priced], -0.5, 4).finalRevenue, 49600)
const mixed = calculateGrainPosition(10000,[priced],0,null,[],new Map([[priced.id,{ wetBushels:3000, grossCents:1350000 }]]))
assert.equal(mixed.finalRevenue,48500) // $13,500 settled plus the final 7,000 bushels at $5
assert.equal(mixed.finalBushels,10000)
assert.equal(priced.fee_cents, 4500)
assert.equal(readHistory(priced.marketing_history)?.length, 3)
assert.throws(() => readHistory([{request:piece,price:'bad'}]))
const correction = amendPreview(priced,{ id:'correct', kind:'correct', reason:'revised statement', crop_year:2025, value:4.75 }, 'practice', original.updated_at)
assert.equal(correction.crop_year, 2025)
near(finalCashPrice(correction), 4.85, 'Corrected base price counts premium once')
assert.equal(correction.marketing_history?.length, 4)

// Bids are matched to the crop year they can speak for.
const bid = (id: string, bidDate: string, basis: number, deliveryStart: string | null = null, deliveryEnd: string | null = null): CashBid => ({ id, farm_id: farm, elevator: 'Elevator', commodity_id: 'corn_yellow', bid_date: bidDate, basis, cash_price: null, delivery_start: deliveryStart, delivery_end: deliveryEnd, notes: null, feed_source: null, feed_report_id: null, feed_geography: null, created_at: `${bidDate}T12:00:00Z`, updated_at: `${bidDate}T12:00:00Z` })
const workspace = (cashBids: CashBid[]) => ({ cash_bids: cashBids, fields: { commodities: [{ id: 'corn_yellow', name: 'Yellow Corn', crop_family: 'corn', marketing_year_start_month: 9, marketing_year_start_day: 1 }] } }) as unknown as GrainWorkspace
const scope = (cropYear: number) => ({ farm_id: farm, crop_year: cropYear, commodity_id: 'corn_yellow', operating_entity_id: null, enterprise_label: null })
const spotOct2026 = bid('b-spot', '2026-10-15', -0.4)
const newCropNov2027 = bid('b-new', '2026-10-14', -0.25, '2027-11-01', '2027-11-30')
const both = workspace([spotOct2026, newCropNov2027])
assert.equal(latestBasis(both, scope(2026)), -0.4, "An October 2026 spot bid is the 2026 crop's basis")
assert.equal(latestBasis(both, scope(2027)), -0.25, "A November 2027 delivery bid is the 2027 crop's basis, not today's spot")
assert.equal(latestBasis(workspace([spotOct2026]), scope(2027)), 0, 'With no 2027-crop bid, a 2027 HTA gets no basis from the 2026 crop')
assert.equal(latestBasis(workspace([{ ...spotOct2026, bid_date: '2026-10-16', basis: null, cash_price: 4.9 }, spotOct2026]), scope(2026)), -0.4, 'A newer cash-only quote does not erase the last known basis')
assert.equal(latestBasis(workspace([{ ...spotOct2026, basis: 0 }]), scope(2026)), 0, 'A known zero basis remains a valid basis')
// Same day, two bids: the one entered later wins, every time.
const morning = { ...bid('b-a', '2026-10-15', -0.4), created_at: '2026-10-15T08:00:00Z' }
const afternoon = { ...bid('a-b', '2026-10-15', -0.35), created_at: '2026-10-15T15:00:00Z' }
assert.equal(cropYearBids(workspace([morning, afternoon]), scope(2026))[0].id, 'a-b', 'The later entry on the same day is the latest bid')
// USDA feed rows are never the farm's own bid.
assert.equal(latestBasis(workspace([{ ...spotOct2026, feed_source: 'usda_mars' }]), scope(2026)), 0, 'A USDA feed row is never used as basis')

console.log('grainPosition regression: ok')
