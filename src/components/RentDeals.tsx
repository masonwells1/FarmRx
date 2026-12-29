import { useId, useState } from 'react'
import { Link } from 'react-router'
import { isIncompleteBudget } from '../data/budgetInputCosts'
import { sameScope } from '../data/grain'
import type { CropBudget, ProfitabilityWorkspace } from '../data/profitability'
import { compareRentDeals, evenPrice, noInputChange, rentDealResult, type CropShare, type InputChange, type RentDeal } from '../data/rentDeals'
import { inputAmount } from './CropTargets'

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 })
const amount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 })
const show = (cents: number) => usd.format(cents / 100)
const names = { a: 'Deal A', b: 'Deal B' }
const inputs = { fertilizer: 'Fertilizer', seed: 'Seed', chemical: 'Chemicals' }
const inputNames = Object.keys(inputs) as Array<keyof InputChange>
const changes = Array.from({ length: 31 }, (_, i) => i * 5 - 50)
const shares: Record<string, { label: string; share: CropShare }> = {
  third: { label: '2/3–1/3 · landlord gets a third', share: { landlord: 1, of: 3 } },
  forty: { label: '60/40 · landlord gets 40%', share: { landlord: 40, of: 100 } },
  half: { label: '50/50 · landlord gets half', share: { landlord: 50, of: 100 } },
}
const steps = { corn: { price: 0.25, yield: 10 }, soybeans: { price: 0.5, yield: 5 }, wheat: { price: 0.25, yield: 5 } }
const around = (middle: number, step: number, max: number) => [-3, -2, -1, 0, 1, 2, 3]
  .map((n) => Number((middle + n * step).toFixed(6)))
  .filter((n) => n > 0 && n <= max)

type DealForm = { kind: RentDeal['kind']; planId: string; rent: string; share: string; otherShare: string; landlordInputs: string }
type Workspace = ProfitabilityWorkspace

const cropKey = (budget: CropBudget) => budget.commodity_id + '|' + budget.crop_year

/** Compares two rent offers on saved input plans. Nothing here is saved, so no budget can change. */
export function RentDeals({ workspace, budget }: { workspace: Workspace; budget: CropBudget }) {
  const budgets = workspace.budgets.filter((item) => !isIncompleteBudget(item))
  const [chosenCrop, setCrop] = useState(cropKey(budget))
  // The chosen crop's last budget can disappear on a refresh, so fall back to the budget that is open.
  const crop = budgets.some((item) => cropKey(item) === chosenCrop) ? chosenCrop : cropKey(budget)
  const crops = [...new Map(budgets.map((item) => [cropKey(item), item])).values()].sort((x, y) => y.crop_year - x.crop_year)
  const cropName = (item: CropBudget) => workspace.fields.commodities.find((c) => c.id === item.commodity_id)?.name ?? 'Crop'
  const plans = budgets.filter((item) => cropKey(item) === crop)
  const first = plans.find((item) => item.id === budget.id) ?? plans[0]
  return <section className="profitability-card crop-targets rent-deals" aria-labelledby="rent-deals-title">
    <div>
      <h2 id="rent-deals-title">Compare rent deals</h2>
      <p>See which offer leaves you more per acre. Nothing here is saved, and your budgets stay as they are.</p>
    </div>
    {!first ? <p role="status">Finish setting up a budget to compare rent deals.</p> : <>
    <label>Crop<select value={crop} onChange={(e) => setCrop(e.target.value)}>
      {crops.map((item) => <option key={cropKey(item)} value={cropKey(item)}>{item.crop_year} {cropName(item)}</option>)}
    </select></label>
    <Comparison key={crop} workspace={workspace} plans={plans} first={first} />
    </>}
  </section>
}

