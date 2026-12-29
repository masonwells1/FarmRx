import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { runWithRetainedExpectedOwnerAccess } from './grainAlertAccessFence.ts'
import { grainEmailCopy, type GrainEmailDetails } from './grainEmailCopy.ts'

export interface GrainEmailCandidate extends GrainEmailDetails {
  farm_id: string
  owner_id: string
  access_epoch: number
  source_id: string
  observation_id: string | null
  event_key: string
  active_lease: string | null
  approved_emails: string[]
}

type PendingCopy = { subject: string; text: string; routing: string }
type Config = { from: string; apiKey: string }
type Scope = Pick<GrainEmailCandidate, 'farm_id' | 'kind' | 'source_id'>
type MailResult = 'sent' | 'duplicate' | 'stale'

export async function currentGrainEmail(admin: SupabaseClient, scope: Scope, signal: AbortSignal) {
  const { data, error } = await admin.rpc('grain_email_candidates', {
    p_farm_id: scope.farm_id, p_kind: scope.kind, p_source_id: scope.source_id,
  }).abortSignal(signal).maybeSingle<GrainEmailCandidate>()
  if (error) throw error
  return data
}

function validEmail(value: unknown): value is string {
  return typeof value === 'string' && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value)
}

// Both entry points use the same server-derived event and delivery ID. A lost
// provider response must never turn into a second email on the next sweep.
export async function deliverGrainEmail(
  admin: SupabaseClient, row: GrainEmailCandidate, config: Config, signal: AbortSignal,
  retainsCallerAccess?: () => Promise<boolean>,
): Promise<MailResult> {
  if (!config.apiKey || !/^Farm Rx <[a-z0-9._+-]+@(?:[a-z0-9-]+\.)*croprxsolutions\.com>$/i.test(config.from)) {
    throw new Error('A verified Farm Rx sender is required')
  }
  const { data: claim, error } = await admin.rpc('claim_grain_email', {
    p_farm_id: row.farm_id, p_event_key: row.event_key, p_owner_id: row.owner_id, p_access_epoch: row.access_epoch,
  }).abortSignal(signal).maybeSingle<{delivery_id: string; lease_id: string; pending_copy: PendingCopy | null}>()
  if (error) throw error
  if (!claim) return 'duplicate'

  const { data, error: ownerError } = await admin.auth.admin.getUserById(row.owner_id)
  if (ownerError) throw ownerError
  const owner = data.user
  if (owner?.id !== row.owner_id || !validEmail(owner.email) || !owner.email_confirmed_at ||
      (owner.banned_until && Date.parse(owner.banned_until) > Date.now())) return 'stale'
  const to = owner.email

  const currentForClaim = async () => {
    const current = await currentGrainEmail(admin, row, signal)
    return current && current.event_key === row.event_key && current.owner_id === owner.id &&
      current.access_epoch === row.access_epoch && current.active_lease === claim.lease_id ? current : null
  }
  const prepare = await currentForClaim()
  if (!prepare) return 'stale'
  const envelopeFor = (current: GrainEmailCandidate) => {
    const bcc = new Set<string>()
    for (const address of current.approved_emails) {
      if (!validEmail(address)) throw new Error('Invalid alert recipient')
      if (address.toLowerCase() !== to.toLowerCase()) bcc.add(address.toLowerCase())
    }
    return { from: config.from, to: [to], ...(bcc.size ? { bcc: [...bcc].sort() } : {}) }
  }
  const envelope = envelopeFor(prepare)
  const bytes = new TextEncoder().encode(JSON.stringify(envelope))
  const routing = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))))
  const receipt = (patch: Record<string, unknown>) => admin.from('grain_email_deliveries').update(patch)
    .eq('id', claim.delivery_id).eq('lease', claim.lease_id).is('sent_at', null).eq('review_needed', false)
  const hold = async (): Promise<never> => {
    const held = await receipt({ review_needed: true, pending_copy: null }).select('id').abortSignal(signal).single()
    if (held.error || !held.data) throw new Error('Could not hold changed grain alert')
    throw new Error('Grain email recipients changed. Reconcile the receipt before resending.')
  }
  // Freeze only the wording and a fingerprint, never a second list of addresses.
  // A lost response must be replayed byte for byte, even after midnight.
  const copy = claim.pending_copy ?? { ...grainEmailCopy(prepare), routing }
  if (copy.routing !== routing) return hold()
  if (!claim.pending_copy) {
    const saved = await receipt({ pending_copy: copy }).is('pending_copy', null).select('id').abortSignal(signal).single()
    if (saved.error || !saved.data) throw new Error('Unable to save grain email before delivery')
  }
  const body = JSON.stringify({ ...envelope, subject: copy.subject, text: copy.text })
  const provider = await runWithRetainedExpectedOwnerAccess(
    async () => {
      if (signal.aborted || (retainsCallerAccess && !await retainsCallerAccess())) return false
      const current = await currentForClaim()
      if (!current || signal.aborted) return false
      if (JSON.stringify(envelopeFor(current)) !== JSON.stringify(envelope)) return hold()
      return true
    },
    () => fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
      headers: { Authorization: 'Bearer ' + config.apiKey, 'Content-Type': 'application/json', 'Idempotency-Key': 'grain/' + claim.delivery_id },
      body,
    }),
  )
  if (!provider.allowed) return 'stale'
  if (!provider.value.ok || !(await provider.value.json())?.id) throw new Error('Grain email was not confirmed')
  const savedReceipt = await receipt({ sent_at: new Date().toISOString(), pending_copy: null }).select('id').abortSignal(signal).single()
  if (savedReceipt.error || !savedReceipt.data) throw new Error('Grain email receipt was not saved')
  return 'sent'
}

export async function runGrainEmailSweep(admin: SupabaseClient, config: Config, signal: AbortSignal) {
  const limit = 20
  const { data, error } = await admin.rpc('grain_email_candidates').limit(limit + 1).abortSignal(signal)
  if (error || !Array.isArray(data)) throw new Error('Grain email candidates unavailable')
  const result = { sent: 0, duplicate: 0, stale: 0, failed: 0, more: data.length > limit }
  for (const row of data.slice(0, limit) as GrainEmailCandidate[]) {
    signal.throwIfAborted()
    try {
      const outcome = await deliverGrainEmail(admin, row, config, signal)
      result[outcome]++
    } catch {
      result.failed++
    }
    // Space provider calls and let a failed farm yield to the next one.
    if (row !== data[data.length - 1]) await new Promise(resolve => setTimeout(resolve, 550))
  }
  return result
}
