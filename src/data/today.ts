import { canAccessFarmModule, type FarmAccessProfile } from '../auth/farmContext'
import type { EquipmentTasksWorkspace } from './equipmentTasks'
import type { InventoryUnit, InventoryWorkspace } from './inventory'
import type { Field } from './fields'
import type { Notification } from './notifications'
import type { PendingPassOutcome } from './programs'
import { deliveryDefaultEstimate, grainBidFormat, marketedPercent, plannedPercentThroughDate, sameScope, scopeOf, type CashBid, type GrainWorkspace, type PositionScope } from './grain'
import { cropYearBids } from './basisMath'
import type { ForecastBundle, SprayLevel } from './weather'
import { bestWindowToday, compassLabel, daylight, evaluateSprayWindow, fieldWallClockDate, formatHour, formatMph, isActionablyFresh } from './weatherService'
import { todayGrainLineIntent } from './todayIntents'

// Today is a read-only projection of records the modules already produce (GOAL.md, Initiative FD-1). Everything here is a pure
// function of data the screen was handed: nothing is fetched, replayed, generated, or cached in this file.

export { todayRecordTiles, type TodayRecordKind, type TodayRecordTile } from './todayTiles'

export type TodayNextUpKind = 'service' | 'task' | 'program' | 'grain_alert' | 'low_inventory'
export type TodayNextUpUrgency = 'overdue' | 'due' | 'info'
export type TodayNextUpItem = { id: string; kind: TodayNextUpKind; title: string; detail: string; badge: string | null; urgency: TodayNextUpUrgency; to: string }

