import assert from 'node:assert/strict'
import { readFieldChoices, rememberField, toggleFieldFavorite, type FieldChoiceScope } from './fieldChoices'

const values = new Map<string, string>()
const storage = {
  getItem(key: string) { return values.get(key) ?? null },
  setItem(key: string, value: string) { values.set(key, value) },
  removeItem(key: string) { values.delete(key) },
  clear() { values.clear() },
  key(index: number) { return [...values.keys()][index] ?? null },
  get length() { return values.size },
} as Storage
const scope: FieldChoiceScope = { projectRef: 'test-project', userId: 'test-user', farmId: 'farm-a', serverEpoch: 3 }
const fields = [{ id: 'north', name: 'North Forty' }, { id: 'south', name: 'South Bottom' }]
assert.deepEqual(readFieldChoices(null, scope, fields), { favoriteIds: [], recentIds: [] })
assert.deepEqual(toggleFieldFavorite(storage, scope, fields, 'north'), ['north'])
assert.deepEqual(rememberField(storage, scope, fields, 'south'), ['south'])
assert.deepEqual(rememberField(storage, scope, fields, 'north'), ['north', 'south'])
assert.deepEqual(readFieldChoices(storage, { ...scope, farmId: 'farm-b' }, fields), { favoriteIds: [], recentIds: [] })
assert.deepEqual(readFieldChoices(storage, { ...scope, serverEpoch: 4 }, fields), { favoriteIds: [], recentIds: [] })
assert.deepEqual(readFieldChoices(storage, scope, [fields[1]!]), { favoriteIds: [], recentIds: ['south'] })
assert.deepEqual(toggleFieldFavorite(storage, scope, fields, 'foreign'), ['north'])
assert.deepEqual(toggleFieldFavorite(storage, scope, fields, 'north'), [])
console.log('Field-choice storage regression passed.')
