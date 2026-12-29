import type { CostCategory } from './profitability'

/**
 * University of Illinois farmdoc 2026 Illinois crop budgets (May 2026 revision),
 * central Illinois HIGH-productivity, corn-after-soybeans / soybeans-after-corn.
 * Source: farmdocdaily.illinois.edu "2026 Illinois Crop Budgets" — see
 * docs/profitability-research-2026-07.md §4-5. These are labeled STARTING values;
 * every line is meant to be overwritten by the farmer's own number.
 * Refresh annually (farmdoc revises Aug / Jan / May).
 */
export const FARMDOC_SOURCE_NOTE = 'U of I farmdoc 2026 budget — central Illinois, high productivity. Replace any number with your own.'

export type FarmdocCropKind = 'corn' | 'soybeans'
export function farmdocCropKind(commodityName: string): FarmdocCropKind | null {
  if (/bean|soy/i.test(commodityName)) return 'soybeans'
  if (/corn/i.test(commodityName)) return 'corn'
  return null
}

export type FarmdocLine = { name: string; category: CostCategory; amount_per_acre: number }

const CORN_LINES: FarmdocLine[] = [
  { name: 'Fertilizers', category: 'fertilizer', amount_per_acre: 229 },
  { name: 'Pesticides', category: 'chemical', amount_per_acre: 116 },
  { name: 'Seed', category: 'seed', amount_per_acre: 129 },
  { name: 'Drying', category: 'custom', amount_per_acre: 15 },
  { name: 'Storage', category: 'custom', amount_per_acre: 14 },
  { name: 'Crop insurance', category: 'crop_insurance', amount_per_acre: 31 },
  { name: 'Machine hire / lease', category: 'custom', amount_per_acre: 20 },
  { name: 'Utilities', category: 'custom', amount_per_acre: 6 },
  { name: 'Machine repair', category: 'repairs', amount_per_acre: 38 },
  { name: 'Fuel and oil', category: 'fuel', amount_per_acre: 26 },
  { name: 'Light vehicle', category: 'custom', amount_per_acre: 2 },
  { name: 'Machinery depreciation', category: 'equipment_depreciation', amount_per_acre: 89 },
  { name: 'Hired labor', category: 'labor', amount_per_acre: 28 },
  { name: 'Building repair and rent', category: 'custom', amount_per_acre: 6 },
  { name: 'Building depreciation', category: 'custom', amount_per_acre: 17 },
  { name: 'Farm insurance', category: 'custom', amount_per_acre: 16 },
  { name: 'Miscellaneous', category: 'custom', amount_per_acre: 12 },
  { name: 'Interest (non-land)', category: 'interest', amount_per_acre: 39 },
  { name: 'Land (central IL cash rent)', category: 'land', amount_per_acre: 321 },
]

const SOYBEAN_LINES: FarmdocLine[] = [
  { name: 'Fertilizers', category: 'fertilizer', amount_per_acre: 66 },
  { name: 'Pesticides', category: 'chemical', amount_per_acre: 70 },
  { name: 'Seed', category: 'seed', amount_per_acre: 83 },
  { name: 'Storage', category: 'custom', amount_per_acre: 8 },
  { name: 'Crop insurance', category: 'crop_insurance', amount_per_acre: 11 },
  { name: 'Machine hire / lease', category: 'custom', amount_per_acre: 19 },
  { name: 'Utilities', category: 'custom', amount_per_acre: 5 },
  { name: 'Machine repair', category: 'repairs', amount_per_acre: 35 },
  { name: 'Fuel and oil', category: 'fuel', amount_per_acre: 22 },
  { name: 'Light vehicle', category: 'custom', amount_per_acre: 2 },
  { name: 'Machinery depreciation', category: 'equipment_depreciation', amount_per_acre: 77 },
  { name: 'Hired labor', category: 'labor', amount_per_acre: 25 },
  { name: 'Building repair and rent', category: 'custom', amount_per_acre: 12 },
  { name: 'Building depreciation', category: 'custom', amount_per_acre: 16 },
  { name: 'Farm insurance', category: 'custom', amount_per_acre: 15 },
  { name: 'Miscellaneous', category: 'custom', amount_per_acre: 12 },
  { name: 'Interest (non-land)', category: 'interest', amount_per_acre: 33 },
  { name: 'Land (central IL cash rent)', category: 'land', amount_per_acre: 321 },
]

export const FARMDOC_2026 = {
  corn: { expected_yield_per_acre: 241, expected_price_per_bushel: 4.5, lines: CORN_LINES },
  soybeans: { expected_yield_per_acre: 76, expected_price_per_bushel: 11.5, lines: SOYBEAN_LINES },
} as const satisfies Record<FarmdocCropKind, { expected_yield_per_acre: number; expected_price_per_bushel: number; lines: FarmdocLine[] }>