const urgencyOrder: Record<TodayNextUpUrgency, number> = { overdue: 0, due: 1, info: 2 }
const wholeNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
/** Postgres `date + make_interval(months => n)`: the same day n months on, clamped to the end of a shorter month. */
export function addMonthsClamped(isoDate: string, months: number): string {
  const [year, month, day] = isoDate.slice(0, 10).split('-').map(Number)
  const target = new Date(Date.UTC(year, month - 1 + months, 1))
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${target.getUTCFullYear()}-${pad(target.getUTCMonth() + 1)}-${pad(Math.min(day, lastDay))}`
}
function daysBetween(earlier: string, later: string): number { return Math.max(0, Math.round((Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / 86_400_000)) }
const plural = (count: number, unit: string) => `${wholeNumber.format(count)} ${unit}${count === 1 ? '' : 's'}`
const quantity = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const unitLabels: Partial<Record<InventoryUnit, string>> = { fl_oz: 'fl oz', l: 'L', ml: 'mL', bag: 'bags', case: 'cases', tote: 'totes', seed_unit: 'seed units', bulk_unit: 'bulk units' }
/** The Inventory shelf's own low-on-hand rule: a confirmed count from zero through five inventory units. Negative counts are a
 * different problem (more used than received) that the shelf explains itself, so they are not "low". */
export const lowOnHandMaximum = 5
export const isLowOnHand = (onHand: number) => onHand >= 0 && onHand <= lowOnHandMaximum

const programPassLink = /^\/programs\?pass=([0-9a-f-]{36})$/i
const passIdOf = (link: string) => programPassLink.exec(link)?.[1]?.toLowerCase() ?? null

/** Next up, from existing records only: overdue service (the equipment service-due view), tasks due or overdue, program passes due
 * and fired grain alerts (both already written to the alerts table by the modules that own them). Each source is included only
 * when this member may open the module it points to, and grain alerts only with financial access, so a member without it never
 * sees a grain line. Alerts belong to the selected farm only. The due-generation functions also write a task for an overdue
 * service interval and for a due program pass; when the service-due row or the pass alert is already shown, that generated task
 * is the same work and is not listed twice. Applying a pass closes its generated task but leaves the alert unread, so an unread
 * pass alert whose generated task is already done is finished work and is not listed, and one whose task was rescheduled to a
 * later date is a past reminder and is not listed until that date; when the tasks could not be loaded at all, pass state is
 * unknown and no pass alert is listed. Work this device has queued for a pass but not yet synced (applied, skipped, rescheduled,
 * or cancelled, moved or left unscheduled with its program's assignment) is projected the way the server will land it, closing the
 * pass and its generated task or moving that task's date; when those queued outcomes could not be read, pass state is likewise
 * unknown. Low inventory is the Inventory shelf's own
 * low-on-hand rule applied to the same on-hand view. A source the screen could not load is simply absent. */
export function todayNextUp(input: { profile: FarmAccessProfile; today: string; equipment: EquipmentTasksWorkspace | null; notifications: readonly Notification[] | null; inventory?: InventoryWorkspace | null; pendingPasses?: ReadonlyMap<string, PendingPassOutcome> | null }): TodayNextUpItem[] {
  const { profile, today, equipment, notifications } = input
  const inventory = input.inventory ?? null
  const items: TodayNextUpItem[] = []
  const farmNotifications = (notifications ?? []).filter((notification) => notification.farm_id === profile.farmId)
  const unread = farmNotifications.filter((notification) => notification.read_at === null && notification.link !== null).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
  const appliedPassIds = new Set((equipment?.tasks ?? []).filter((task) => task.source === 'program' && task.status === 'done' && task.program_assigned_pass_id !== null).map((task) => task.program_assigned_pass_id!.toLowerCase()))
  // Rescheduling a pass moves its generated task to the new date but leaves the old alert unread; an alert whose task is now due
  // in the future is a past reminder, not work for today, and the task itself returns to Next up when its new date arrives.
  const rescheduledPassIds = new Set((equipment?.tasks ?? []).filter((task) => task.source === 'program' && task.status !== 'done' && task.program_assigned_pass_id !== null && task.due_on !== null && task.due_on > today).map((task) => task.program_assigned_pass_id!.toLowerCase()))
  // Work queued on this device for a pass and not yet synced overrides what its generated task says: applying or skipping it, or
  // cancelling or unscheduling it through its program's assignment, closes the pass (the server closes the task when the entry
  // lands); a reschedule moves it, so a queued later date hides it until then and a queued earlier date brings it back.
  // `undefined` means no queue was consulted (none applies); `null` means the queue could not be read.
  const pending: ReadonlyMap<string, PendingPassOutcome> | null = input.pendingPasses === undefined ? new Map() : input.pendingPasses
  for (const [passId, outcome] of pending ?? []) {
    if (outcome.kind !== 'rescheduled') appliedPassIds.add(passId)
    else if (outcome.dueOn > today) rescheduledPassIds.add(passId)
    else rescheduledPassIds.delete(passId)
  }
  // Whether a pass is applied or rescheduled is read from its generated task and this device's queue, so without the Equipment
  // and Tasks snapshot, or without the queue, the state of every pass alert is unknown and none is listed (the section's own
  // error is shown instead).
  const passStateKnown = equipment !== null && pending !== null
  const passAlertIsOpen = (link: string) => { const passId = passIdOf(link); return passId === null || (passStateKnown && !appliedPassIds.has(passId) && !rescheduledPassIds.has(passId)) }
  // A pass alert stays unread after its day has gone by, so its due date is read from its generated task (or this device's queued
  // reschedule) and a pass past that date is listed as overdue, never as due today.
  const passDueOn = new Map((equipment?.tasks ?? []).filter((task) => task.source === 'program' && task.status !== 'done' && task.program_assigned_pass_id !== null).map((task) => [task.program_assigned_pass_id!.toLowerCase(), task.due_on] as const))
  for (const [passId, outcome] of pending ?? []) if (outcome.kind === 'rescheduled') passDueOn.set(passId, outcome.dueOn)
  const shownPassIds = new Set(canAccessFarmModule(profile, 'programs') ? unread.filter((notification) => passAlertIsOpen(notification.link!)).map((notification) => passIdOf(notification.link!)).filter((id): id is string => id !== null) : [])
  const shownServiceIntervalIds = new Set<string>()
  if (equipment && canAccessFarmModule(profile, 'equipment')) {
    const machines = new Map(equipment.equipment.map((machine) => [machine.id, machine]))
    const intervals = new Map(equipment.intervals.map((interval) => [interval.id, interval]))
    // The view judges calendar intervals against the database's own date, which can sit a day either side of the farm's day,
    // and its meter rows are only as current as the last sync. Today therefore derives both kinds of candidate itself from the
    // loaded intervals, machines and readings, exactly as the view does, and ignores the view's rows. Calendar: an active
    // interval with a months rule on an active machine, due from the last service, or the machine's first day, plus the
    // interval's months, judged against the farm's day, the same day the tasks use. Meter: an active interval with a meter rule
    // on an active machine that has a reading; the machine's latest reading (by date, then entry time, then id, as the view
    // orders) less the interval's last-done reading, or zero, less the interval's length, due at zero or more. A reading recorded
    // on this device but not yet synced is already among the loaded readings, so a machine carried past an interval offline is
    // listed before the view knows. Amounts are rounded to the columns' two decimals so a float remainder is never called late.
    type Due = EquipmentTasksWorkspace['service_due'][number]
    type Reading = EquipmentTasksWorkspace['meter_readings'][number]
    type LogEntry = EquipmentTasksWorkspace['service_log'][number]
    const newerReading = (a: Reading, b: Reading) => a.read_on.localeCompare(b.read_on) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
    const latestReading = new Map<string, Reading>()
    for (const reading of equipment.meter_readings) { const current = latestReading.get(reading.equipment_id); if (!current || newerReading(reading, current) > 0) latestReading.set(reading.equipment_id, reading) }
    // Service recorded on this device but not yet synced sits in the service log ahead of the interval's last-done values (the
    // server resets those when the entry lands). A log entry for the interval dated after its last service means the interval
    // has been reset since, so its calendar rule counts from that entry; once synced the dates agree again. The server advances
    // the last-done date from any entry but the last-done reading only from an entry that carries a meter reading, so the
    // meter rule takes its last-done reading from the newest such entry dated after the last service, else from the interval.
    const newerEntry = (a: LogEntry, b: LogEntry) => a.service_date.localeCompare(b.service_date) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
    const latestEntry = new Map<string, LogEntry>()
    const latestReadingEntry = new Map<string, LogEntry>()
    for (const entry of equipment.service_log) {
      if (entry.interval_id === null) continue
      const current = latestEntry.get(entry.interval_id); if (!current || newerEntry(entry, current) > 0) latestEntry.set(entry.interval_id, entry)
      if (entry.meter_reading !== null) { const read = latestReadingEntry.get(entry.interval_id); if (!read || newerEntry(entry, read) > 0) latestReadingEntry.set(entry.interval_id, entry) }
    }
    const meterRows = equipment.intervals.flatMap((interval): Array<{ due: Due; amount: number }> => {
      const machine = machines.get(interval.equipment_id); const reading = latestReading.get(interval.equipment_id)
      if (!interval.is_active || interval.every_meter === null || !machine || machine.status !== 'active' || !reading) return []
      const unsynced = latestReadingEntry.get(interval.id)
      // On or after the last service day: the server picks the newest reading-bearing entry by date, then entry time, then id,
      // so a second service later the same day is that entry, and on the synced day the entry's reading is the interval's own.
      const lastDoneReading = unsynced && unsynced.service_date >= (interval.last_done_on ?? '') ? unsynced.meter_reading! : interval.last_done_reading
      const amount = Math.round((reading.reading - (lastDoneReading ?? 0) - interval.every_meter) * 100) / 100
      if (amount < 0) return []
      return [{ due: { farm_id: interval.farm_id, equipment_id: interval.equipment_id, interval_id: interval.id, reason: 'meter', overdue_amount: amount }, amount }]
    })
    const calendarRows = equipment.intervals.flatMap((interval): Array<{ due: Due; amount: number }> => {
      const machine = machines.get(interval.equipment_id)
      if (!interval.is_active || interval.every_months === null || !machine || machine.status !== 'active') return []
      const unsynced = latestEntry.get(interval.id)
      const lastServiceOn = [interval.last_done_on ?? machine.created_at.slice(0, 10), unsynced?.service_date ?? ''].sort()[1]
      const dueOn = addMonthsClamped(lastServiceOn, interval.every_months)
      if (dueOn > today) return []
      const amount = daysBetween(dueOn, today)
      return [{ due: { farm_id: interval.farm_id, equipment_id: interval.equipment_id, interval_id: interval.id, reason: 'calendar', overdue_amount: amount }, amount }]
    })
    const judged = [...meterRows, ...calendarRows]
    // One card per interval: an interval with both a meter and a calendar rule can be due on both, and recording the service
    // resets the one interval. The overdue row represents it; between equals the meter row does, as the due-generation SQL orders.
    const representative = new Map<string, { due: Due; amount: number }>()
    const rank = (entry: { due: Due; amount: number }) => (entry.amount > 0 ? 0 : 2) + (entry.due.reason === 'meter' ? 0 : 1)
    for (const entry of judged) { const current = representative.get(entry.due.interval_id); if (!current || rank(entry) < rank(current)) representative.set(entry.due.interval_id, entry) }
    for (const { due, amount } of representative.values()) {
      const machine = machines.get(due.equipment_id); const interval = intervals.get(due.interval_id)
      if (!machine || !interval) continue
      // An interval reached exactly (amount 0) is due now, not late. Any positive amount is late, however small; rounding is for
      // display only.
      const overdue = amount > 0
      const unit = due.reason === 'meter' ? (machine.meter_unit === 'miles' ? 'mile' : 'hour') : 'day'
      const badge = !overdue ? 'Due now' : amount < 1 ? `Less than 1 ${unit} over` : `${plural(Math.round(amount), unit)} over`
      items.push({ id: `service:${due.interval_id}`, kind: 'service', title: overdue ? 'Service overdue' : 'Service due', detail: `${machine.name} · ${interval.name}`, badge, urgency: overdue ? 'overdue' : 'due', to: `/equipment?machine=${machine.id}&service=${interval.id}` })
      shownServiceIntervalIds.add(due.interval_id)
    }
  }
  if (equipment && canAccessFarmModule(profile, 'tasks')) {
    type Task = EquipmentTasksWorkspace['tasks'][number]
    const generatedElsewhere = (task: Task) => (task.source === 'service_interval' && task.interval_id !== null && shownServiceIntervalIds.has(task.interval_id)) || (task.source === 'program' && task.program_assigned_pass_id !== null && shownPassIds.has(task.program_assigned_pass_id.toLowerCase()))
    // A pass's generated task follows the pass's queued outcome until the sync lands: closed with an applied, skipped, cancelled
    // or unscheduled pass, dated by a queued reschedule.
    const queuedOutcome = (task: Task) => (task.source === 'program' && task.program_assigned_pass_id !== null ? pending?.get(task.program_assigned_pass_id.toLowerCase()) : undefined) ?? null
    const closedOffline = (task: Task) => { const outcome = queuedOutcome(task); return outcome !== null && outcome.kind !== 'rescheduled' }
    const dueOnOf = (task: Task) => { const outcome = queuedOutcome(task); return outcome?.kind === 'rescheduled' ? outcome.dueOn : task.due_on }
    const due = equipment.tasks.filter((task) => task.status !== 'done' && !closedOffline(task) && dueOnOf(task) !== null && dueOnOf(task)! <= today && !generatedElsewhere(task)).sort((a, b) => (dueOnOf(a) ?? '').localeCompare(dueOnOf(b) ?? '') || a.title.localeCompare(b.title))
    for (const task of due) {
      const dueOn = dueOnOf(task)!
      const overdue = dueOn < today
      items.push({ id: `task:${task.id}`, kind: 'task', title: overdue ? 'Task overdue' : 'Task due today', detail: task.title, badge: overdue ? `${plural(daysBetween(dueOn, today), 'day')} late` : null, urgency: overdue ? 'overdue' : 'due', to: `/tasks?task=${task.id}` })
    }
  }
  if (notifications) {
    // A pass rescheduled and reached again can carry two unread reminders (the dedupe key includes the date); one row per pass.
    const listedPassIds = new Set<string>()
    for (const notification of unread) {
      const link = notification.link!
      const passId = passIdOf(link)
      if (link.startsWith('/programs') && passId !== null && listedPassIds.has(passId)) continue
      if (passId !== null) listedPassIds.add(passId)
      if (link.startsWith('/programs') && canAccessFarmModule(profile, 'programs') && passAlertIsOpen(link)) {
        const dueOn = passId === null ? null : passDueOn.get(passId) ?? null
        const overdue = dueOn !== null && dueOn < today
        items.push({ id: `program:${notification.id}`, kind: 'program', title: overdue ? 'Program pass overdue' : 'Program pass due', detail: notification.title, badge: overdue ? `${plural(daysBetween(dueOn, today), 'day')} late` : null, urgency: overdue ? 'overdue' : 'due', to: link })
      }
      else if (link.startsWith('/grain') && canAccessFarmModule(profile, 'grain')) items.push({ id: `grain_alert:${notification.id}`, kind: 'grain_alert', title: 'Grain alert', detail: notification.title, badge: null, urgency: 'info', to: link })
    }
  }
  if (inventory && canAccessFarmModule(profile, 'inventory')) {
    const onHand = new Map(inventory.on_hand.map((row) => [row.product_id, row.quantity]))
    const low = inventory.products.filter((product) => product.is_active && isLowOnHand(onHand.get(product.id) ?? 0)).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    for (const product of low) { const left = onHand.get(product.id) ?? 0; items.push({ id: `low_inventory:${product.id}`, kind: 'low_inventory', title: 'Low inventory', detail: product.name, badge: `${quantity.format(left)} ${unitLabels[product.inventory_unit] ?? product.inventory_unit} left`, urgency: 'due', to: `/inventory?product=${product.id}` }) }
  }
  return items.sort((a, b) => urgencyOrder[a.urgency] - urgencyOrder[b.urgency])
}

export type TodaySprayCard = { level: SprayLevel; headline: string; details: string[]; conditions: string; fieldName: string }

export type TodayGrainLine = { headline: string; detail: string; to: string; state: unknown; estimateId: string }
const bidDay = (date: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00.000Z`))
const centsChange = (delta: number) => { const cents = Math.round(Math.abs(delta) * 100); return cents === 0 ? 'unchanged' : `${delta > 0 ? 'up' : 'down'} ${cents}¢` }
/** The latest farmer-entered cash bid for the position's crop year and the one before it at the same elevator. A 2027 position
 * is never paired with today's 2026 spot bid; USDA feed rows never appear here (the same rules the position math follows). */
