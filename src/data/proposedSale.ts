import { roundDecimalHalfUp } from './decimal'
import type { CurrentMarketingPosition } from './currentMarketingPosition'
import { cropResult } from './cropTargets'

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

  const gross = Number((units(bushels, 2) * units(cashBid, 6) + 500_000n) / 1_000_000n) / 100
  // cropResult already charges budget hauling on the entire crop. Adjust only the proposed sale.
  const extraHaul = (units(saleDeliveryCost, 6) - units(position.deliveryCostPerBushel, 6)) * units(bushels, 2)
  const extraCents = (extraHaul + (extraHaul < 0 ? -500_000n : 500_000n)) / 1_000_000n
  const sales = {
    acres: position.acres,
    priced: roundDecimalHalfUp(position.pricedBushels + bushels, 2),
    committed: roundDecimalHalfUp(position.committedBushels + bushels, 2),
    revenue: roundDecimalHalfUp(position.pricedRevenue + gross - Number(extraCents) / 100, 2),
    deductionsCents: position.deductionsCents,
  }
  const result = (display: 'ac' | 'total', goal: number) => cropResult(position.costPerAcre,
    { bushels: position.productionBushels }, laterBid, position.deliveryCostPerBushel, goal, position.acres, display, sales)
  const total = result('total', position.profitGoalPerAcre)
  const profitPerAcre = result('ac', position.profitGoalPerAcre)?.value
  const breakevenBid = result('total', 0)?.goalBid ?? null
  if (!total || profitPerAcre === undefined) return null
  return {
    gross,
    committedBushels: sales.committed,
    unpricedBushels: Math.max(0, roundDecimalHalfUp(position.unpricedBushels - bushels, 2)),
    goalBid: total.goalBid,
    breakevenBid,
    profitTotal: total.value,
    profitPerAcre,
  }
}
