export interface FieldChoice { id: string; name: string }
export interface FieldChoiceScope { projectRef: string; userId: string; farmId: string; serverEpoch: number }
export interface FieldChoices { favoriteIds: string[]; recentIds: string[] }

const empty = (): FieldChoices => ({ favoriteIds: [], recentIds: [] })

export function fieldChoiceStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

function key(scope: FieldChoiceScope) {
  return `farm-rx-field-choices:v1:${encodeURIComponent(scope.projectRef)}:${encodeURIComponent(scope.userId)}:${encodeURIComponent(scope.farmId)}:${scope.serverEpoch}`
}

function verifiedIds(value: unknown, fields: readonly FieldChoice[], maximum = fields.length): string[] {
  if (!Array.isArray(value)) return []
  const available = new Set(fields.filter((field) => field.id && field.name.trim()).map((field) => field.id))
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && available.has(id)))].slice(0, maximum)
}

export function readFieldChoices(storage: Storage | null, scope: FieldChoiceScope | null, fields: readonly FieldChoice[]): FieldChoices {
  if (!storage || !scope) return empty()
  try {
    const saved = JSON.parse(storage.getItem(key(scope)) ?? 'null') as Partial<FieldChoices> | null
    return saved && typeof saved === 'object'
      ? { favoriteIds: verifiedIds(saved.favoriteIds, fields), recentIds: verifiedIds(saved.recentIds, fields, 5) }
      : empty()
  } catch { return empty() }
}

function save(storage: Storage | null, scope: FieldChoiceScope | null, value: FieldChoices): FieldChoices {
  if (storage && scope) { try { storage.setItem(key(scope), JSON.stringify(value)) } catch { /* Preferences may stay on this screen when storage is unavailable. */ } }
  return value
}

export function rememberField(storage: Storage | null, scope: FieldChoiceScope | null, fields: readonly FieldChoice[], fieldId: string): string[] {
  if (!fields.some((field) => field.id === fieldId && field.name.trim())) return readFieldChoices(storage, scope, fields).recentIds
  const choices = readFieldChoices(storage, scope, fields)
  return save(storage, scope, { ...choices, recentIds: [fieldId, ...choices.recentIds.filter((id) => id !== fieldId)].slice(0, 5) }).recentIds
}

export function toggleFieldFavorite(storage: Storage | null, scope: FieldChoiceScope | null, fields: readonly FieldChoice[], fieldId: string): string[] {
  if (!fields.some((field) => field.id === fieldId && field.name.trim())) return readFieldChoices(storage, scope, fields).favoriteIds
  const { favoriteIds, recentIds } = readFieldChoices(storage, scope, fields)
  return save(storage, scope, {
    favoriteIds: favoriteIds.includes(fieldId) ? favoriteIds.filter((id) => id !== fieldId) : [...favoriteIds, fieldId],
    recentIds,
  }).favoriteIds
}
