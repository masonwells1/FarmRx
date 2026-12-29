import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const source = readFileSync(fileURLToPath(new URL('../ScoutingModule.tsx', import.meta.url)), 'utf8')
const save = source.indexOf('await repository.saveNote(')
const end = source.indexOf('} catch (', save)
assert(save >= 0 && end > save, 'The Scouting save handler must be present.')
assert.match(source.slice(save, end), /await refresh\(\);?\s*setSaveReceipt\(draft\.id!, 'saved'\)/, 'A confirmed scouting save must restart its Saved receipt after the canonical refresh completes.')
assert(source.includes('reload = async (showLoading = false)') && source.includes('if (showLoading) setLoading(true)') && source.includes('void reload(true)'), 'Only the initial scouting load may unmount field cards; confirmed refreshes must preserve their receipt state.')
console.log('SCOUTING_RECEIPT_REFRESH_REGRESSION_PASS')
