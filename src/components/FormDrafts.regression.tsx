import { Window } from 'happy-dom'
import React, { createElement } from 'react'
import { act } from 'react'
import { DraftBoundary, DraftSession, FormDraftsProvider, useDraftLock, useFormDrafts } from './FormDrafts'

function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message) }
const win = new Window({ url: 'http://farmrx.test/' })
Object.assign(globalThis, { React, window: win, document: win.document, HTMLElement: win.HTMLElement, Node: win.Node, Event: win.Event, IS_REACT_ACT_ENVIRONMENT: true })
const { createRoot } = await import('react-dom/client')
let observed = 'unset'
const readObserved = () => observed
function Probe({ write = false }: { write?: boolean }) {
  const drafts = useFormDrafts()
  const value = drafts?.get<{ value: string }>('task:new')?.value ?? 'empty'
  if (write) drafts?.set('task:new', { value: 'unfinished' })
  observed = value
  return createElement('p', null, value)
}

const container = document.createElement('div')
document.body.append(container)
const root = createRoot(container)
await act(async () => { root.render(createElement(FormDraftsProvider, null, createElement(Probe, { write: true }))) })
await act(async () => { root.render(createElement(FormDraftsProvider, null, createElement(Probe))) })
assert(readObserved() === 'unfinished', 'A provider must keep an unfinished form when its route child remounts.')
await act(async () => { root.unmount() })
const nextRoot = createRoot(container)
await act(async () => { nextRoot.render(createElement(FormDraftsProvider, null, createElement(Probe))) })
assert(readObserved() === 'empty', 'A new provider session must not inherit the prior session draft.')
let original!: ReturnType<typeof useDraftLock>
function Saving() { original = useDraftLock('rain'); return null }
await act(async () => { nextRoot.render(<FormDraftsProvider><Saving /></FormDraftsProvider>) })
await act(async () => { assert(original.current.acquire() && !original.current.acquire(), 'Only one save may start.') })
await act(async () => { nextRoot.render(<FormDraftsProvider><DraftBoundary name="rain"><Probe /></DraftBoundary></FormDraftsProvider>) })
assert(container.textContent?.includes('Finishing'), 'A remounted form waits for the first request.')
await act(async () => { original.current.release() })
assert(container.textContent === 'empty', 'The new form renders once the first request finishes.')
const openFarm = async (user: string, scope?: string, write = false) => act(async () => {
  nextRoot.render(<DraftSession key={user}>{scope
    ? <FormDraftsProvider key={scope} scope={scope}><Probe write={write} /></FormDraftsProvider>
    : <p>Checking farm</p>}</DraftSession>)
})
await openFarm('one', 'north:1', true)
await openFarm('one')
await openFarm('one', 'north:1')
assert(readObserved() === 'unfinished', 'Reconnecting to the same verified farm keeps the draft.')
await openFarm('one', 'north:2')
assert(readObserved() === 'empty', 'New permissions must not restore an old draft.')
await openFarm('one', 'north:2', true)
await openFarm('one', 'south:2')
assert(readObserved() === 'empty', 'Another farm must start empty.')
await openFarm('one', 'north:2')
assert(readObserved() === 'empty', 'Switching back must not resurrect older drafts.')
await openFarm('one', 'north:2', true)
await openFarm('two', 'north:2')
assert(readObserved() === 'empty', 'Changing account must clear the session.')
await act(async () => { nextRoot.unmount() })
container.remove()
win.close()
console.log('Form draft session scope regression passed')
