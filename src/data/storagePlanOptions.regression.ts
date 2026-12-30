import assert from 'node:assert/strict'
import { additionalHarvestDelivery, commercialStorageEstimate, harvestDeliveryOptions } from './storagePlanOptions'

const choices = harvestDeliveryOptions(160_000, 100_000, '2027-10-01', [
  { targetMonth: '2027-03-01', bushels: 20_000, deliveryMonth: '2027-11-01' },
  { targetMonth: '2027-05-01', bushels: 40_000, deliveryMonth: '2027-11-01' },
  { targetMonth: '2027-07-01', bushels: 18_000, deliveryMonth: null },
  { targetMonth: '2027-11-01', bushels: 20_000, deliveryMonth: '2027-12-01' },
  { targetMonth: '2027-09-01', bushels: 0, deliveryMonth: '2027-12-01' },
  { targetMonth: '2027-08-01', bushels: 10_000, deliveryMonth: '2027-10-01' },
])
assert.deepEqual(choices.map(option => [option.targetMonth, option.bushels, option.shortfallReducedBushels, option.remainingShortfallBushels]), [
  ['2027-05-01', 40_000, 40_000, 20_000],
  ['2027-03-01', 20_000, 20_000, 40_000],
  ['2027-07-01', 18_000, 18_000, 42_000],
])
assert.deepEqual(harvestDeliveryOptions(100_000, 160_000, '2027-10-01', [
  { targetMonth: '2027-03-01', bushels: 20_000, deliveryMonth: '2027-11-01' },
]), [])
assert.deepEqual(additionalHarvestDelivery(60_000, 25_000), { reducedBushels: 25_000, remainingBushels: 35_000 })
assert.deepEqual(additionalHarvestDelivery(20_000, 25_000), { reducedBushels: 20_000, remainingBushels: 0 })
assert.equal(additionalHarvestDelivery(60_000, -1), null)
assert.equal(commercialStorageEstimate(60_000, 0.25), 15_000)
assert.equal(commercialStorageEstimate(60_000, -0.01), null)
assert.equal(commercialStorageEstimate(60_000, 0.1234567), null)
assert.equal(commercialStorageEstimate(3, 0.335), 1.01)
assert.equal(commercialStorageEstimate(Number.MAX_VALUE, 100), null)
console.log('Storage option comparisons respect the current gap and quote range without inventing sales.')
