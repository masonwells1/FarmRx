import { roundDecimalHalfUp } from './decimal'

export interface StoragePlanTarget {
  targetMonth: string
  bushels: number
  deliveryMonth: string | null
}

export function harvestDeliveryOptions(
  estimatedNeedBushels: number,
  capacityBushels: number,
  harvestMonth: string,
  targets: StoragePlanTarget[],
) {
  const shortfall = Math.max(0, estimatedNeedBushels - capacityBushels)
  return targets
    .filter(target =>
      target.targetMonth <= harvestMonth &&
      Number.isFinite(target.bushels) &&
      target.bushels > 0 &&
      (!target.deliveryMonth || target.deliveryMonth > harvestMonth),
    )
    .map(target => ({
      ...target,
      shortfallReducedBushels: Math.min(shortfall, target.bushels),
      remainingShortfallBushels: Math.max(0, shortfall - target.bushels),
    }))
    .filter(target => target.shortfallReducedBushels > 0)
    .sort((a, b) => b.shortfallReducedBushels - a.shortfallReducedBushels)
}

export function additionalHarvestDelivery(shortfallBushels: number, extraBushels: number) {
  if (!Number.isFinite(shortfallBushels) || shortfallBushels < 0 || !Number.isFinite(extraBushels) || extraBushels < 0) return null
  const reduced = Math.min(shortfallBushels, extraBushels)
  return { reducedBushels: reduced, remainingBushels: shortfallBushels - reduced }
}

export function commercialStorageEstimate(shortfallBushels: number, dollarsPerBushel: number) {
  if (!Number.isFinite(shortfallBushels) || shortfallBushels < 0 || !Number.isFinite(dollarsPerBushel) || dollarsPerBushel < 0 || dollarsPerBushel !== roundDecimalHalfUp(dollarsPerBushel, 6)) return null
  const total = shortfallBushels * dollarsPerBushel
  if (!Number.isSafeInteger(Math.round(total * 100))) return null
  // The gap comes from percentages. Round away floating-point noise before rounding to cents.
  return roundDecimalHalfUp(roundDecimalHalfUp(total, 8), 2)
}