function latestLocalBids(workspace: GrainWorkspace, scope: PositionScope, today: string): { latest: CashBid; previous: CashBid | null } | null {
  const bids = cropYearBids(workspace, scope).filter(bid => bid.bid_date <= today)
  const latest = bids[0]
  if (!latest) return null
  return { latest, previous: bids.find((bid) => bid !== latest && bid.elevator === latest.elevator) ?? null }
}
/** One plain-English grain line for members who may open Grain (GOAL.md, FD-2): the selected marketing crop or, by default,
 * the newest crop year's position used by the Grain delivery tile. Percent sold is the shared marketed-percent rule (signed contract bushels over active
 * production, the number the plan and the alert rules use); the plan figure is the marketing plan's cumulative percent through
 * the farm's current month by the Overview's own rule; the bid is the latest farmer-entered cash
 * bid for the commodity with its change since the previous bid at the same elevator. The line opens the Overview on that
 * estimate so the two screens agree. Absent data is said plainly; without a production estimate there is no line. */
export function todayGrainLine(input: { profile: FarmAccessProfile; grain: GrainWorkspace | null; today: string; estimateId?: string }): TodayGrainLine | null {
  const { profile, grain, today } = input
  if (!grain || !canAccessFarmModule(profile, 'grain')) return null
  const estimate = grain.production_estimates.find(row => row.id === input.estimateId) ?? deliveryDefaultEstimate(grain.production_estimates)
  if (!estimate) return null
  const scope = scopeOf(estimate)
  const commodity = grain.fields.commodities.find((item) => item.id === scope.commodity_id)?.name ?? scope.commodity_id
  // An estimate kept for one operating entity or enterprise is that scope's position, not the farm's; the headline names it the
  // way the Overview's own scope label does, so a farm with several 2026 corn positions is never read as one whole-farm figure.
  const entity = scope.enterprise_label ?? (scope.operating_entity_id === null ? null : grain.fields.entities.find((item) => item.id === scope.operating_entity_id)?.name ?? 'one entity')
  const sold = Math.round(marketedPercent(grain, scope))
  const targets = grain.marketing_plan_targets.filter((target) => sameScope(target, scope))
  // The Overview's own rule (every target month, year included, through the farm's current month), so the plan figure here
  // is the one the farmer sees after tapping through.
  const planThrough = plannedPercentThroughDate(targets, today)
  const plan = targets.length === 0 ? 'No plan yet' : `Plan says ${Math.round(planThrough)}% by now`
  const bids = latestLocalBids(grain, scope, today)
  let bid = `No ${scope.crop_year}-crop local bid yet`
  if (bids) {
    const { latest, previous } = bids
    if (latest.cash_price !== null) {
      const change = previous?.cash_price != null ? `, ${centsChange(latest.cash_price - previous.cash_price)} since ${bidDay(previous.bid_date)}` : ''
      bid = `${latest.elevator} ${grainBidFormat.format(latest.cash_price)}${change}`
    } else if (latest.basis !== null) {
      const change = previous?.basis !== null && previous?.basis !== undefined ? `, ${centsChange(latest.basis - previous.basis)} since ${bidDay(previous.bid_date)}` : ''
      bid = `${latest.elevator} basis ${latest.basis >= 0 ? '+' : '−'}${grainBidFormat.format(Math.abs(latest.basis))}${change}`
    } else {
      bid = `${latest.elevator} · cash bid saved, basis not provided`
    }
  }
  return { headline: `${commodity} ${scope.crop_year}${entity === null ? '' : ` (${entity})`}: ${sold}% sold`, detail: `${plan} · ${bid}`, to: '/grain', state: todayGrainLineIntent(estimate.id), estimateId: estimate.id }
}

