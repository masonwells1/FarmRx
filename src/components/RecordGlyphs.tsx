import type { ReactNode } from 'react'
import type { TodayRecordKind } from '../data/todayTiles'

export function glyph(d: string): ReactNode { return <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg> }
export const tileGlyphs: Record<TodayRecordKind, string> = {
  rain: 'M7 16a4 4 0 0 1 .5-8 6 6 0 0 1 11.5 1.5A3.5 3.5 0 0 1 18.5 16zM8 19l-1 2M12 19l-1 2M16 19l-1 2',
  scouting: 'M19 10a7 7 0 1 0-14 0c0 5 7 11 7 11s7-6 7-11M15 10a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
  spray: 'M9 3h6v4H9zM7 7h10l1 14H6zM12 11v6',
  task: 'M5 5h14v14H5zM8 12l3 3 5-6',
  harvest: 'M3 20h18M5 20V10l7-6 7 6v10M9 20v-6h6v6',
  grain_delivery: 'M3 16V7h11v9M14 10h4l3 4v2M6 19a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M16 19a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0', program_pass: 'M4 4h16v16H4zM4 10h16M9 4v6'
}
