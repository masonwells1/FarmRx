import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

import type { SubmitLock } from '../lib/submitLock'

export type InSessionFormDraft = Record<string, unknown>

export interface InSessionFormDrafts {
  pending: Map<string, Promise<void>>
  showSaving(active: boolean): void
  get<T extends InSessionFormDraft>(key: string): T | null
  set<T extends InSessionFormDraft>(key: string, draft: T): void
  clear(key: string): void
}

const SavingContext = createContext(false)
export function useSavingRecord() { return useContext(SavingContext) }

const FormDraftsContext = createContext<InSessionFormDrafts | null>(null)

export function FormDraftsProvider({ children }: { children: ReactNode }) {
  const [saving, showSaving] = useState(false)
  const drafts = useRef(new Map<string, InSessionFormDraft>())
  const store = useRef<InSessionFormDrafts>({
    pending: new Map(), showSaving,
    get: <T extends InSessionFormDraft>(key: string) => (drafts.current.get(key) as T | undefined) ?? null,
    set: (key, draft) => { drafts.current.set(key, draft) },
    clear: key => { drafts.current.delete(key) },
  })
  return <FormDraftsContext.Provider value={store.current}>
    <SavingContext.Provider value={saving}>{children}</SavingContext.Provider>
  </FormDraftsContext.Provider>
}

/** Standalone module renders keep their existing behavior when no application provider exists. */
export function useFormDrafts() { return useContext(FormDraftsContext) }

// On a route change the form unmounts, but its save may still be in flight.
// Reopening that form must wait until the original save keeps or clears its draft.
export function DraftBoundary({ name, children }: { name: string; children: ReactNode }) {
  const session = useFormDrafts()
  const [waiting, setWaiting] = useState(() => session?.pending.get(name))
  useEffect(() => {
    if (waiting) void waiting.then(() => setWaiting(undefined))
  }, [waiting])
  return waiting ? <p role="status">Finishing your previous save…</p> : children
}

export function useDraftLock(name: string) {
  const session = useFormDrafts()
  const done = useRef<(() => void) | undefined>(undefined)
  const [, setSaving] = useState(false)
  return useRef<SubmitLock>({
    get locked() { return !!done.current },
    acquire() {
      if (done.current || session?.pending.has(name)) return false
      const pending = new Promise<void>((resolve) => { done.current = resolve })
      session?.pending.set(name, pending)
      session?.showSaving(true)
      setSaving(true)
      return true
    },
    release() {
      if (!done.current) return
      session?.pending.delete(name)
      if (session && !session.pending.size) session.showSaving(false)
      done.current()
      done.current = undefined
      setSaving(false)
    },
  })
}
