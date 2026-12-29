import type { GrainEmailCandidate } from "./grainEmailDelivery.ts"

const baseDay = new Date()
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(baseDay)
const datePlus = (iso: string, days: number) => new Date(Date.parse(iso + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10)
const reminder = datePlus(today, 7)
const farmId = "00000000-0000-4000-8000-000000000001"
const ownerId = "00000000-0000-4000-8000-000000000002"
const targetId = "00000000-0000-4000-8000-000000000005"
const deliveryId = "00000000-0000-4000-8000-000000000003"
const leaseId = "00000000-0000-4000-8000-000000000004"
const candidate: GrainEmailCandidate = {
  farm_id: farmId, owner_id: ownerId, access_epoch: 7,
  active_lease: leaseId, approved_emails: [],
  kind: "target_deadline", source_id: targetId,
  event_key: `deadline:${targetId}:${reminder}:seven-days`, observation_id: null,
  crop_year: Number(today.slice(0, 4)) + 1, commodity_name: "Yellow Corn",
  reminder_date: reminder, report_name: null, threshold: null, direction: null,
  bid_price: null, bid_date: null, marketed_pct: null, today,
}
function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message) }

Deno.test("scheduler HTTP handler delivers privately, idempotently, and reports provider failure", async () => {
  const savedServe = Deno.serve
  const savedGet = Deno.env.get
  const savedFetch = globalThis.fetch
  let emailHandler: ((request: Request) => Response | Promise<Response>) | undefined
  let schedulerHandler: ((request: Request) => Response | Promise<Response>) | undefined
  let claimAvailable = true
  let current: GrainEmailCandidate | null = { ...candidate }
  let failProvider = false
  let providerCalls = 0
  let pending: unknown = null
  let needsReview = false
  let loseReceipt = false
  let revokeOnSave = false
  let removeCopyOnSave = false
  const sent: Array<Record<string, unknown>> = []
  const env: Record<string, string> = {
    SUPABASE_URL: "https://farmrx-test.supabase.invalid",
    SUPABASE_ANON_KEY: "synthetic-anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-key",
    SCHEDULER_SECRET: "synthetic-scheduler-secret",
    RESEND_API_KEY: "synthetic-resend-key",
    GRAIN_ALERT_FROM: "Farm Rx <alerts@croprxsolutions.com>",
  }
  Deno.serve = ((handler: (request: Request) => Response | Promise<Response>) => {
    if (!emailHandler) emailHandler = handler
    else schedulerHandler = handler
    return {} as Deno.HttpServer
  }) as typeof Deno.serve
  Deno.env.get = (key: string) => env[key]
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    if (url === "https://api.resend.com/emails") {
      assert(new Headers(init?.headers).get("idempotency-key") === "grain/" + deliveryId, "Use the same provider key when a claim is retried.")
      providerCalls++
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      sent.push(body)
      return failProvider ? new Response("synthetic provider outage", { status: 503 }) : Response.json({ id: "synthetic-email-id" })
    }
    if (!url.startsWith(env.SUPABASE_URL)) throw new Error(`Unexpected network request ${url}`)
    const pathname = new URL(url).pathname
    const payload = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
    const row = <T>(value: T) => Response.json(value)
    if (pathname === "/auth/v1/user") return row({ id: ownerId, email: "owner@example.com", email_confirmed_at: "2026-12-01T00:00:00Z" })
    if (pathname === `/auth/v1/admin/users/${ownerId}`) return row({ user: { id: ownerId, email: "owner@example.com", email_confirmed_at: "2026-12-01T00:00:00Z" } })
    if (pathname === "/rest/v1/rpc/run_scheduled_alert_sweep") return row({ farm_failure_count: 0 })
    if (pathname === "/rest/v1/rpc/record_scheduled_spray_window") return row({})
    if (pathname === "/rest/v1/rpc/get_current_farm_access_epochs") return row([{ farm_id: farmId, access_epoch: 7 }])
    if (pathname === "/rest/v1/rpc/grain_email_candidates") {
      if (payload.p_farm_id) return row(current)
      return row([{ ...candidate, active_lease: null, approved_emails: ["removed@example.com"] }])
    }
    if (pathname === "/rest/v1/rpc/claim_grain_email") {
      if (!claimAvailable || payload.p_farm_id !== farmId || payload.p_event_key !== candidate.event_key || payload.p_owner_id !== ownerId || payload.p_access_epoch !== 7) return row(null)
      claimAvailable = false
      return row({ delivery_id: deliveryId, lease_id: leaseId, pending_copy: pending })
    }
    if (pathname === "/rest/v1/fields") return row([])
    if (pathname === "/rest/v1/farm_memberships") return row({ role: "owner", status: "active" })
    if (pathname === "/rest/v1/farms") return row({ time_zone: "America/Chicago" })
    if (pathname === "/rest/v1/marketing_plan_targets") return row({ id: targetId, deadline: reminder, commodity_id: "corn_yellow" })
    if (pathname === "/rest/v1/grain_email_deliveries") {
      if (payload.sent_at && loseReceipt) return new Response("receipt lost", { status: 503 })
      if ("pending_copy" in payload) pending = payload.pending_copy
      if (payload.review_needed) needsReview = true
      if (payload.pending_copy && revokeOnSave) current = null
      if (payload.pending_copy && removeCopyOnSave && current) current = { ...current, approved_emails: [] }
      return row({ id: deliveryId })
    }
    if (pathname.endsWith("/functions/v1/send-push")) return row({ sent: 0, failed: 0 })
    throw new Error(`Unexpected Supabase request ${init?.method ?? "GET"} ${pathname}`)
  }
  try {
    await import("../deliver-grain-alert/index.ts")
    await import("../scheduled-alert-sweep/index.ts")
    assert(emailHandler && schedulerHandler, "Both real Deno HTTP handlers must register.")
    const actualEmailHandler = emailHandler!
    const actualSchedulerHandler = schedulerHandler!
    const schedule = (key = "synthetic-scheduler-secret") => actualSchedulerHandler(new Request("https://local.test/sweep", { method: "POST", headers: { "x-scheduler-key": key } }))
    const first = await schedule()
    assert(first.status === 200, `An authorized scheduled request must succeed. ${first.status} ${await first.text()}`)
    assert(Number(providerCalls) === 1, "Closed-app scheduler must send exactly one provider request.")
    const body = sent[0]!
    assert((body.to as string[])[0] === "owner@example.com", "The current owner is the only default recipient.")
    assert(!body.bcc, "An address removed before the final owner check must not get a copy.")
    const dueDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(reminder + "T00:00:00Z"))
    assert(/Yellow Corn/.test(String(body.text)) && String(body.text).includes(dueDate), "Grower email includes a readable due date and crop.")
    assert(!String(body.text).includes("corn_yellow") && !String(body.text).includes(targetId), "Internal commodity IDs and row IDs stay out of email.")
    const unauthorized = await schedule("wrong-synthetic-key")
    assert(unauthorized.status === 401 && Number(providerCalls) === 1, "An unauthorized schedule request must not send.")

    const headers = new Headers({ authorization: "Bearer synthetic-owner-token", "content-type": "application/json", "x-farm-rx-expected-user-id": ownerId, "x-farm-rx-access-epochs": JSON.stringify({ [farmId]: 7 }) })
    const opened = await actualEmailHandler(new Request("https://local.test/deliver", { method: "POST", headers, body: JSON.stringify({ alertKey: candidate.event_key, kind: "target_deadline", farmId, targetId }) }))
    assert(opened.status === 200 && providerCalls === 1, "Opening Grain after the scheduled email must suppress its duplicate.")

    claimAvailable = true
    revokeOnSave = true
    assert((await schedule()).status === 200 && Number(providerCalls) === 1, "Revocation after saving the copy must still prevent dispatch.")
    revokeOnSave = false
    pending = null
    claimAvailable = true
    current = { ...candidate, approved_emails: ["remove-before-send@example.com"] }
    removeCopyOnSave = true
    assert((await schedule()).status === 503 && needsReview && Number(providerCalls) === 1, "A copy removed at the last check must stop the entire provider request.")
    removeCopyOnSave = false
    needsReview = false
    claimAvailable = true
    current = { ...candidate, access_epoch: 8 }
    const stale = await schedule()
    assert(stale.status === 200 && providerCalls === 1, "An access epoch changed during delivery must suppress the stale alert.")
    claimAvailable = true
    current = { ...candidate, active_lease: null }
    assert((await schedule()).status === 200 && Number(providerCalls) === 1, "Never use a lost claim.")
    current = { ...candidate, approved_emails: ["office@example.com", "OWNER@example.com"] }
    claimAvailable = true
    failProvider = true
    const failed = await schedule()
    assert(JSON.stringify(sent[1]?.bcc) === '["office@example.com"]', "Only current, distinct approved contacts get a private copy.")
    assert(failed.status === 503 && Number(providerCalls) === 2, "A provider outage must fail the scheduled HTTP run visibly.")
    assert(pending && !JSON.stringify(pending).includes("@example.com"), "Pending wording must not store addresses.")
    failProvider = false
    loseReceipt = true
    claimAvailable = true
    current = { ...current, today: datePlus(today, 1) }
    assert((await schedule()).status === 503, "A lost receipt must be visible to the scheduler.")
    claimAvailable = true
    loseReceipt = false
    current = { ...current, today: datePlus(today, 2) }
    assert((await schedule()).status === 200 && !pending, "The original receipt can be finished after midnight.")
    assert(JSON.stringify(sent[1]) === JSON.stringify(sent[2]) && JSON.stringify(sent[2]) === JSON.stringify(sent[3]), "Retries keep the exact provider payload.")
    claimAvailable = true
    failProvider = true
    await schedule()
    claimAvailable = true
    current = { ...current, approved_emails: [] }
    failProvider = false
    assert((await schedule()).status === 503 && needsReview && Number(providerCalls) === 5, "Changed recipients must stop replay and require reconciliation.")
  } finally {
    Deno.serve = savedServe
    Deno.env.get = savedGet
    globalThis.fetch = savedFetch
  }
})