function Comparison({ workspace, plans, first }: { workspace: Workspace; plans: CropBudget[]; first: CropBudget }) {
  const linesFor = (planId: string) => workspace.cost_lines.filter((line) => line.budget_id === planId)
  const landCost = (plan: CropBudget) => linesFor(plan.id).filter((line) => line.category === 'land').reduce((sum, line) => sum + line.amount_per_acre, 0)
  const land = [first, ...plans.filter((plan) => sameScope(plan, first))].map(landCost).find((cost) => cost > 0)
  const blank: DealForm = { kind: 'cash', planId: first.id, rent: land ? String(Number(land.toFixed(2))) : '', share: 'third', otherShare: '', landlordInputs: '0' }
  const [a, setA] = useState<DealForm>(blank)
  const [b, setB] = useState<DealForm>({ ...blank, kind: 'share' })
  const [priceText, setPrice] = useState(String(first.expected_price_per_bushel))
  const [yieldText, setYield] = useState(String(first.expected_yield_per_acre))
  const [change, setChange] = useState<InputChange>(noInputChange)
  const [picked, pick] = useState<{ price: number; yield: number } | null>(null)

  const price = positive(inputAmount(priceText, 6, 100))
  const bushels = positive(inputAmount(yieldText, 4, 1000))
  const dealA = readDeal(a, linesFor(a.planId))
  const dealB = readDeal(b, linesFor(b.planId))
  const crop = workspace.fields.commodities.find((c) => c.id === first.commodity_id)?.crop_family ?? 'corn'
  // Plans from every entity can be compared, as on Compare plans, so say whose each one is when they differ.
  const entityName = (plan: CropBudget) => plan.enterprise_label ?? workspace.fields.entities.find((e) => e.id === plan.operating_entity_id)?.name ?? 'Whole farm'
  const planNames = plans.map((plan) => ({ id: plan.id, name: plans.every((other) => sameScope(other, first)) ? plan.name : plan.name + ' · ' + entityName(plan) }))
  const usedLines = [...linesFor(a.planId), ...linesFor(b.planId)]

  return <>
    <div className="rent-deal-forms">
      <DealFields name={names.a} form={a} onChange={setA} plans={planNames} deal={dealA} />
      <DealFields name={names.b} form={b} onChange={setB} plans={planNames} deal={dealB} />
    </div>
    <div className="target-inputs">
      <AmountField label="Grain price after hauling ($/bu)" value={priceText} error={price === null && 'Enter a price above $0, up to $100.'} onChange={(text) => { setPrice(text); pick(null) }} />
      <AmountField label="Yield (bu/ac)" value={yieldText} error={bushels === null && 'Enter a yield above 0, up to 1,000.'} onChange={(text) => { setYield(text); pick(null) }} />
    </div>
    <fieldset className="rent-deal-changes">
      <legend>What if input prices change?</legend>
      <div className="target-inputs">
        {inputNames.map((name) => {
          const used = usedLines.some((line) => line.category === name && line.amount_per_acre > 0)
          return <label key={name}>{inputs[name]}<select value={change[name]} disabled={!used} onChange={(e) => setChange({ ...change, [name]: Number(e.target.value) })}>
            {used ? changes.map((n) => <option key={n} value={n}>{n === 0 ? 'No change' : n > 0 ? n + '% more' : -n + '% less'}</option>)
              : <option value={change[name]}>None in these plans</option>}
          </select></label>
        })}
      </div>
    </fieldset>
    {dealA && dealB && price !== null && bushels !== null
      ? <Results a={dealA} b={dealB} prices={around(price, steps[crop].price, 100)} yields={around(bushels, steps[crop].yield, 1000).reverse()}
          point={picked ?? { price, yield: bushels }} change={change} onPick={pick} />
      : <p role="status">Check both deals, the price and the yield above to compare them.</p>}
  </>
}

const positive = (value: number | null) => value !== null && value > 0 ? value : null
const otherShareOf = (form: DealForm) => {
  const landlord = positive(inputAmount(form.otherShare, 2, 99))
  return landlord === null ? null : { landlord, of: 100 }
}

