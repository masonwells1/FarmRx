import { chemicalProgramCostPerAcreCents, fertilizerCostPerAcreCents, isIncompleteBudget, isNonLandBundle, missingPresetCostLines, seedCostPerAcreCents } from './budgetInputCosts'

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

assert(!isNonLandBundle({ name: 'Freight on published non-land costs' }), 'An ordinary cost description cannot lock the budget.')
assert(isNonLandBundle({ name: '[U of I 2027] Published non-land costs — replace before itemizing' }), 'The university cost bundle must be recognized.')
assert(seedCostPerAcreCents({ pricePerBag: 350, seedsPerBag: 80_000, plantingPopulationPerAcre: 34_000 }) === 14_875, 'Seed bag calculation must round to cents.')
assert(fertilizerCostPerAcreCents({ pricePerTon: 680, poundsPerAcre: 180 }) === 6_120, 'Fertilizer ton calculation must use 2,000 pounds per ton and round to cents.')
assert(chemicalProgramCostPerAcreCents(1.005) === 101, 'Fractional cents round half up before conversion.')
assert(chemicalProgramCostPerAcreCents(73.42) === 7_342, 'Chemical program cost must preserve cents per acre.')
assert(isIncompleteBudget({ notes: 'farmrx:setup:Purdue 2027' }), 'A partially saved preset must be marked incomplete after reload.')
assert(!isIncompleteBudget({ notes: null }), 'A fully saved preset must clear its incomplete marker.')
assert(missingPresetCostLines([{ name: 'Seed' }, { name: 'Land' }], [{ name: 'Seed' }]).map((line) => line.name).join(',') === 'Land', 'Retry should restore only missing preset lines and preserve saved edits.')

for (const invalid of [
  () => seedCostPerAcreCents({ pricePerBag: 350, seedsPerBag: 0, plantingPopulationPerAcre: 34_000 }),
  () => seedCostPerAcreCents({ pricePerBag: 350, seedsPerBag: 80_000, plantingPopulationPerAcre: 34_000.5 }),
  () => fertilizerCostPerAcreCents({ pricePerTon: 680, poundsPerAcre: 2_001 }),
  () => chemicalProgramCostPerAcreCents(-0.01),
]) {
  let rejected = false
  try { invalid() } catch { rejected = true }
  assert(rejected, 'Invalid input should be rejected before a cost line can be saved.')
}

console.log('Budget input cost conversion regression passed.')
