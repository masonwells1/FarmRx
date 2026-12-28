import { strict as assert } from 'node:assert'
import { cropResult, elevatorPrice, targetBid } from './cropTargets'

assert.equal(targetBid(900, 200, 0, 0), 4.5)
assert.equal(targetBid(900, 200, 50, 0.15), 4.9)
assert.equal(targetBid(900, 180, 50, 0.15), 5.43)
assert.equal(targetBid(900, 220, 50, 0.15), 4.47)
assert.equal(targetBid(640, 60, 50, 0.15), 11.65)
assert.equal(targetBid(900.0001, 200, 0, 0), 4.51)
assert.equal(targetBid(900, 200, 0, 0.0025), 4.51)
assert.equal(elevatorPrice(4.1, 0.2), 4.3)
for (const y of [0, -1, NaN, Infinity]) assert.throws(() => targetBid(900, y, 0, 0))
assert.deepEqual(cropResult(900, 180, 4.90, 0.15, 50, 1000, 'ac'), {
  value: -45, maxCost: 805, status: 'Loss', goalBid: 5.43,
})
assert.equal(cropResult(900, 200, 4.90, 0.15, 50, 1000, 'bu')?.value, 0.25)
assert.equal(cropResult(900, 200, 4.90, 0.15, 50, 0, 'total'), null)
assert.equal(cropResult(900, 200, 4.90, 0.15, 50, 50.25, 'total')?.value, 2512.50)
assert.equal(cropResult(900, 200, 4.90, 0.15, 50, 0, 'ac')?.status, 'Goal met')
const sold = { acres: 1000, priced: 80000, committed: 100000, revenue: 384000, deductionsCents: 0 }
const result = (yieldPerAcre: number, goal = 0) => cropResult(900, yieldPerAcre, 4.60, 0, goal, 1000, 'total', sold)
assert.equal(result(180)?.goalBid, 5.16)
assert.equal(result(180)?.value, -56000)
assert.equal(result(200)?.goalBid, 4.30)
assert.equal(result(200, 50)?.goalBid, 4.72)
assert.equal(result(200, 50)?.value, 36000)
assert.equal(result(200, 50)?.status, 'Below goal')
assert.equal(result(220)?.value, 128000)
assert.equal(result(95), null)
assert.equal(cropResult(900, 200, 4.6, 0.15, 50, 1000, 'total', { ...sold, deductionsCents: 12550 })?.value, 5874.5)
assert.equal(cropResult(900, 100, 4.6, 0, 50, 1000, 'total', { ...sold, priced: 100000 })?.goalBid, null)
console.log('Crop marketing targets, yield changes, sales and cost scenarios passed.')