function readDeal(form: DealForm, lines: RentDeal['lines']): RentDeal | null {
  if (!lines.some((line) => line.category !== 'land' && line.amount_per_acre > 0)) return null
  if (form.kind === 'cash') {
    const rentPerAcre = inputAmount(form.rent, 2, 2000)
    return rentPerAcre === null ? null : { kind: 'cash', rentPerAcre, lines }
  }
  const cropShare = shares[form.share]?.share ?? otherShareOf(form)
  const landlordInputPct = inputAmount(form.landlordInputs, 2, 100)
  return cropShare === null || landlordInputPct === null ? null : { kind: 'share', cropShare, landlordInputPct, lines }
}

function AmountField({ label, value, error, onChange }: { label: string; value: string; error: string | false; onChange: (text: string) => void }) {
  const id = useId()
  return <div className="rent-deal-field">
    <label>{label}<input inputMode="decimal" autoComplete="off" value={value} aria-invalid={Boolean(error && value)} aria-describedby={error ? id : undefined} onChange={(e) => onChange(e.target.value)} /></label>
    {error && <p id={id} className={value ? 'rent-deal-error' : ''}>{error}</p>}
  </div>
}

function DealFields({ name, form, onChange, plans, deal }: { name: string; form: DealForm; onChange: (form: DealForm) => void; plans: Array<{ id: string; name: string }>; deal: RentDeal | null }) {
  const set = (part: Partial<DealForm>) => onChange({ ...form, ...part })
  const rentError = inputAmount(form.rent, 2, 2000) === null && 'Enter rent from $0 to $2,000.'
  const shareError = otherShareOf(form) === null && 'Enter a share above 0%, up to 99%.'
  const inputError = inputAmount(form.landlordInputs, 2, 100) === null && 'Enter 0% to 100%.'
  const fieldsAreRight = form.kind === 'cash' ? !rentError : !inputError && (form.share !== 'other' || !shareError)
  return <fieldset>
    <legend>{name}</legend>
    <label>Rent deal<select value={form.kind} onChange={(e) => set({ kind: e.target.value as DealForm['kind'] })}>
      <option value="cash">Cash rent</option><option value="share">Crop share</option>
    </select></label>
    {form.kind === 'cash'
      ? <AmountField label="Cash rent ($/ac)" value={form.rent} error={rentError} onChange={(rent) => set({ rent })} />
      : <>
        <label>Crop split<select value={form.share} onChange={(e) => set({ share: e.target.value })}>
          {Object.entries(shares).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}
          <option value="other">Other split</option>
        </select></label>
        {form.share === 'other' && <AmountField label="Landlord’s share of the crop (%)" value={form.otherShare} error={shareError} onChange={(otherShare) => set({ otherShare })} />}
        <AmountField label="Seed, fertilizer and chemicals the landlord pays (%)" value={form.landlordInputs} error={inputError} onChange={(landlordInputs) => set({ landlordInputs })} />
      </>}
    <label>Input plan<select value={form.planId} onChange={(e) => set({ planId: e.target.value })}>
      {plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
    </select></label>
    {deal === null && fieldsAreRight && <p className="rent-deal-error" role="alert">This plan has no costs yet. <Link to={'/profitability/budgets?budget=' + form.planId}>Add its costs</Link> to compare it.</p>}
  </fieldset>
}

function dealLabel(deal: RentDeal) {
  if (deal.kind === 'cash') return usd.format(deal.rentPerAcre) + ' cash rent'
  const { landlord, of } = deal.cropShare
  return of === 3 ? '2/3–1/3 share' : amount.format(100 - landlord) + '/' + amount.format(landlord) + ' share'
}

function Results({ a, b, prices, yields, point, change, onPick }: {
  a: RentDeal; b: RentDeal; prices: number[]; yields: number[]; point: { price: number; yield: number }; change: InputChange
  onPick: (point: { price: number; yield: number }) => void
}) {
  const result = compareRentDeals(a, b, point.price, point.yield, change)
  const parts = [rentDealResult(a, point.price, point.yield, change), rentDealResult(b, point.price, point.yield, change)]
  const even = evenPrice(a, b, point.yield, change)
  const other = { a: 'b', b: 'a' } as const
  const at = amount.format(point.yield) + ' bu/ac and ' + usd.format(point.price) + '/bu'
  const rows: Array<[string, (part: typeof parts[number]) => number]> = [
    ['Grain income', (p) => p.grain], ['Landlord’s grain', (p) => -p.landlordGrain], ['Cash rent', (p) => -p.rent], ['Your non-land costs', (p) => -p.costs],
  ]
  return <>
    <div className="rent-deal-answer" aria-live="polite">
      <h3>{result.winner === 'tie' ? 'Both deals pay the same' : names[result.winner] + ' pays ' + show(result.by) + ' more per acre'}</h3>
      <p>At {at}. {even
        ? 'At this yield, ' + names[other[even.above]] + ' wins below about ' + usd.format(even.price) + ' and ' + names[even.above] + ' wins above it.'
        : result.winner !== 'tie' && names[result.winner] + ' wins at every grain price at this yield.'}</p>
    </div>
    <div className="table-scroll"><table className="rent-deal-breakdown">
      <thead><tr><th scope="col">Per acre</th><th scope="col">A · {dealLabel(a)}</th><th scope="col">B · {dealLabel(b)}</th></tr></thead>
      <tbody>{rows.map(([label, value]) => <tr key={label}><th scope="row">{label}</th>
        {parts.map((part, i) => <td key={i}>{value(part) === 0 ? '–' : show(value(part))}</td>)}</tr>)}</tbody>
      <tfoot><tr><th scope="row">Your profit</th>{parts.map((part, i) => <td key={i}>{show(part.profit)}</td>)}</tr></tfoot>
    </table></div>
    <p>Both deals use the same yield. If the cheaper plan yields less, compare it at that lower yield too.</p>
    <h3 id="rent-deal-winner">Which deal wins at each price and yield</h3>
    <p>Each square shows the better deal and how much more it pays per acre. Tap one to see the numbers. <span className="matrix-swipe-hint">Swipe to see more prices.</span></p>
    <Grid labelledBy="rent-deal-winner" prices={prices} yields={yields} cell={(price, bushels) => {
      const c = compareRentDeals(a, b, price, bushels, change)
      const chosen = price === point.price && bushels === point.yield
      const text = c.winner === 'tie' ? 'Same' : c.winner.toUpperCase() + ' +' + show(c.by)
      return <button type="button" aria-pressed={chosen} className={chosen ? 'active-cell' : ''} data-winner={c.winner}
        aria-label={amount.format(bushels) + ' bu/ac at ' + usd.format(price) + '. ' + (c.winner === 'tie' ? 'Both deals pay the same' : names[c.winner] + ' pays ' + show(c.by) + ' more')}
        onClick={() => onPick({ price, yield: bushels })}>{text}</button>
    }} />
    <p className="matrix-answer">{at} · Deal A {show(result.a)} · Deal B {show(result.b)} per acre</p>
    <div className="rent-deal-profits">
      {([['a', a], ['b', b]] as const).map(([side, deal]) => <div key={side}>
        <h3 id={'rent-deal-profit-' + side}>{names[side]} profit per acre · {dealLabel(deal)}</h3>
        <Grid labelledBy={'rent-deal-profit-' + side} prices={prices} yields={yields} cell={(price, bushels) => {
          const { profit } = rentDealResult(deal, price, bushels, change)
          return <span data-status={profit < 0 ? 'Loss' : profit > 0 ? 'Profit' : 'Break-even'}>{show(profit)}</span>
        }} />
      </div>)}
    </div>
  </>
}

function Grid({ labelledBy, prices, yields, cell }: { labelledBy: string; prices: number[]; yields: number[]; cell: (price: number, bushels: number) => React.ReactNode }) {
  return <div className="matrix-scroll" role="region" aria-labelledby={labelledBy} tabIndex={0}>
    <table className="profit-matrix"><thead><tr><th scope="col">bu/ac</th>{prices.map((price) => <th scope="col" key={price}>{usd.format(price)}</th>)}</tr></thead>
      <tbody>{yields.map((bushels) => <tr key={bushels}><th scope="row">{amount.format(bushels)}</th>
        {prices.map((price) => <td key={price}>{cell(price, bushels)}</td>)}</tr>)}</tbody></table>
  </div>
}
