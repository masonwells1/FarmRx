import { elevatorPrice } from './cropTargets'
import { roundDecimalHalfUp } from './decimal'
import { elevatorCost, elevatorKey } from './elevatorCosts'
import type { CashBid, GrainWorkspace } from './grain'
import type { manualCashBidsForDelivery } from './todayMarketing'

type BidOption = ReturnType<typeof manualCashBidsForDelivery>[number]

export interface BestNetBid {
  best: { bid: CashBid; net: number; cost: number }
  runnerUp: { bid: CashBid; net: number; cost: number }
  bushels: number
  advantagePerBushel: number
  advantageTotal: number
}

export function bestNetBid(workspace: GrainWorkspace, options: BidOption[], deliveryMonth: string | undefined, bushels: number,
  budgetCost: number, costOverride?: (name: string) => number | null | undefined): BestNetBid | null {
  if (!deliveryMonth || !Number.isFinite(bushels) || bushels <= 0 ||
      !Number.isFinite(budgetCost) || budgetCost < 0 || budgetCost > 999999.999999) return null

  const quotes = new Map<string, BestNetBid['best']>()
  for (const option of options) {
    const bid = option.bid
    const key = elevatorKey(bid.elevator)
    if (!option.fresh || !option.matchesDelivery || bid.farm_id !== workspace.fields.farm.id ||
        option.deliveryMonth !== deliveryMonth || !key || bid.cash_price === null ||
        !Number.isFinite(bid.cash_price) || bid.cash_price < 0 || bid.cash_price > 999999.999999 || quotes.has(key)) continue

    const override = costOverride?.(bid.elevator)
    if (override === null) continue
    const saved = override ?? elevatorCost(workspace, bid.elevator)?.cost_per_bushel ?? budgetCost
    if (!Number.isFinite(saved) || saved < 0 || saved > 999999.999999) continue
    quotes.set(key, { bid, cost: saved, net: elevatorPrice(bid.cash_price, -saved) })
  }

  const ranked = [...quotes.values()].sort((a, b) => b.net - a.net)
  const best = ranked[0]
  const runnerUp = ranked[1]
  if (!best || !runnerUp) return null
  const advantagePerBushel = elevatorPrice(best.net, -runnerUp.net)
  const advantageTotal = roundDecimalHalfUp(advantagePerBushel * bushels, 2)
  if (!Number.isFinite(advantageTotal)) return null
  return { best, runnerUp, bushels, advantagePerBushel, advantageTotal }
}
