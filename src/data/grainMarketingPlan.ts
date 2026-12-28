import type { GrainContract, MarketingPlanTarget } from './grain'
import { calculateGrainPosition, type DirectSale, type SettledQuantities } from './grainPosition'

export function marketingCalendar(cropYear: number) {
  return Array.from({ length: 36 }, (_, index) => {
    const date = new Date(Date.UTC(cropYear - 1, index, 1)).toISOString().slice(0, 10)
    return date
  })
}

export function targetForMarketingMonth<T extends { target_month: string }>(targets: T[], month: string) {
  return targets.find((target) => target.target_month === month)
}

export function replaceCalendarYearTargets<T extends { target_month: string }>(existing: T[], cropYear: number, replacement: T[]) {
  return [...existing.filter((target) => Number(target.target_month.slice(0, 4)) !== cropYear), ...replacement]
}

export function plannedBeforeHarvest(months: ReadonlyArray<{ targetMonth: string; percent: number }>, harvestDate: string) {
  return months.reduce((sum, month) => sum + (month.targetMonth < harvestDate ? month.percent : 0), 0)
}

export function marketingTargetDate(cropYear: number, month: number, yearOffset = 0) {
  if (!Number.isInteger(cropYear) || cropYear < 1900 || cropYear > 2200 || !Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(yearOffset)) throw new Error('Choose a valid marketing month.')
  return `${cropYear + yearOffset}-${String(month).padStart(2, '0')}-01`
}

export function marketingPercentFromBushels(bushels: number, production: number | null) {
  if (!Number.isFinite(bushels) || bushels <= 0 || production === null || !Number.isFinite(production) || production <= 0) return null
  return Number((bushels / production * 100).toFixed(4))
}

export function marketingPlanRows(cropYear: number, production: number, targets: MarketingPlanTarget[], contracts: GrainContract[], sales: DirectSale[] = [], settlements?: SettledQuantities) {
  const months = marketingCalendar(cropYear)
  const commitments = [...contracts, ...sales]
  let cumulativePlan = 0
  let cumulativeActual = 0
  const rows = months.map((targetMonth) => {
    const target = targets.find((item) => item.target_month === targetMonth)
    const targetPct = target?.target_pct_of_production ?? 0
    cumulativePlan += targetPct
    const actualContracts = contracts.filter((contract) => contract.sale_date?.slice(0, 7) === targetMonth.slice(0, 7))
    const directSales = sales.filter((sale) => sale.sale_date.slice(0, 7) === targetMonth.slice(0, 7))
    const actualBushels = [...actualContracts, ...directSales].reduce((sum, contract) => sum + contract.bushels, 0)
    cumulativeActual += actualBushels
    const pricedRevenue = calculateGrainPosition(production, actualContracts, 0, null, directSales, settlements).finalRevenue
    const cumulativePlanBushels = production * cumulativePlan / 100
    return { targetMonth, targetPct, plannedBushels: production * targetPct / 100, cumulativePlanPct: Number(cumulativePlan.toFixed(2)), cumulativePlanBushels, actualBushels, cumulativeActualBushels: cumulativeActual, planShortfallBushels: Math.max(0, cumulativePlanBushels - cumulativeActual), pricedRevenue }
  })
  const datedBushels = commitments.filter((contract) => !!contract.sale_date).reduce((sum, contract) => sum + contract.bushels, 0)
  const unknownDateBushels = contracts.filter((contract) => !contract.sale_date).reduce((sum, contract) => sum + contract.bushels, 0)
  const outsideWindowBushels = commitments.filter((contract) => !!contract.sale_date && !months.some((month) => month.slice(0, 7) === contract.sale_date!.slice(0, 7))).reduce((sum, contract) => sum + contract.bushels, 0)
  const pricedRevenue = calculateGrainPosition(production, contracts, 0, null, sales, settlements).finalRevenue
  return { rows, datedBushels, unknownDateBushels, outsideWindowBushels, pricedRevenue }
}

