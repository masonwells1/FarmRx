import { observationFresh } from '../../supabase/functions/_shared/grainAlertRecheck'
import { elevatorPrice } from './cropTargets'
import { elevatorCost } from './elevatorCosts'
import { formatFarmDate } from '../lib/farmDate'
import type { CurrentMarketingPosition } from './currentMarketingPosition'
import { farmCalendarDate } from './farmDates'
import { pendingFirmOfferBushels } from './firmOffers'
import { grainBidFormat, sameScope, type GrainWorkspace, type PositionScope } from './grain'
import { manualCashBidsForDelivery, todayCashBid } from './todayMarketing'
import { settlementSummary } from './settlementSummary'
import { weeklyPlanTiming } from './weeklyPlanTiming'

export interface WeeklyAction {
  kind: 'contracts' | 'settlements' | 'offers' | 'bid' | 'plan' | 'cash' | 'storage'
  title: string
  detail: string
  deliveryMonth?: string
}

const bu = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' bu'
const price = (n: number) => grainBidFormat.format(n) + '/bu'
const month = (date: string) => new Date(date.slice(0, 7) + '-01T12:00:00').toLocaleString('en-US', { month: 'long', year: 'numeric' })

export function marketingLimits(workspace: GrainWorkspace, scope: PositionScope, crop: number, now = new Date()) {
  const today = farmCalendarDate(now, workspace.fields.farm.time_zone)
  const pending = Math.round(pendingFirmOfferBushels(workspace, scope, now) * 100) / 100
  const settings = workspace.marketing_plan_settings?.find(row => sameScope(row, scope))
  const limit = workspace.grain_sale_limits.find(row => sameScope(row, scope))?.sale_limit_bushels ?? null
  const beforeHarvest = settings?.harvest_month && today < `${scope.crop_year}-${String(settings.harvest_month).padStart(2, '0')}-01`
  const preHarvestLimit = beforeHarvest && settings.pre_harvest_limit_pct !== null ? crop * settings.pre_harvest_limit_pct / 100 : null
  const ceiling = Math.min(crop, preHarvestLimit ?? crop, limit ?? crop)
  const bid = todayCashBid(workspace, scope, today)
  const freshBid = bid && bid.cash_price !== null && observationFresh(bid.bid_date, now)
    && (bid.delivery_end ?? bid.delivery_start ?? today) >= today ? bid : null
  return { pending, settings, limit, preHarvestLimit, ceiling, freshBid }
}

function planProgress(workspace: GrainWorkspace, scope: PositionScope, position: CurrentMarketingPosition) {
  const targets = workspace.marketing_plan_targets.filter(row => sameScope(row, scope) && row.target_pct_of_production > 0)
    .sort((a, b) => a.target_month.localeCompare(b.target_month))
  let planned = 0
  const remaining = targets.flatMap(target => {
    planned += target.target_pct_of_production
    const gap = Math.round((position.productionBushels * planned / 100 - position.committedBushels) * 100) / 100
    return gap > 0 ? [{ target, gap }] : []
  })
  return { targets, remaining }
}

export function nextPlannedDeliveryMonth(workspace: GrainWorkspace, scope: PositionScope, position: CurrentMarketingPosition) {
  const first = planProgress(workspace, scope, position).remaining[0]
  const settings = workspace.marketing_plan_settings?.find(row => sameScope(row, scope))
  return first ? settings?.timing_by_month[first.target.target_month]?.delivery_month?.slice(0, 7) : undefined
}

