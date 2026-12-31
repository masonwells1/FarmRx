import { priceLots } from './grainAmendments'
import { scopeKey, scopeOf, type GrainContract, type InsuranceUnit, type PositionScope } from './grain'

/** Keep Grain's saved-data block in the same plain English as Profitability. */
export const unsupportedCoverageMessage = "Coverage above 85% is a county SCO/ECO product Farm Rx doesn't model yet — set 50–85% individual coverage."
export type SaleLimits = Record<string, number | null | undefined>

/** The UI's one scope-keyed lookup for temporary, per-crop sale limits. */
export function saleLimitForScope(saleLimits: SaleLimits, record: PositionScope): number | null {
  return saleLimits[scopeKey(scopeOf(record))] ?? null
}

export function isIndividualRevenueProtectionCoverage(value: number | null): boolean {
  return value === null || (Number.isFinite(value) && value >= 50 && value <= 85 && value % 5 === 0)
}

export function hasUnsupportedSavedCoverage(insuranceUnits: InsuranceUnit[], budgetCoverage: Array<number | null>): boolean {
  return insuranceUnits.some((unit) => !isIndividualRevenueProtectionCoverage(unit.coverage_level_pct)) || budgetCoverage.some((coverage) => !isIndividualRevenueProtectionCoverage(coverage))
}

/** A basis or HTA contract is priced from its two legs. Finishing the second leg also stores
 * cash_price, but that stored figure already includes the premium (0033), so it is never read here:
 * adding the premium to it again overstated every finished basis/HTA contract that had one. */
export function finalCashPrice(contract: GrainContract): number | null {
  const lots = priceLots(contract)
  if (lots.priced && !lots.remaining) return lots.average
  const premium = contract.premium_cents_per_bu / 100
  if (contract.contract_type === 'basis' || contract.contract_type === 'hta') {
    return contract.futures_price !== null && contract.basis !== null ? contract.futures_price + contract.basis + premium : null
  }
  return contract.cash_price === null ? null : contract.cash_price + premium
}

// Only buyer sales that are independent of a contract. Use ticket bushels for the production
// balance and gross settlement cents for the priced portion, so shrink never looks sellable again.
export type DirectSale = { sale_date: string; bushels: number; settledBushels: number; grossCents: number }

export type SettledQuantities = ReadonlyMap<string, { wetBushels: number; grossCents: number }>

// A settlement replaces the signed value on its covered quantity. The buyer pays on paid
// bushels. Shrink is already delivered, so it cannot become available for another sale.
export function contractPricing(contract: GrainContract, settlements?: SettledQuantities) {
  const paid = settlements?.get(contract.id)
  const wet = paid?.wetBushels ?? 0
  const lots = priceLots(contract, wet)
  const cash = finalCashPrice(contract)
  const priced = Math.max(wet, cash === null ? lots.priced : contract.bushels)
  const unpriced = Math.max(0, Math.round((contract.bushels - priced) * 100) / 100)
  const unbilled = Math.max(0, Math.round((contract.bushels - wet) * 100))
  const signedCents = lots.priced ? lots.unsettledCents :
    Number((BigInt(unbilled) * BigInt(Math.round((cash ?? 0) * 1e6)) + 500000n) / 1000000n)
  return { priced, unpriced, cents: signedCents + (paid?.grossCents ?? 0) }
}

/** Cash targets are all-in prices. Never add an inferred or contract premium here. */
export function calculateGrainPosition(production: number, contracts: GrainContract[], currentBasis: number, cashTarget: number | null, sales: DirectSale[] = [], settlements?: SettledQuantities) {
  const directBushels = sales.reduce((sum, sale) => sum + Math.round(sale.bushels * 100), 0) / 100
  const settled = sales.reduce((sum, sale) => sum + Math.round(sale.settledBushels * 100), 0) / 100
  const awaitingSettlement = Math.round((directBushels - settled) * 100) / 100
  const pricedRows = contracts.map(contract => ({ contract, ...contractPricing(contract, settlements) }))
  const finalContracts = pricedRows.filter(row => !row.unpriced).map(row => row.contract)
  const open = pricedRows.filter(row => row.unpriced > 0).map(row => ({ ...row.contract, bushels: row.unpriced }))
  const basisOpen = open.filter(contract => contract.contract_type === 'hta')
  const futuresOpen = open.filter(contract => contract.contract_type === 'basis')
  const cashOpen = open.filter(contract => contract.contract_type !== 'hta' && contract.contract_type !== 'basis')
  const finalBushels = settled + pricedRows.reduce((sum, row) => sum + row.priced, 0)
  const partiallyPricedBushels = awaitingSettlement + open.reduce((sum, contract) => sum + contract.bushels, 0)
  const outrightOpen = Math.max(0, production - finalBushels - partiallyPricedBushels)
  const finalRevenue = (sales.reduce((sum, sale) => sum + sale.grossCents, 0) + pricedRows.reduce((sum, row) => sum + row.cents, 0)) / 100
  const partialRevenue = basisOpen.reduce((sum, contract) => sum + contract.bushels * ((contract.futures_price ?? 0) + currentBasis + contract.premium_cents_per_bu / 100), 0) + (cashTarget === null ? 0 : awaitingSettlement * cashTarget + [...futuresOpen, ...cashOpen].reduce((sum, contract) => sum + contract.bushels * cashTarget, 0))
  return { finalContracts, directBushels, awaitingSettlement, basisOpen, futuresOpen, cashOpen, finalBushels, partiallyPricedBushels, outrightOpen, finalRevenue, partialRevenue, plannedRevenue: cashTarget === null ? null : finalRevenue + partialRevenue + outrightOpen * cashTarget }
}

export function remainingMarketingCapacity(guaranteedBushels: number, contractedBushels: number, pendingOfferBushels: number) {
  return Math.max(0, guaranteedBushels - contractedBushels - pendingOfferBushels)
}

export function saleLimitWarning(saleLimit: number | null, contractedBushels: number, pendingBushelsBeforeProposal: number, proposedBushels: number, action: 'save' | 'record', limitLabel = 'sale limit'): string | null {
  if (saleLimit === null || !Number.isFinite(proposedBushels) || contractedBushels + pendingBushelsBeforeProposal + proposedBushels <= saleLimit) return null
  return `This would put direct sales, contracts and pending offers above your ${Math.round(saleLimit).toLocaleString('en-US')} bu ${limitLabel}. You can still ${action} it if that is intentional.`
}
