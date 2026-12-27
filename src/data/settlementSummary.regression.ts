import { calculateGrainPosition } from './grainPosition'
import { marketingPlanRows } from './grainMarketingPlan'
import { settlementGross, settlementSummary } from './settlementSummary'
import type { GrainWorkspace, PositionScope } from './grain'
const scope: PositionScope = { farm_id: 'farm', crop_year: 2026, commodity_id: 'corn', operating_entity_id: null, enterprise_label: null }
const workspace = {
  fields: { fields:[{ id:'field', operating_entity_id:'owner' }], crop_assignments: [{ id: 'crop', field_id:'field', farm_id: 'farm', crop_year: 2026, commodity_id: 'corn' }] },
  grain_loads: [{ id: 'load', farm_id: 'farm', load_date: '2026-10-01', origin_kind: 'field', origin_crop_assignment_id: 'crop', destination_kind: 'buyer', sale_kind: 'delayed_pricing', net_bushels: 100, voided_at: null, commodity_id: 'corn', crop_year: 2026 }],
  grain_contracts: [], grain_contract_deliveries: [], grain_settlements: [{ id: 'settlement', farm_id: 'farm', grain_load_id: 'load', grain_contract_delivery_id: null, settled_on: '2026-10-02', wet_bushels: 100, dry_bushels: 98, paid_bushels: 90, shrink_bushels: 2, price_dollars_per_bu: 4.7525, gross_cents: 42773, checkoff_cents: 100, discounts_cents: 50, net_cents: 42623, payment_due_on: '2026-10-09', note: null, created_at: '2026-10-02T12:00:00Z' }], grain_settlement_payments: [{ id: 'payment', farm_id: 'farm', grain_settlement_id: 'settlement', paid_on: '2026-10-04', amount_cents: 12500, payment_kind: 'advance', note: null, created_at: '2026-10-04T12:00:00Z' }], firm_offers: [],
} as unknown as GrainWorkspace
if (settlementGross(970,4.7525) !== 460993 || settlementGross(1, 1.005) !== 101) throw new Error('Settlement lost a half cent.')
const result = settlementSummary(workspace, scope, '2026-10-05')
if (result.deliveredBushels !== 100 || result.deliveredUnpricedBushels !== 0 || result.wetBushels !== 100 || result.dryBushels !== 98 || result.paidBushels !== 90 || result.receivableCents !== 30123 || result.overdueCents !== 0 || result.checkoffCents !== 100 || result.discountsCents !== 50) throw new Error(`Settlement summary mismatch: ${JSON.stringify(result)}`)
if (settlementSummary(workspace, { ...scope, operating_entity_id: 'other' }, '2026-10-05').deliveredBushels !== 0) throw new Error('Settlement summary crossed operating entity scope.')
if (settlementSummary(workspace, { ...scope, operating_entity_id:'owner' }, '2026-10-05').deliveredBushels !== 100) throw new Error('Settlement missing from its originating entity.')
// An open delivery settlement replaces price exposure, without creating a second contract.
const contract = { ...scope, id:'contract', contract_type:'forward_cash', cash_price:null, marketing_type:'delayed_price',
  premium_cents_per_bu:0, bushels:1000, sale_date:'2026-10-01', pricing_deadline:'2026-10-05' }
const deliveryLedger = { ...workspace, grain_loads:[], grain_contracts:[contract],
  grain_contract_deliveries:[{ id:'del', grain_contract_id:'contract', bushels:1000, delivered_on:'2026-10-02' }],
  grain_settlements:[{...workspace.grain_settlements![0], grain_load_id:null, grain_contract_delivery_id:'del',
    wet_bushels:900, dry_bushels:875, paid_bushels:850, price_dollars_per_bu:4, gross_cents:340000, net_cents:339850 }] } as unknown as GrainWorkspace
const ledger = settlementSummary(deliveryLedger,scope,'2026-10-05')
const position = calculateGrainPosition(1200,deliveryLedger.grain_contracts,0,null,ledger.direct,ledger.settledContracts)
if (position.finalRevenue !== 3400 || position.finalBushels !== 900 || position.partiallyPricedBushels !== 100 ||
    position.outrightOpen !== 200 || ledger.deliveredUnpricedBushels !== 100 || ledger.tasks.find(t=>t.kind === 'pricing')?.bushels !== 100)
  throw new Error('The settled contract portion is already priced and delivered.')
const closed = deliveryLedger.grain_contracts.map(row => ({ ...row, cash_price: 5 }))
const plan = marketingPlanRows(2026,1200,[],closed,ledger.direct,ledger.settledContracts)
if (plan.pricedRevenue !== 3900 || plan.rows.find(row => row.targetMonth === '2026-10-01')?.pricedRevenue !== 3900)
  throw new Error('A later whole price can only add the value of the remaining 100 bu.')
// The sales plan attributes proceeds to the sale month even when the statements span two months.
const first = deliveryLedger.grain_settlements![0]
const statements = settlementSummary({ ...deliveryLedger, grain_settlements: [
  { ...first, settled_on:'2026-10-15' },
  { ...first, id:'last', settled_on:'2026-11-15', wet_bushels:100, dry_bushels:100, paid_bushels:100,
    price_dollars_per_bu:5, gross_cents:50000, net_cents:50000, checkoff_cents:0, discounts_cents:0 },
] },scope,'2026-11-15')
const split = marketingPlanRows(2026,1200,[],deliveryLedger.grain_contracts,[],statements.settledContracts)
if (split.rows.find(row => row.targetMonth === '2026-10-01')?.pricedRevenue !== 3900 ||
    split.rows.filter(row => row.pricedRevenue !== 0).length !== 1)
  throw new Error('A sale settled across multiple months must contribute value only once.')
console.log('Settlement summary regression passed.')
