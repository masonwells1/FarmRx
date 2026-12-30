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
  const scenario = additionalHarvestDelivery(gap, extra)
  const invalidExtra = !scenario || extra > estimatedNeedBushels
  const rate = storageRateText.trim() === '' ? null : Number(storageRateText)
  const storageCost = (bushels: number) => rate === null ? null : commercialStorageEstimate(bushels, rate)
  const estimate = storageCost(gap)
  const invalidRate = rate !== null && estimate === null
  const remainingCost = scenario && !invalidExtra ? storageCost(scenario.remainingBushels) : null

  return <section className="marketing-storage-options" aria-label="Storage options">
    <p role="status"><strong>{whole.format(gap)} bu over storage capacity</strong></p>
    <p>Compare options for {monthName(harvestMonth)}. Estimates do not change profit, sales or payments.</p>
    <label>Commercial storage rate ($/bu for the full period)
      <input type="number" min="0" step="any" inputMode="decimal" value={storageRateText}
        onChange={event => setStorageRateText(event.target.value)} placeholder="Optional quote" />
    </label>
    {invalidRate && <p className="form-error" role="alert">Check your storage quote. Use a positive rate or zero, up to six decimal places.</p>}
    {estimate !== null && <p>Store the full gap for <strong>{dollars.format(estimate)}</strong>.</p>}
    <label>Additional harvest delivery beyond this plan (bu)
      <input type="number" min="0" max={estimatedNeedBushels} step="any" inputMode="decimal" value={extraText}
        onChange={event => setExtraText(event.target.value)} placeholder="Optional bushels" />
    </label>
    {invalidExtra && <p className="form-error" role="alert">Enter from 0 to {whole.format(estimatedNeedBushels)} bushels.</p>}
    {!invalidExtra && extra > 0 && <p aria-live="polite">Delivering another {whole.format(extra)} bu would leave <strong>{whole.format(scenario.remainingBushels)} bu</strong> to store off farm{remainingCost !== null && !invalidRate ? ' for ' + dollars.format(remainingCost) : ''}.</p>}
    {options.length > 0 && <>
      <label>Planned target for harvest delivery
        <select value={selected?.targetMonth ?? ''} onChange={event => setSelectedMonth(event.target.value)}>
          {options.map(option => <option key={option.targetMonth} value={option.targetMonth}>
            {monthName(option.targetMonth)} · {whole.format(option.bushels)} bu
          </option>)}
        </select>
      </label>
      {selected && <p>Moving this delivery to harvest leaves <strong>{whole.format(selected.remainingShortfallBushels)} bu</strong> over capacity. Only the draft delivery month changes.</p>}
      <button type="button" className="secondary-action" disabled={!selected} onClick={() => selected && onPlanHarvestDelivery(selected.targetMonth, harvestMonth)}>
        Plan selected delivery at harvest
      </button>
    </>}
  </section>
}
