import { useMemo, useState } from 'react'
import type { Field } from '../data/fields'
import { fieldChoiceStorage, readFieldChoices, rememberField, toggleFieldFavorite, type FieldChoiceScope, type FieldChoices } from '../data/fieldChoices'

export function FieldPicker({ fields, allFields = fields, scope, selectedFieldId, onSelect, label = 'Find a field' }: {
  fields: readonly Field[]
  allFields?: readonly Field[]
  scope: FieldChoiceScope | null
  selectedFieldId?: string | null
  onSelect: (fieldId: string) => void
  label?: string
}) {
  const storage = useMemo(fieldChoiceStorage, [])
  const currentKey = `${scope?.projectRef ?? ''}:${scope?.userId ?? ''}:${scope?.farmId ?? ''}:${scope?.serverEpoch ?? ''}:${fields.map((field) => field.id).join(',')}`
  const [saved, setSaved] = useState<{ key: string; value: FieldChoices }>(() => ({ key: currentKey, value: readFieldChoices(storage, scope, fields) }))
  const choices = saved.key === currentKey ? saved.value : readFieldChoices(storage, scope, fields)
  const [query, setQuery] = useState('')
  const names = new Map(fields.map((field) => [field.id, field.name]))
  const needle = query.trim().toLocaleLowerCase()
  const matches = fields.filter((field) => field.name.toLocaleLowerCase().includes(needle))
  const favorites = choices.favoriteIds.filter((id) => names.has(id))
  const recent = choices.recentIds.filter((id) => names.has(id) && !favorites.includes(id))
  function choose(fieldId: string) {
    rememberField(storage, scope, allFields, fieldId)
    setSaved({ key: currentKey, value: readFieldChoices(storage, scope, fields) })
    onSelect(fieldId)
  }
  function favorite(fieldId: string) {
    toggleFieldFavorite(storage, scope, allFields, fieldId)
    setSaved({ key: currentKey, value: readFieldChoices(storage, scope, fields) })
  }
  function choiceButton(id: string) {
    const name = names.get(id)
    return name && <div className="field-picker-choice" key={id}>
      <button className="field-picker-open" type="button" aria-pressed={selectedFieldId === id} onClick={() => choose(id)}>{name}</button>
      <button className="field-picker-favorite" type="button" aria-label={favorites.includes(id) ? `Remove ${name} from favorites` : `Add ${name} to favorites`} aria-pressed={favorites.includes(id)} onClick={() => favorite(id)}>{favorites.includes(id) ? '★' : '☆'}</button>
    </div>
  }
  if (fields.length < 2) return null
  const picker = <section className="field-picker" aria-label="Field shortcuts">
    <label className="field-picker-search">{label}<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Type a field name" /></label>
    {needle ? <div className="field-picker-results" role="group" aria-label="Matching fields">{matches.map((field) => choiceButton(field.id))}{!matches.length && <span>No fields match.</span>}</div> : <>
      {!!favorites.length && <div className="field-picker-group" role="group" aria-label="Favorite fields"><span>Favorites</span>{favorites.map(choiceButton)}</div>}
      {!!recent.length && <div className="field-picker-group" role="group" aria-label="Recent fields"><span>Recent</span>{recent.map(choiceButton)}</div>}
    </>}
  </section>
  return selectedFieldId ? <details key={selectedFieldId} className="change-field"><summary>Change field</summary>{picker}</details> : picker
}
