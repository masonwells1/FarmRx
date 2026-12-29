import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const weatherModule = readFileSync(new URL('../WeatherModule.tsx', import.meta.url), 'utf8')
const weatherService = readFileSync(new URL('./weatherService.ts', import.meta.url), 'utf8')
const inventoryModule = readFileSync(new URL('../InventoryModule.tsx', import.meta.url), 'utf8')
function section(source: string, start: string, end: string) {
  const first = source.indexOf(start)
  const last = source.indexOf(end, first)
  assert.ok(first >= 0 && last > first, `Missing or reversed boundaries for ${start} and ${end}`)
  return source.slice(first, last)
}

const refreshField = section(weatherModule, 'const refreshField', 'const refreshAll')
const handoffs = section(weatherModule, 'onStartSprayRecord={() =>', '} />)}</main>')
const prefillSlice = section(inventoryModule, 'export function SprayForm', 'async function submit')
const databaseWrite = /\.(?:insert|upsert|update|delete|rpc)\s*\(/
for (const path of [refreshField, handoffs, prefillSlice, weatherService]) assert.doesNotMatch(path, databaseWrite)

assert.match(weatherModule, /fieldsRepository\.getData\(\)/, 'Opening Weather must retain its field read path.')
assert.match(refreshField, /weatherService\.fetchForecast\(/, 'Loading and refreshing Weather must retain the forecast read path.')
assert.match(handoffs, /navigate\('\/inventory', \{ state: manualSprayRecordIntent \}\)/, 'The blank handoff must remain the exact payload-free route.')
assert.match(handoffs, /createWeatherSprayPrefillIntent/, 'The prefill handoff must use the strict route contract.')
assert.doesNotMatch(weatherModule, /notificationsRepository|raiseNotification|notification/i, 'Browser Weather must not depend on or call notification writes.')
assert.doesNotMatch(refreshField, /fieldLocationClient|navigate/, 'Opening, loading, refreshing, cached, stale, and future Weather paths must contain no database write call.')
assert.doesNotMatch(handoffs, /fieldLocationClient|notificationsRepository|raiseNotification/, 'Either Weather-to-spray handoff must contain no database or notification write call.')
assert.doesNotMatch(prefillSlice, /repository\./, 'Spray prefill must initialize local form state only; Save owns the existing repository call.')
assert.doesNotMatch(weatherService, /notificationsRepository|raiseNotification/, 'Weather service must remain cache-and-provider only, with no database write dependency.')

console.log('Weather browser no-write regressions passed.')