export function weeklyMarketingActions(workspace: GrainWorkspace, scope: PositionScope, position: CurrentMarketingPosition,
  now: Date): WeeklyAction[] {
  const today = farmCalendarDate(now, workspace.fields.farm.time_zone)
  const through = new Date(Date.parse(today) + 6 * 86_400_000).toISOString().slice(0, 10)
  const actions: WeeklyAction[] = []
  const { productionBushels: crop, committedBushels: committed, shortfallBushels, goalBid } = position
  const { pending, settings, limit, ceiling, freshBid: bid } = marketingLimits(workspace, scope, crop, now)
  if (shortfallBushels > 0) {
    actions.push({ kind: 'contracts', title: 'Check sales against production', detail: `Commitments exceed the crop by ${bu(shortfallBushels)}. Verify yield and contracts.` })
  } else if (committed + pending >= ceiling && (ceiling < crop || pending > 0)) {
    const label = ceiling === crop ? 'crop' : ceiling === limit ? 'sale limit' : 'preharvest limit'
    actions.push({ kind: pending ? 'offers' : 'contracts', title: `Review your ${bu(ceiling)} ${label}`,
      detail: `${bu(committed)} committed${pending ? ' plus ' + bu(pending) + ' in open offers' : ''}. Check before adding another commitment.` })
  }

  const tasks = settlementSummary(workspace, scope, today).tasks
  for (const task of tasks) {
    if (!task.date || task.date > through || task.kind === 'settlement' || (task.kind === 'offer' && task.date < today)) continue
    const when = task.date < today ? 'Past due' : task.date === today ? 'Today' : 'Due'
    const title = task.bushels && task.kind !== 'offer' ? task.label.replace(task.bushels + ' bu', bu(task.bushels)) : task.label
    actions.push({ kind: task.kind === 'payment' ? 'settlements' : task.kind === 'offer' ? 'offers' : 'contracts',
      title, detail: when + ' · ' + formatFarmDate(task.date) })
  }
  actions.push(...weeklyPlanTiming(workspace, scope, position, today))
  const unsettled = tasks.filter(row => row.kind === 'settlement' && row.date && row.date <= today)
    .reduce((sum, row) => sum + (row.bushels ?? 0), 0)
  if (unsettled > 0 && workspace.capabilities?.grain_settlements) actions.push({ kind: 'settlements',
    title: 'Check settlement records', detail: bu(unsettled) + ' delivered without a complete settlement.' })
  if (committed >= crop) return actions

  // Compare cumulative commitments with saved months. A basis contract counts once even while its price is open.
  const { targets, remaining } = planProgress(workspace, scope, position)
  if (!targets.length) {
    actions.push({ kind: 'plan', title: 'Set your first monthly target', detail: 'Choose a month, bushels and cash price in your marketing plan.' })
    if (!bid && committed + pending < ceiling) actions.push({ kind: 'bid', title: 'Check a fresh cash bid',
      detail: 'Ask your elevator for a ' + scope.crop_year + '-crop bid and its delivery month.' })
    return actions
  }
  const first = remaining[0]
  if (!first) return actions
  const { target, gap } = first
  for (const { target: row } of remaining) {
    if (row === target && row.deadline && row.deadline >= today && committed + pending < ceiling) continue
    if (row.deadline && row.deadline <= through) actions.push({ kind: 'plan', title: 'Check the ' + month(row.target_month) + ' deadline',
      detail: (row.deadline < today ? 'Passed ' : 'Due ') + formatFarmDate(row.deadline) + '. Review the saved target.' })
  }
  if (pending > 0 && committed + pending < ceiling) actions.push({ kind: 'offers', title: 'Check open offers',
    detail: bu(pending) + ' pending. Open offers do not count as sales against your plan.' })
  if (committed + pending >= ceiling || (target.deadline && target.deadline < today)) return actions

  const saved = target.target_price
  const title = 'Review the ' + month(target.target_month).split(' ')[0] + ' target'
  const due = target.deadline && target.deadline <= through ? ' Due ' + formatFarmDate(target.deadline) + '.' : ''
  const pace = bu(gap) + ' to reach your ' + month(target.target_month) + ' plan.' + due
  const goal = goalBid !== null && goalBid !== saved ? ' Current goal ' + price(goalBid) + '.' : ''
  if (saved === null) {
    actions.push({ kind: 'plan', title, detail: pace + ' No cash target set.' + goal })
    return actions
  }
  const delivery = settings?.timing_by_month[target.target_month]?.delivery_month
  if (delivery && delivery.slice(0, 7) < today.slice(0, 7)) {
    actions.push({ kind: 'plan', title: 'Review the delivery date', detail: pace + ' Planned delivery in ' + month(delivery) + ' has passed.' })
    return actions
  }
  const targetBid = manualCashBidsForDelivery(workspace, scope, today, now, delivery?.slice(0, 7))
    .find(row => row.fresh && row.matchesDelivery)?.bid ?? null
  if (!targetBid) {
    actions.push({ kind: 'bid', title: 'Check a fresh cash bid',
      deliveryMonth: delivery?.slice(0, 7),
      detail: `${pace} Get ${delivery ? 'an updated bid for ' + month(delivery) + ' delivery' : 'a ' + scope.crop_year + '-crop bid'}. Saved target ${price(saved)}.${goal}` })
  } else {
    // Targets include budget hauling. The buyer's saved cost replaces it only on that buyer's bid.
    const cost = elevatorCost(workspace, targetBid.elevator)?.cost_per_bushel
    const net = elevatorPrice(targetBid.cash_price!, -(cost ?? position.deliveryCostPerBushel))
    const netTarget = elevatorPrice(saved, -position.deliveryCostPerBushel)
    const comparison = net >= netTarget ? 'meets' : 'is below'
    const bidDeliveryMonth = delivery ?? targetBid.delivery_start ?? targetBid.bid_date
    const quote = `${pace} ${targetBid.elevator} at ${price(targetBid.cash_price!)} (${month(bidDeliveryMonth)} delivery · bid ${formatFarmDate(targetBid.bid_date)})`
    if (cost != null) {
      const netGoal = goalBid === null ? null : elevatorPrice(goalBid, -position.deliveryCostPerBushel)
      actions.push({ kind: 'plan', title,
        detail: `${quote}. Net ${price(net)} after ${price(cost)} saved hauling and fees ${comparison} your ${price(netTarget)} net target.` +
          (netGoal !== null && netGoal !== netTarget ? ' Current net goal ' + price(netGoal) + '.' : '') })
    } else {
      const difference = goalBid !== null && goalBid > targetBid.cash_price! && targetBid.cash_price! >= saved
        ? ' Still ' + price(elevatorPrice(goalBid, -targetBid.cash_price!)) + ' below the ' + price(goalBid) + ' goal.' : goal
      actions.push({ kind: 'plan', title, detail: `${quote} ${comparison} your ${price(saved)} target.${difference} Net ${price(net)} after budget hauling.` })
    }
  }
  return actions
}
