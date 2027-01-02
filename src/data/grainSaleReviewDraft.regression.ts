import { createGrainSaleReviewIntent, takeGrainSaleReviewDraft } from './grainSaleReviewDraft'
import type { PositionScope } from './grain'

const scope: PositionScope = { farm_id: 'farm-a', crop_year: 2027, commodity_id: 'corn_yellow', operating_entity_id: null, enterprise_label: null }
const estimateId = 'estimate-2027-corn'
const draft = { userId: 'user-a', farmId: 'farm-a', estimateId, bushels: 12_000, cashPrice: 4.55, cashBidId: 'bid-a' }
const intent = createGrainSaleReviewIntent(draft, scope)
if (!intent) throw new Error('A valid same-scope marketing preview must be reviewable.')
if (takeGrainSaleReviewDraft(intent.draftKey, 'user-b', scope, estimateId) !== null) throw new Error('A different user must not receive the draft.')
const wrongFarmIntent = createGrainSaleReviewIntent(draft, scope)
if (!wrongFarmIntent || takeGrainSaleReviewDraft(wrongFarmIntent.draftKey, 'user-a', { ...scope, farm_id: 'farm-b' }, estimateId) !== null) throw new Error('A different farm must not receive the draft.')
const wrongEstimateIntent = createGrainSaleReviewIntent(draft, scope)
if (!wrongEstimateIntent || takeGrainSaleReviewDraft(wrongEstimateIntent.draftKey, 'user-a', scope, 'estimate-other') !== null) throw new Error('A different estimate must not receive the draft.')
const second = createGrainSaleReviewIntent(draft, scope)
if (!second || takeGrainSaleReviewDraft(second.draftKey, 'user-a', scope, estimateId)?.cashBidId !== 'bid-a') throw new Error('The first valid read must receive the original proposal.')
if (takeGrainSaleReviewDraft(second.draftKey, 'user-a', scope, estimateId) !== null) throw new Error('The draft must be consumed exactly once.')
const zeroBid = createGrainSaleReviewIntent({ ...draft, cashPrice: 0, cashBidId: undefined }, scope)
if (!zeroBid || takeGrainSaleReviewDraft(zeroBid.draftKey, draft.userId, scope, estimateId)?.cashPrice !== 0) throw new Error('An explicit zero bid must carry through review.')
if (createGrainSaleReviewIntent({ ...draft, cashPrice: -1 }, scope)) throw new Error('Negative bids must not be reviewed.')
if (createGrainSaleReviewIntent({ ...draft, bushels: 0 }, scope) !== null) throw new Error('A zero-bushel preview must not create a contract draft.')
if (createGrainSaleReviewIntent({ ...draft, expectedPaymentDate: '2027-02-29' }, scope)) throw new Error('An impossible payment date cannot enter a sale draft.')
for (const haulingPerBushel of [-0.01, 0.0000001, NaN, Infinity, 1_000_000]) {
  if (createGrainSaleReviewIntent({ ...draft, haulingPerBushel }, scope)) throw new Error('Invalid hauling must not reach a contract.')
}
const edited = createGrainSaleReviewIntent({ ...draft, cashPrice: 5.36, originalCashPrice: 5.35, haulingPerBushel: 0 }, scope)
const reviewed = edited && takeGrainSaleReviewDraft(edited.draftKey, draft.userId, scope, estimateId)
if (reviewed?.originalCashPrice !== 5.35 || reviewed.cashPrice !== 5.36 || reviewed.haulingPerBushel !== 0) throw new Error('Price edits must keep the source bid and explicit zero hauling.')
