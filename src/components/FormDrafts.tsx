import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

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

// Rechecking access on reconnect temporarily unmounts the whole farm. Keep one
// in-memory store per signed-in session and reuse it only for the same verified scope.
type DraftSlot = { scope: string; store: InSessionFormDrafts }
const DraftSessionContext = createContext<RefObject<DraftSlot | null> | null>(null)

export function DraftSession({ children }: { children: ReactNode }) {
  const slot = useRef<DraftSlot | null>(null)
  return <DraftSessionContext.Provider value={slot}>{children}</DraftSessionContext.Provider>
}

function createDraftStore(): InSessionFormDrafts {
  const drafts = new Map<string, InSessionFormDraft>()
  return {
    pending: new Map(), showSaving() {},
    get: <T extends InSessionFormDraft>(key: string) => (drafts.get(key) as T | undefined) ?? null,
    set: (key, draft) => { drafts.set(key, draft) },
    clear: key => { drafts.delete(key) },
  }
}

export function FormDraftsProvider({ children, scope = '' }: { children: ReactNode; scope?: string }) {
  const slot = useContext(DraftSessionContext)
  const [store] = useState(() => slot?.current?.scope === scope ? slot.current.store : createDraftStore())
  const [saving, showSaving] = useState(store.pending.size > 0)
  useLayoutEffect(() => {
    if (slot) slot.current = { scope, store }
    store.showSaving = showSaving
    showSaving(store.pending.size > 0)
    return () => { store.showSaving = () => {} }
  }, [scope, slot, store])
  return <FormDraftsContext.Provider value={store}>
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