export function averagePriceNeeded(production: number, plantedAcres: number | null, breakevenPerBu: number | null, pricedRevenue: number, contractedBushels: number, profitPerAcre = 0) {
  const remainingBushels = production - contractedBushels
  if (breakevenPerBu === null || !Number.isFinite(breakevenPerBu) || remainingBushels <= 0 || !Number.isFinite(pricedRevenue) || !Number.isFinite(contractedBushels) || !Number.isFinite(profitPerAcre)) return null
  if (profitPerAcre !== 0 && (plantedAcres === null || !Number.isFinite(plantedAcres) || plantedAcres <= 0)) return null
  return (breakevenPerBu * production + profitPerAcre * (plantedAcres ?? 0) - pricedRevenue) / remainingBushels
}

export type LenderReportTotals = { asOf?: string; basis?: string; fees?: number; shares?: number; wholeFarmBins?: boolean; directBushels?: number; committedBushels: number; inBinBushels: number; deliveredUnpricedBushels: number; grossCents?: number; deductionsCents?: number; netCents?: number; paidCents?: number; receivableCents?: number; overdueCents?: number }

export function lenderReportCsv(label: string, cropYear: number, production: number, plan: ReturnType<typeof marketingPlanRows>, totals?: LenderReportTotals) {
  const cell = (value: string | number) => {
    const text = String(value)
    const safeText = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
    return `"${safeText.replaceAll('"', '""')}"`
  }
  const lines = [
    ['Farm Rx grain position', label],
    ['Crop year', cropYear],
    ['Production basis', totals?.basis ?? 'Current projected or actual production estimate'],
    ...(totals?.asOf ? [['As of',totals.asOf],['Direct buyer sales by load date (bu)',totals.directBushels ?? 0],
      ['Contract fees (cents, shown separately)', totals.fees ?? 0], ['Landlord bushels included in commitments',totals.shares ?? 0],
      ['Pricing assumptions', 'Settlement gross replaces covered prices, earliest priced lots first. Direct sales count once. Receivables cover recorded settlements only.']] : []),
    ['Production bushels', production],
    ['Dated commitments including direct sales', plan.datedBushels],
    ...(totals ? [['Undelivered contractual bushels', totals.committedBushels], [totals.wholeFarmBins ? 'In-bin bushels (whole farm)' : 'In-bin bushels', totals.inBinBushels], ['Delivered without a final price', totals.deliveredUnpricedBushels]] : []),
    ['Contracts with no sale date (excluded from monthly actuals)', plan.unknownDateBushels],
    ['Contracts outside displayed calendar (excluded from monthly actuals)', plan.outsideWindowBushels],
    ['Gross value of priced contract lots and direct sales (not settlement or payment balance)', plan.pricedRevenue],
    ...(totals?.grossCents !== undefined ? [['Settled gross (cents)', totals.grossCents], ['Settlement deductions (cents)', totals.deductionsCents ?? 0], ['Settled net (cents)', totals.netCents ?? 0], ['Payments recorded (cents)', totals.paidCents ?? 0], ['Receivable balance (cents)', totals.receivableCents ?? 0], ['Overdue receivable (cents)', totals.overdueCents ?? 0]] : []),
    [],
    ['Sale month', 'Plan %', 'Plan bushels', 'Cumulative plan bushels', 'Dated committed bushels', 'Cumulative dated committed bushels', 'Bushels short of plan', 'Priced value'],
    ...plan.rows.map((row) => [row.targetMonth.slice(0, 7), row.targetPct, row.plannedBushels, row.cumulativePlanBushels, row.actualBushels, row.cumulativeActualBushels, row.planShortfallBushels, row.pricedRevenue]),
  ]
  return lines.map((line) => line.map((value) => cell(value ?? '')).join(',')).join('\r\n')
}
