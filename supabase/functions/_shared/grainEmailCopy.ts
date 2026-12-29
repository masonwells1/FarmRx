export type GrainEmailDetails = {
  kind: 'price_target' | 'target_deadline' | 'usda_report' | 'marketing_price_target' | 'marketing_pct_marketed_goal' | 'marketing_deadline'
  crop_year: number | null
  commodity_name: string | null
  reminder_date: string | null
  report_name: string | null
  threshold: number | null
  direction: string | null
  bid_price: number | null
  bid_date: string | null
  marketed_pct: number | null
  today: string
}

const urls = { plan: 'https://farm-rx.vercel.app/grain/plan', alerts: 'https://farm-rx.vercel.app/grain/alerts', grain: 'https://farm-rx.vercel.app/grain' }
const price = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 6 })
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 6 })
const safeText = (value: string | null, fallback: string) => value?.replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 100) || fallback
const safeNumber = (value: number | null, max = 1_000_000_000) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max ? value : null
const validDate = (value: string | null) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value ? value : null
const dateLabel = (value: string | null) => {
  const date = validDate(value)
  return date ? new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${date}T00:00:00Z`)) : null
}

export function grainEmailCopy(row: GrainEmailDetails): { subject: string; text: string } {
  const year = Number.isInteger(row.crop_year) && row.crop_year! >= 1900 && row.crop_year! <= 9999 ? `${row.crop_year} ` : ''
  const commodity = safeText(row.commodity_name, 'your crop')
  const crop = `${year}${commodity}`
  const reminderDate = validDate(row.reminder_date)
  const reminder = dateLabel(reminderDate)
  const today = validDate(row.today)
  const dueIn = reminderDate && today ? Math.round((Date.parse(`${reminderDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) : null
  const due = dueIn === null ? 'coming up' : dueIn === 0 ? 'due today' : dueIn === 1 ? 'due tomorrow' : dueIn > 0 ? `due in ${dueIn} days` : `was due ${Math.abs(dueIn)} days ago`
  const target = safeNumber(row.threshold)
  let subject = `Farm Rx ${commodity} grain alert`
  let detail = 'A saved grain alert needs your review.'
  let link = urls.alerts

  if (row.kind === 'price_target' || row.kind === 'marketing_price_target') {
    const bidPrice = safeNumber(row.bid_price)
    const bidDate = dateLabel(row.bid_date)
    const direction = row.direction === 'at_or_below' ? 'or lower' : 'or higher'
    const targetText = target === null ? 'your saved target' : `${price.format(target)}/bu`
    const bidText = bidPrice === null ? `A cash bid reached your ${targetText} alert` : `The${bidDate ? ` ${bidDate}` : ''} cash bid for ${crop} was ${price.format(bidPrice)}/bu`
    subject = `Farm Rx ${commodity} price alert`
    detail = `${bidText}. Your alert was set for ${targetText}${target === null ? '' : ` ${direction}`}. Review your bids and plan.`
    if (row.kind === 'price_target') link = urls.plan
  } else if (row.kind === 'target_deadline' || row.kind === 'marketing_deadline') {
    subject = `Farm Rx ${commodity} marketing reminder`
    detail = `Your ${crop} marketing target is ${due}${reminder ? ` (${reminder})` : ''}. Review your grain plan.`
    if (row.kind === 'target_deadline') link = urls.plan
  } else if (row.kind === 'usda_report') {
    subject = 'Farm Rx USDA report reminder'
    detail = `${safeText(row.report_name, 'The USDA grain report')} is scheduled for ${reminder ?? 'an upcoming date'}. Review your grain plan.`
    link = urls.grain
  } else if (row.kind === 'marketing_pct_marketed_goal') {
    const goal = target === null || target > 100 ? null : `${percent.format(target / 100)}`
    const contracted = safeNumber(row.marketed_pct, 100)
    const contractedText = contracted === null ? null : goal && contracted < target! && percent.format(contracted / 100) === goal ? `just under ${goal}` : percent.format(contracted / 100)
    subject = `Farm Rx ${commodity} marketed goal`
    detail = `You’ve contracted ${contractedText ?? 'some'} of your ${crop} crop. Your goal is ${goal ?? 'your saved goal'}. Review your grain plan.`
  }

  return { subject, text: `${detail}\n\n${link}` }
}
