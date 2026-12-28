import { createContext, useContext, useRef, type ReactNode } from 'react'

export type InSessionFormDraft = Record<string, unknown>

export interface InSessionFormDrafts {
  get<T extends InSessionFormDraft>(key: string): T | null
  set<T extends InSessionFormDraft>(key: string, draft: T): void
  clear(key: string): void
}

const FormDraftsContext = createContext<InSessionFormDrafts | null>(null)

export function FormDraftsProvider({ children }: { children: ReactNode }) {
  const drafts = useRef(new Map<string, InSessionFormDraft>())
  const store = useRef<InSessionFormDrafts>({
    get: <T extends InSessionFormDraft>(key: string) => (drafts.current.get(key) as T | undefined) ?? null,
    set: (key, draft) => { drafts.current.set(key, draft) },
    clear: key => { drafts.current.delete(key) },
  })
  return <FormDraftsContext.Provider value={store.current}>{children}</FormDraftsContext.Provider>
}

/** Standalone module renders keep their existing behavior when no application provider exists. */
export function useFormDrafts() { return useContext(FormDraftsContext) }
