import type { PositionScope } from './grain'

export interface GrainSaleReviewDraft {
  userId: string
  farmId: string
  estimateId: string
  bushels: number
  cashPrice: number
  cashBidId?: string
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
      !Number.isFinite(draft.bushels) || draft.bushels <= 0 || !Number.isFinite(draft.cashPrice) || draft.cashPrice <= 0 ||
      (draft.cashBidId !== undefined && !draft.cashBidId)) return null
  const key = draftKey()
  drafts.set(key, draft)
  return { kind: 'grain-sale-review', draftKey: key, estimateId: draft.estimateId, year: scope.crop_year }
}

/** One-time consume; a refresh, second read, or changed viewer/farm/crop drops the proposed sale. */
export function takeGrainSaleReviewDraft(key: string, viewerId: string, scope: PositionScope, estimateId: string): GrainSaleReviewDraft | null {
  const draft = drafts.get(key)
  drafts.delete(key)
  return draft && draft.userId === viewerId && draft.farmId === scope.farm_id && draft.estimateId === estimateId
    ? draft
    : null
}