const dailyFor = (bundle: ForecastBundle, time: string) => bundle.daily.find((day) => day.date === time.slice(0, 10)) ?? bundle.daily[0]
const naiveWallClock = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/
/** The field's wall clock at an instant, in the forecast's own notation (a naive local time). The provider's IANA zone decides
 * when it is usable, so a daylight-saving change inside the cache's lifetime moves the clock as the field's own clocks move; the
 * UTC offset the provider reported at fetch time stands in only when the zone name cannot be resolved. Neither known, no clock.
 * The forecast's observation time is never used as a clock: the provider stamps its current conditions at the last observation
 * interval, which can sit up to a quarter hour behind the moment they were fetched. */
export function fieldWallClockNow(nowMs: number, timeZone: string | undefined, utcOffsetSeconds: number | undefined): string | null {
  const pad = (part: number) => String(part).padStart(2, '0')
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(nowMs))
      const part = (type: string) => parts.find((item) => item.type === type)?.value
      const year = part('year'); const month = part('month'); const day = part('day'); const hour = part('hour'); const minute = part('minute')
      if (year && month && day && hour && minute) return `${year}-${month}-${day}T${hour === '24' ? '00' : hour}:${minute}`
    } catch { /* An unknown zone name falls through to the offset. */ }
  }
  if (typeof utcOffsetSeconds !== 'number' || !Number.isFinite(utcOffsetSeconds)) return null
  const date = new Date(nowMs + utcOffsetSeconds * 1000)
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
}
const wallClockMs = (time: string) => naiveWallClock.test(time) ? fieldWallClockDate(time).getTime() : Date.parse(time)
const levelOrder: Record<SprayLevel, number> = { good: 0, caution: 1, poor: 2 }

