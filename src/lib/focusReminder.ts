// Only a row rendered from the current farm can receive focus. No record is opened for editing.
export function focusReminder(row: HTMLElement | null) {
  if (!row) return
  row.focus({ preventScroll: true })
  row.scrollIntoView({ block: 'center' })
}
