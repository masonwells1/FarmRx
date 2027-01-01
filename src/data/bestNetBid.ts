import { elevatorPrice } from './cropTargets'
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

  // manualCashBidsForDelivery supplies newest first. Older quotes from one buyer stay in Compare bids.
  const quotes = new Map<string, BestNetBid['best']>()
  for (const option of options) {
    const bid = option.bid
    const key = elevatorKey(bid.elevator)
    if (!option.fresh || !option.matchesDelivery || bid.farm_id !== workspace.fields.farm.id ||
        option.deliveryMonth !== deliveryMonth || !key || bid.cash_price === null ||
        !Number.isFinite(bid.cash_price) || bid.cash_price < 0 || bid.cash_price > 999999.999999 || quotes.has(key)) continue

    const override = costOverride?.(bid.elevator)
    if (override === null) return null
    const saved = override ?? elevatorCost(workspace, bid.elevator)?.cost_per_bushel ?? budgetCost
    if (!Number.isFinite(saved) || saved < 0 || saved > 999999.999999) return null
    quotes.set(key, { bid, cost: saved, net: elevatorPrice(bid.cash_price, -saved) })
  }

  const ranked = [...quotes.values()].sort((a, b) => b.net - a.net)
  const best = ranked[0]
  const runnerUp = ranked[1]
  if (!best || !runnerUp) return null
  // Two October bids can still require different weeks. Do not imply a choice on the same load.
  const a = best.bid
  const b = runnerUp.bid
  if ((a.delivery_start ?? a.bid_date) > (b.delivery_end ?? b.bid_date) ||
      (b.delivery_start ?? b.bid_date) > (a.delivery_end ?? a.bid_date)) return null
  const advantagePerBushel = elevatorPrice(best.net, -runnerUp.net)
  // Hundredths of a bushel × millionths of a dollar. Round once, at the final cent.
  const proceeds = BigInt(Math.round(bushels * 100)) * BigInt(Math.round(advantagePerBushel * 1_000_000))
  const cents = Number((proceeds + 500_000n) / 1_000_000n)
  if (!Number.isSafeInteger(cents)) return null
  const advantageTotal = cents / 100
  return { best, runnerUp, bushels, advantagePerBushel, advantageTotal }
}