/** The spray-window card from forecasts this browser already holds (the Weather page fetched and cached them). A forecast that is
 * missing or too old to act on is skipped, so Today never fetches or writes on its own; with no usable forecast the caller shows a
 * link to Weather instead. The field with the best current verdict is shown. */
export function todaySprayWindow(fields: readonly Field[], readForecast: (latitude: number, longitude: number) => ForecastBundle | null, nowMs: number): TodaySprayCard | null {
  let best: TodaySprayCard | null = null
  for (const field of fields) {
    if (!field.is_active || field.latitude === null || field.longitude === null) continue
    const bundle = readForecast(field.latitude, field.longitude)
    if (!bundle || !isActionablyFresh(bundle, nowMs)) continue
    // Judge the window from the field's wall clock now, placed from this instant and the field's zone (or its offset), not from
    // the moment the forecast was fetched or the observation's own stamp. A forecast saved before the zone and offset were
    // recorded cannot place the clock and is not judged; the caller's Weather link stands in until the Weather page saves a
    // current one. The conditions are the fetched current observation until an hourly sample newer than it has arrived (an
    // hourly row at or before now but after the observation), and hours already passed never count.
    const now = fieldWallClockNow(nowMs, bundle.timezone, bundle.utc_offset_seconds)
    if (now === null) continue
    const nowAt = wallClockMs(now); const observedAt = wallClockMs(bundle.current.time)
    const sample = [...bundle.hourly].filter((hourly) => wallClockMs(hourly.time) <= nowAt && wallClockMs(hourly.time) > observedAt).sort((a, b) => wallClockMs(b.time) - wallClockMs(a.time))[0] ?? bundle.current
    const day = dailyFor(bundle, now)
    const ctx = { now, hourly: bundle.hourly, sunrise: day?.sunrise ?? null, sunset: day?.sunset ?? null }
    const verdict = evaluateSprayWindow(sample, ctx)
    const window = bestWindowToday(bundle.hourly, ctx)
    // "Until" is only honest when the best window is the one the farmer is standing in: it must begin by the next hourly mark.
    // Good conditions now with an unsafe hour before a later good run are reported as good now, with the later opening named
    // separately, so the gap is never presented as sprayable.
    const windowIsNow = window !== null && wallClockMs(window.start) - nowAt <= 3_600_000
    // Conditions are only "good now" in daylight: the same sunrise-to-sunset bounds that shape the day's windows gate the current
    // verdict, so calm air before dawn or after dusk is never shown green. In the dark the card names the next daylight opening,
    // or says the day's daylight is spent, at the caution level.
    const dark = !daylight(now, ctx.sunrise, ctx.sunset)
    const level: SprayLevel = verdict.level === 'good' && dark ? 'caution' : verdict.level
    const headline = verdict.level === 'good'
      ? dark ? (window ? `Spray window opens at ${formatHour(window.start)}` : 'No daylight left to spray today') : window && windowIsNow ? `Good spray window until ${formatHour(window.end)}` : 'Good spray conditions right now'
      : window ? `Spray window opens at ${formatHour(window.start)}` : verdict.level === 'caution' ? 'Use caution spraying today' : 'No good spray window today'
    const rainChance = day?.precipitation_probability_max ?? null
    const details = [`Wind ${formatMph(sample.wind_speed_mph)} ${compassLabel(sample.wind_direction_degrees)}`, rainChance === null ? 'Rain chance unknown' : rainChance < 30 ? 'No rain expected' : `${Math.round(rainChance)}% rain chance`]
    if (verdict.level === 'good' && !dark && window && !windowIsNow) details.push(`Next window opens at ${formatHour(window.start)}`)
    const card: TodaySprayCard = { level, headline, details, fieldName: field.name,
      conditions: Math.round(sample.temperature_f) + '°F' + (day && day.precipitation_sum_in > 0 ? ' · ' + day.precipitation_sum_in.toFixed(2) + ' in forecast' : '') }
    if (!best || levelOrder[card.level] < levelOrder[best.level]) best = card
  }
  return best
}
