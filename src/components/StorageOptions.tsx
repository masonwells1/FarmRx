import { useState } from 'react'
import { additionalHarvestDelivery, commercialStorageEstimate, harvestDeliveryOptions, type StoragePlanTarget } from '../data/storagePlanOptions'

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const monthName = (value: string) => new Date(value.slice(0, 7) + '-15T12:00:00').toLocaleString('en-US', { month: 'long', year: 'numeric' })

export function StorageOptions({
  capacityBushels,
  estimatedNeedBushels,
  harvestMonth,
  plannedTargets,
  onPlanHarvestDelivery,
}: {
  capacityBushels: number
  estimatedNeedBushels: number
  harvestMonth: string
  plannedTargets: StoragePlanTarget[]
  onPlanHarvestDelivery: (targetMonth: string, deliveryMonth: string) => void
}) {
  const options = harvestDeliveryOptions(estimatedNeedBushels, capacityBushels, harvestMonth, plannedTargets)
  const [selectedMonth, setSelectedMonth] = useState(options[0]?.targetMonth ?? '')
  const [extraText, setExtraText] = useState('')
  const [storageRateText, setStorageRateText] = useState('')
  const selected = options.find(option => option.targetMonth === selectedMonth) ?? options[0]
  const gap = Math.max(0, estimatedNeedBushels - capacityBushels)
  const extra = extraText.trim() === '' ? 0 : Number(extraText)
  const scenario = extraText.trim() === '' ? { reducedBushels: 0, remainingBushels: gap } : additionalHarvestDelivery(gap, extra)
  const invalidExtra = !scenario || extra > estimatedNeedBushels
  const rate = storageRateText.trim() === '' ? null : Number(storageRateText)
  const estimate = rate === null ? null : commercialStorageEstimate(gap, rate)
  const invalidRate = rate !== null && estimate === null

  return <section className="marketing-storage-options" aria-label="Storage options">
    <p><strong>{whole.format(gap)} bu over entered storage capacity.</strong></p>
    {options.length > 0 && <>
      <label>Planned target for harvest delivery
        <select value={selected?.targetMonth ?? ''} onChange={event => setSelectedMonth(event.target.value)}>
          {options.map(option => <option key={option.targetMonth} value={option.targetMonth}>
            {monthName(option.targetMonth)} · {whole.format(option.bushels)} bu
          </option>)}
        </select>
      </label>
      {selected && <p>Scheduling this planned target at harvest would reduce the estimated storage gap by {whole.format(selected.shortfallReducedBushels)} bu. {whole.format(selected.remainingShortfallBushels)} bu would still need a storage plan.</p>}
      <button type="button" className="secondary-action" disabled={!selected} onClick={() => selected && onPlanHarvestDelivery(selected.targetMonth, harvestMonth)}>
        Plan selected delivery at harvest
      </button>
      <p className="panel-note">This changes its expected delivery date in your draft plan. Save the plan to keep it. This does not schedule a truck or make a sale.</p>
    </>}
    <label>Additional harvest delivery to test, not already in this plan (bu, optional)
      <input type="number" min="0" max={estimatedNeedBushels} step="any" inputMode="decimal" value={extraText}
        onChange={event => setExtraText(event.target.value)} placeholder="Test a bushel amount" />
    </label>
    {invalidExtra && <p className="form-error" role="alert">Enter from 0 to {whole.format(estimatedNeedBushels)} bushels.</p>}
    {!invalidExtra && extra > 0 && <p>In this what-if, an extra {whole.format(extra)} bu delivered at harvest would reduce the estimated storage gap by {whole.format(scenario.reducedBushels)} bu, leaving {whole.format(scenario.remainingBushels)} bu to plan storage for. This does not add a target, sale or cash receipt.</p>}
    <label>Estimated commercial storage rate ($/bu for the full storage period, optional)
      <input type="number" min="0" max="100" step="0.001" inputMode="decimal" value={storageRateText}
        onChange={event => setStorageRateText(event.target.value)} placeholder="Enter a quoted rate" />
    </label>
    {invalidRate && <p className="form-error" role="alert">Enter a commercial storage rate from $0 to $100 per bushel.</p>}
    {estimate !== null && <p>At this rate, storing the {whole.format(gap)} bu gap costs {dollars.format(estimate)}. This estimate does not add planned sales or change projected profit or cash receipts.</p>}
  </section>
}
