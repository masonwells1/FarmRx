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
console.log('Settlement summary regression passed.')
