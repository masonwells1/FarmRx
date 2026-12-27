import { NavLink } from 'react-router'

/** Header tab bar inside a section (Farm Profit Manager pattern, Mason-approved 2026-07-13):
 * the left sidebar picks the section, these tabs pick the page within it. */
export function SectionTabs({ base, tabs, state }: { base: string; state?: unknown; tabs: Array<{ slug: string; label: string }> }) {
  return <nav className="section-tabs" aria-label="Section pages">
    {tabs.map((tab) => <NavLink key={tab.slug} state={state} to={tab.slug ? `${base}/${tab.slug}` : base} end={tab.slug === ''} className={({ isActive }) => isActive ? 'active' : undefined}>{tab.label}</NavLink>)}
  </nav>
}
