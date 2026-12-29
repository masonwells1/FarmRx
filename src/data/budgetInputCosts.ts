import { FARMDOC_2026, ILLINOIS_2027, PURDUE_2027, type FarmdocCropKind } from './farmdocDefaults'
import { roundDecimalHalfUp } from './decimal'

export type SeedBagCost = {
  pricePerBag: number
  seedsPerBag: number
  plantingPopulationPerAcre: number
}

export type FertilizerCost = {
  pricePerTon: number
  poundsPerAcre: number
}

// The durable budget create and update both persist notes. Reserve this value only during preset setup.
export function isIncompleteBudget(budget: { notes?: string | null }) {
  return /^farmrx:setup:(Purdue 2027|U of I 202[67])$/.test(budget.notes ?? '')
}

type CostIdentity = { id: string; name: string; category: string }

export function isNonLandBundle(line: { name: string }) {
  const bundle = ILLINOIS_2027.corn.lines[0].name
  return line.name === bundle || line.name === '[U of I 2027] ' + bundle
}

export function hasBundledNonLandCosts(lines: Array<{ name: string }>) {
  return lines.some(isNonLandBundle)
}

export function compatibleWithBundle(lines: CostIdentity[], next: CostIdentity) {
  const bundle = lines.find(isNonLandBundle)
  if (!bundle) return !isNonLandBundle(next) || lines.every(line => line.id === next.id || line.category === 'land')
  if (next.id === bundle.id) return next.name === bundle.name && next.category === bundle.category
  return next.category === 'land' && !isNonLandBundle(next)
}

export function pendingPresetLines(budget: { notes?: string | null }, kind: FarmdocCropKind) {
  const source = budget.notes?.slice('farmrx:setup:'.length)
  const preset = source === 'Purdue 2027' ? PURDUE_2027 : source === 'U of I 2027' ? ILLINOIS_2027 : FARMDOC_2026
  return preset[kind].lines.map(line => ({ ...line, name: `[${source}] ${line.name}` }))
}

export function missingPresetCostLines<T extends { name: string }>(expected: T[], existing: Array<{ name: string }>) {
  const savedNames = new Set(existing.map((line) => line.name))
  return expected.filter((line) => !savedNames.has(line.name))
}

function cents(value: number, label: string) {
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) {
    throw new Error(`Enter a valid ${label}.`)
  }
  return Math.round(roundDecimalHalfUp(value, 2) * 100)
}

function positiveWhole(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`Enter a whole number greater than zero for ${label}.`)
  }
  return value
}

export function seedCostPerAcreCents(input: SeedBagCost) {
  const pricePerBagCents = cents(input.pricePerBag, 'seed price per bag')
  const seedsPerBag = positiveWhole(input.seedsPerBag, 'seeds per bag')
  const population = positiveWhole(input.plantingPopulationPerAcre, 'planting population')
  return Math.round(pricePerBagCents * population / seedsPerBag)
}

export function fertilizerCostPerAcreCents(input: FertilizerCost) {
  const pricePerTonCents = cents(input.pricePerTon, 'fertilizer price per ton')
  if (!Number.isFinite(input.poundsPerAcre) || input.poundsPerAcre < 0 || input.poundsPerAcre > 2000) {
    throw new Error('Enter fertilizer pounds per acre from 0 to 2,000.')
  }
  return Math.round(pricePerTonCents * input.poundsPerAcre / 2000)
}

export function chemicalProgramCostPerAcreCents(amountPerAcre: number) {
  return cents(amountPerAcre, 'chemical program cost per acre')
}

export function dollarsFromCents(amountCents: number) {
  return amountCents / 100
}