// Purdue ID-166-W, September 2026. Average-productivity, 1,000-acre
// corn/soybean rotation figures. Defaults are a starting point for farmer edits.
// Source: https://ag.purdue.edu/commercialag/home/resource/2026/09/2027-crop-budget/
const PURDUE_2027_CORN: FarmdocLine[] = [
  { name: 'Fertilizer', category: 'fertilizer', amount_per_acre: 245 },
  { name: 'Seed', category: 'seed', amount_per_acre: 130 },
  { name: 'Pesticides', category: 'chemical', amount_per_acre: 115 },
  { name: 'Dryer fuel', category: 'custom', amount_per_acre: 49 },
  { name: 'Machinery fuel', category: 'fuel', amount_per_acre: 40 },
  { name: 'Machinery repairs', category: 'repairs', amount_per_acre: 40 },
  { name: 'Hauling', category: 'custom', amount_per_acre: 21 },
  { name: 'Operating interest', category: 'interest', amount_per_acre: 30 },
  { name: 'Insurance and miscellaneous', category: 'custom', amount_per_acre: 55 },
  { name: 'Machinery ownership', category: 'equipment_depreciation', amount_per_acre: 146 },
  { name: 'Family and hired labor', category: 'labor', amount_per_acre: 57 },
  { name: 'Land', category: 'land', amount_per_acre: 250 },
]

const PURDUE_2027_SOYBEANS: FarmdocLine[] = [
  { name: 'Fertilizer', category: 'fertilizer', amount_per_acre: 108 },
  { name: 'Seed', category: 'seed', amount_per_acre: 79 },
  { name: 'Pesticides', category: 'chemical', amount_per_acre: 70 },
  { name: 'Machinery fuel', category: 'fuel', amount_per_acre: 25 },
  { name: 'Machinery repairs', category: 'repairs', amount_per_acre: 35 },
  { name: 'Hauling', category: 'custom', amount_per_acre: 6 },
  { name: 'Operating interest', category: 'interest', amount_per_acre: 17 },
  { name: 'Insurance and miscellaneous', category: 'custom', amount_per_acre: 45 },
  { name: 'Machinery ownership', category: 'equipment_depreciation', amount_per_acre: 146 },
  { name: 'Family and hired labor', category: 'labor', amount_per_acre: 57 },
  { name: 'Land', category: 'land', amount_per_acre: 250 },
]

export const PURDUE_2027 = {
  corn: {
    expected_yield_per_acre: 200,
    expected_price_per_bushel: 5.1,
    lines: PURDUE_2027_CORN,
  },
  soybeans: {
    expected_yield_per_acre: 60,
    expected_price_per_bushel: 12.25,
    lines: PURDUE_2027_SOYBEANS,
  },
} as const satisfies Record<FarmdocCropKind, { expected_yield_per_acre: number; expected_price_per_bushel: number; lines: FarmdocLine[] }>

export const PURDUE_2027_SOURCE_NOTE = 'Purdue 2027 Crop Cost & Return Guide, average-productivity Indiana soils, 1,000-acre corn/soybean rotation. September 2026 estimates. Replace with your own costs.'
export const PURDUE_2027_SOURCE_URL = 'https://ag.purdue.edu/commercialag/home/resource/2026/09/2027-crop-budget/'

// University of Illinois farmdoc 2027 budgets, Central Illinois high-productivity
// farmland. Published costs are grouped here as operating costs and cash rent;
// ARC/PLC payments are excluded because they depend on each farm's base acres.
// Source: https://farmdocdaily.illinois.edu/2026/09/illinois-crop-budgets-for-2027.html
export const ILLINOIS_2027 = {
  corn: {
    expected_yield_per_acre: 245,
    expected_price_per_bushel: 5,
    lines: [
      { name: 'Published non-land costs — replace before itemizing', category: 'custom', amount_per_acre: 885 },
      { name: 'Cash rent', category: 'land', amount_per_acre: 321 },
    ],
  },
  soybeans: {
    expected_yield_per_acre: 77,
    expected_price_per_bushel: 12,
    lines: [
      { name: 'Published non-land costs — replace before itemizing', category: 'custom', amount_per_acre: 534 },
      { name: 'Cash rent', category: 'land', amount_per_acre: 321 },
    ],
  },
} as const satisfies Record<FarmdocCropKind, { expected_yield_per_acre: number; expected_price_per_bushel: number; lines: FarmdocLine[] }>

export const ILLINOIS_2027_SOURCE_NOTE = 'University of Illinois farmdoc 2027 crop budget, Central Illinois high-productivity farmland. Non-land costs are one bundled line: replace it before adding itemized costs, or those costs will be counted twice. ARC/PLC payments are excluded. September 2026 estimates.'
export const ILLINOIS_2027_SOURCE_URL = 'https://farmdocdaily.illinois.edu/2026/09/illinois-crop-budgets-for-2027.html'

/** Typical $/ac for a category (corn budget), quoted by the "what am I forgetting?" coach. */
export function farmdocTypicalLine(kind: FarmdocCropKind, category: CostCategory) {
  return FARMDOC_2026[kind].lines.find((line) => line.category === category) ?? null
}
