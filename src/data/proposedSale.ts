import { roundDecimalHalfUp } from './decimal'
import type { CurrentMarketingPosition } from './currentMarketingPosition'
import { cropResult, elevatorPrice, grainValueCents } from './cropTargets'

export function proposedSale(position: CurrentMarketingPosition, bushels: number, cashBid: number, laterBid: number, pendingBushels: number, saleDeliveryCost = position.deliveryCostPerBushel) {
  const valid = (value: number, places: number) => Number.isFinite(value) && value >= 0 && roundDecimalHalfUp(value, places) === value
  const units = (value: number, places: number) => BigInt(Math.round(value * 10 ** places))
  if (![position.acres, position.productionBushels, position.pricedBushels, position.committedBushels,
    position.unpricedBushels, position.pricedRevenue, position.deductionsCents, position.costPerAcre,
    position.deliveryCostPerBushel, saleDeliveryCost, position.profitGoalPerAcre, position.shortfallBushels].every(Number.isFinite)
    || position.acres <= 0 || position.productionBushels <= 0 || position.costPerAcre < 0
    || position.deliveryCostPerBushel < 0 || !valid(saleDeliveryCost, 6) || saleDeliveryCost >= 1_000_000 || position.profitGoalPerAcre < 0
    || position.pricedBushels < 0 || position.committedBushels < position.pricedBushels
    || position.committedBushels > position.productionBushels || position.shortfallBushels > 0
    || !valid(bushels, 2) || bushels === 0 || !valid(cashBid, 6) || cashBid >= 1_000_000 || !valid(laterBid, 6) || laterBid >= 1_000_000
    || !valid(pendingBushels, 2)
    || units(bushels, 2) + units(pendingBushels, 2) > units(position.productionBushels, 2) - units(position.committedBushels, 2)) return null

  const grossCents = grainValueCents(bushels, cashBid)
  const netCents = grainValueCents(bushels, elevatorPrice(cashBid, -saleDeliveryCost))
  if (!Number.isSafeInteger(grossCents) || !Number.isSafeInteger(netCents)) return null
  const gross = grossCents / 100
  // cropResult already charges budget hauling on the entire crop. Adjust only the proposed sale.
  const extraCents = grainValueCents(bushels, elevatorPrice(saleDeliveryCost, -position.deliveryCostPerBushel))
  const sales = {
    acres: position.acres,
    priced: roundDecimalHalfUp(position.pricedBushels + bushels, 2),
    committed: roundDecimalHalfUp(position.committedBushels + bushels, 2),
    revenue: roundDecimalHalfUp(position.pricedRevenue + gross, 2),
    deductionsCents: position.deductionsCents,
    deliveryCostAdjustmentCents: position.deliveryCostAdjustmentCents - extraCents,
  }
  const result = (display: 'ac' | 'total', goal: number) => cropResult(position.costPerAcre,
    { bushels: position.productionBushels }, laterBid, position.deliveryCostPerBushel, goal, position.acres, display, sales)
  const total = result('total', position.profitGoalPerAcre)
  const profitPerAcre = result('ac', position.profitGoalPerAcre)?.value
  const breakevenBid = result('total', 0)?.goalBid ?? null
  if (!total || profitPerAcre === undefined) return null
  return {
    gross,
    netCents,
    netProceeds: netCents / 100,
    committedBushels: sales.committed,
    unpricedBushels: Math.max(0, roundDecimalHalfUp(position.unpricedBushels - bushels, 2)),
    goalBid: total.goalBid,
    breakevenBid,
    profitTotal: total.value,
    profitPerAcre,
  }
}
