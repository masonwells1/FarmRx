import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useFarmAccess } from '../auth/FarmAccessContext'
import { canAccessFarmModule, type LoadedFarmAccessProfile } from '../auth/farmContext'
import { equipmentTasksRepository, fieldsRepository, grainServices, inventoryRepository } from '../data'
import { sameScope } from '../data/grain'
import { glyph } from './RecordGlyphs'

type Result = { name: string; detail: string; to: string; state?: { kind: 'grain-view'; contractId: string; estimateId: string } }

function searchSources(profile: LoadedFarmAccessProfile) {
  const { farmId, operationContext } = profile
  const sources: [string, () => Promise<Result[]>][] = []
  if (canAccessFarmModule(profile, 'fields')) sources.push(['Fields', async () => {
    const snapshot = await fieldsRepository.getSnapshot?.(operationContext)
    if (!snapshot || snapshot.data.farm.id !== farmId) throw new Error('Fields unavailable')
    return snapshot.data.fields.filter((row) => row.farm_id === farmId && row.is_active)
      .map((row) => ({ name: row.name, detail: ['Field', row.county, row.total_acres + ' ac'].filter(Boolean).join(' · '), to: '/fields/' + row.id }))
  }])
  if (canAccessFarmModule(profile, 'equipment')) sources.push(['Machines', async () => {
    const snapshot = await equipmentTasksRepository.getSnapshot?.(operationContext)
    if (!snapshot || snapshot.data.fields.farm.id !== farmId) throw new Error('Machines unavailable')
    return snapshot.data.equipment.filter((row) => row.farm_id === farmId && row.status === 'active')
      .map((row) => ({ name: row.name, detail: ['Machine', row.make, row.model].filter(Boolean).join(' · '), to: '/equipment?machine=' + row.id }))
  }])
  if (canAccessFarmModule(profile, 'inventory')) sources.push(['Products', async () => {
    const snapshot = await inventoryRepository.getSnapshot?.(operationContext)
    if (!snapshot || snapshot.data.fields.farm.id !== farmId) throw new Error('Products unavailable')
    return snapshot.data.products.filter((row) => row.farm_id === farmId && row.is_active)
      .map((row) => ({ name: row.name, detail: 'Product · ' + row.inventory_unit, to: '/inventory?product=' + row.id }))
  }])
  if (canAccessFarmModule(profile, 'grain')) sources.push(['Contracts', async () => {
    const snapshot = await grainServices.grainRepository.getSnapshot?.(operationContext)
    if (!snapshot || snapshot.data.fields.farm.id !== farmId) throw new Error('Contracts unavailable')
    const data = snapshot.data
    return data.grain_contracts.filter((row) => row.farm_id === farmId).flatMap<Result>((row) => {
      const estimate = data.production_estimates.find((item) => sameScope(item, row))
      const crop = data.fields.commodities.find((item) => item.id === row.commodity_id)
      return estimate ? [{ name: row.buyer, detail: ['Contract', row.contract_number, crop?.name, row.crop_year, row.bushels + ' bu'].filter(Boolean).join(' · '),
        to: '/grain/contracts', state: { kind: 'grain-view', contractId: row.id, estimateId: estimate.id } }] : []
    })
  }])
  return sources
}

export function FarmSearch() {
  const { profile, activeFarm } = useFarmAccess()
  const location = useLocation()
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Record<string, Result[] | null>>({})
  const sources = searchSources(profile)
  const search = query.trim().toLowerCase()
  const started = open && !!search
  useEffect(() => { dialog.current?.close() }, [location.key])
  useEffect(() => {
    if (!started) return
    let current = true
    setResults({})
    for (const [label, load] of searchSources(profile)) {
      void load().catch(() => null).then((rows) => {
        if (current) setResults((previous) => ({ ...previous, [label]: rows }))
      })
    }
    return () => { current = false }
  }, [profile, started])
  const matches = sources.flatMap(([label]) => results[label] ?? [])
    .filter((row) => (row.name + ' ' + row.detail).toLowerCase().includes(search))
  const loading = sources.some(([label]) => !(label in results))
  const unavailable = sources.filter(([label]) => results[label] === null).map(([label]) => label)
  return <>
    <button type="button" className="farm-search-toggle" aria-label="Search farm" onClick={() => {
      setOpen(true)
      dialog.current?.showModal()
      dialog.current?.querySelector('input')?.focus()
    }}>{glyph('M17 17l4 4M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0')}</button>
    <dialog ref={dialog} className="farm-search" aria-label="Search farm" onClose={() => { setOpen(false); setQuery(''); setResults({}) }}>
      <header>
        <input type="search" aria-label="Search records" placeholder={'Search ' + activeFarm.name} value={query} onChange={(e) => setQuery(e.target.value)} />
        <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
      </header>
      {!search ? <p>{sources.map(([label]) => label).join(' · ')}</p> : <>
        <div role="status">
          {loading && <p>Searching…</p>}
          {!!unavailable.length && <p>Unavailable · {unavailable.join(', ')}</p>}
          {!loading && !matches.length && <p>No matching records found.</p>}
        </div>
        {matches.map((row) => <Link to={row.to} state={row.state} key={row.state?.contractId ?? row.to} onClick={() => dialog.current?.close()}>
          <strong>{row.name}</strong><span>{row.detail}</span>
        </Link>)}
      </>}
    </dialog>
  </>
}
