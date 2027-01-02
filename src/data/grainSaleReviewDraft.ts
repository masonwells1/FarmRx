import { isCalendarDate, type GrainWorkspace, type PositionScope } from './grain'
import { inputAmount } from './decimal'
import { deliveryWindow } from './firmOffers'
import { farmCalendarDate } from './farmDates'
import { manualCashBidsForDelivery } from './todayMarketing'

export interface GrainSaleReviewDraft {
  userId: string
  farmId: string
  estimateId: string
  bushels: number
  cashPrice: number
  cashBidId?: string
  originalCashPrice?: number
  haulingPerBushel?: number
  deliveryMonth?: string
  expectedPaymentDate?: string
}

export interface GrainSaleReviewIntent {
  kind: 'grain-sale-review'
  draftKey: string
  estimateId: string
  year: number
}

const drafts = new Map<string, GrainSaleReviewDraft>()

function draftKey() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/** Keep the proposed values in this page session's memory, never in browser history or storage. */
export function createGrainSaleReviewIntent(draft: GrainSaleReviewDraft, scope: PositionScope): GrainSaleReviewIntent | null {
  if (!draft.userId || draft.farmId !== scope.farm_id || !draft.estimateId ||
      !Number.isFinite(draft.bushels) || draft.bushels <= 0 || !Number.isFinite(draft.cashPrice) || draft.cashPrice < 0 ||
      (draft.cashBidId !== undefined && !draft.cashBidId) ||
      (draft.expectedPaymentDate !== undefined && !isCalendarDate(draft.expectedPaymentDate)) ||
      (draft.deliveryMonth !== undefined && (!draft.cashBidId || !deliveryWindow(draft.deliveryMonth).start)) ||
      (draft.originalCashPrice !== undefined && (!draft.cashBidId || inputAmount(String(draft.originalCashPrice), 6, 999999.999999) !== draft.originalCashPrice)) ||
      (draft.haulingPerBushel !== undefined && inputAmount(String(draft.haulingPerBushel), 6, 999999.999999) !== draft.haulingPerBushel)) return null
  const key = draftKey()
  drafts.set(key, draft)
  return { kind: 'grain-sale-review', draftKey: key, estimateId: draft.estimateId, year: scope.crop_year }
}

/** Match the original quote even when the farmer tried a different price. Never extend its delivery window. */
export function reviewQuote(draft: GrainSaleReviewDraft, workspace: GrainWorkspace, scope: PositionScope, now: Date) {
  if (!draft.cashBidId) return
  const today = farmCalendarDate(now, workspace.fields.farm.time_zone)
  const quote = manualCashBidsForDelivery(workspace, scope, today, now, draft.deliveryMonth)
    .find(({ bid, fresh, matchesDelivery }) => fresh && matchesDelivery && bid.id === draft.cashBidId &&
      bid.cash_price === (draft.originalCashPrice ?? draft.cashPrice))?.bid
  if (!quote) return
  const month = deliveryWindow(draft.deliveryMonth ?? null)
  const start = quote.delivery_start
  const end = quote.delivery_end
  return {
    buyer: quote.elevator,
    deliveryStart: start && month.start && start < month.start ? month.start : start ?? undefined,
    deliveryEnd: end && month.end && end > month.end ? month.end : end ?? undefined,
  }
}

/** One-time consume; a refresh, second read, or changed viewer/farm/crop drops the proposed sale. */
export function takeGrainSaleReviewDraft(key: string, viewerId: string, scope: PositionScope, estimateId: string): GrainSaleReviewDraft | null {
  const draft = drafts.get(key)
  drafts.delete(key)
  return draft && draft.userId === viewerId && draft.farmId === scope.farm_id && draft.estimateId === estimateId
    ? draft
    : null
}
