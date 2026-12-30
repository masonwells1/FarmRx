import { grainEmailCopy, type GrainEmailDetails } from './grainEmailCopy.ts'

const base: GrainEmailDetails = { kind: 'price_target', crop_year: 2027, commodity_name: 'Yellow Corn', reminder_date: null, report_name: null, threshold: 4.8, direction: 'at_or_above', bid_price: 4.92, bid_date: '2026-12-28', marketed_pct: null, today: '2026-12-29' }
const check = (kind: GrainEmailDetails['kind'], values: Partial<GrainEmailDetails>, patterns: RegExp[], url: string) => {
  const result = grainEmailCopy({ ...base, ...values, kind })
  if (patterns.some((pattern) => !pattern.test(result.subject + result.text)) || !result.text.includes(url) || result.subject.includes('$')) throw new Error(`Grower email copy failed for ${kind}: ${result.subject}\n${result.text}`)
}

check('price_target', {}, [/Dec 28, 2026 cash bid/, /2027 Yellow Corn/, /\$4\.92\/bu/, /\$4\.80\/bu or higher/, /bids and plan/], 'https://farm-rx.vercel.app/grain/plan')
check('price_target', { bid_price: 4.1275 }, [/\$4\.1275\/bu/], 'https://farm-rx.vercel.app/grain/plan')
check('marketing_price_target', { direction: 'at_or_below' }, [/\$4\.80\/bu or lower/], 'https://farm-rx.vercel.app/grain/alerts')
check('target_deadline', { reminder_date: '2026-12-29' }, [/due today \(Dec 29, 2026\)/], 'https://farm-rx.vercel.app/grain/plan')
check('marketing_deadline', { reminder_date: '2027-01-05' }, [/due in 7 days \(Jan 5, 2027\)/], 'https://farm-rx.vercel.app/grain/alerts')
check('usda_report', { report_name: 'Grain Stocks', reminder_date: '2027-01-12' }, [/Grain Stocks/, /Jan 12, 2027/], 'https://farm-rx.vercel.app/grain')
check('marketing_pct_marketed_goal', { threshold: 35, marketed_pct: 28.5 }, [/contracted 28\.5%/, /goal is 35%/], 'https://farm-rx.vercel.app/grain/alerts')
check('marketing_pct_marketed_goal', { threshold: 28.4500001, marketed_pct: 28.45 }, [/contracted just under 28\.45%/, /goal is 28\.45%/], 'https://farm-rx.vercel.app/grain/alerts')

check('target_deadline', { reminder_date: '2027-02-31' }, [/target is coming up\. Review/], 'https://farm-rx.vercel.app/grain/plan')
check('marketing_deadline', { reminder_date: '2026-12-28' }, [/target is past due \(Dec 28, 2026\)/], 'https://farm-rx.vercel.app/grain/alerts')
const guarded = grainEmailCopy({ ...base, commodity_name: '<img>\nY Corn', threshold: Number.NaN, bid_price: -1 })
if (guarded.text.includes('<img>') || guarded.text.includes('NaN') || guarded.text.includes('$-1') || !guarded.text.startsWith('A cash bid reached your saved target.')) throw new Error('Grower email copy must guard invalid display values.')

console.log('Grain email copy regressions passed (all alert kinds, friendly dates, exact prices, safe percentages and wording).')
