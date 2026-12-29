import { supabase } from '../lib/supabaseClient'

export const OPERATIONAL_INTEGRITY_UPDATE_MESSAGE = 'This control arrives with the next database update. Reload the app after the update.'

type ProbeError = { code?: unknown; message?: unknown } | null

export function capabilityFromProbe(error: ProbeError): boolean {
  if (error === null) return true
  const message = typeof error.message === 'string' ? error.message.toLowerCase() : ''
  return (error.code === '42501' || error.code === 'P0001') && (message.includes('authentication is required') || message.includes('permission to edit this farm'))
}

export function cachedCapabilityProbe(probe: () => PromiseLike<{ status: number; error: ProbeError }>) {
  let cached: Promise<boolean> | null = null
  return () => {
    cached ??= Promise.resolve().then(probe).then(({ status, error }) => {
      // PostgREST resolves network failures with status zero. A later visit can retry.
      if (status === 0 || status === 408 || status === 429 || status >= 500) { cached = null; return false }
      return capabilityFromProbe(error)
    }).catch(() => { cached = null; return false })
    return cached
  }
}

export const getOperationalIntegrityCapability = cachedCapabilityProbe(() =>
  supabase.rpc('operational_integrity_capability_probe', { p_farm_id: crypto.randomUUID() }))
