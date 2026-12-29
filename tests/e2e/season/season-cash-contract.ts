import type { Locator } from '@playwright/test'

export async function fillSeasonCashContract(form: Locator, bushels: string, start: string, number: string) {
  await form.getByLabel('Buyer').fill('Synthetic Elevator')
  await form.getByLabel('Type').selectOption('cash_spot')
  await form.getByRole('spinbutton', { name: 'Bushels', exact: true }).fill(bushels)
  await form.getByLabel('Cash $/bu').fill('4.25')
  await form.locator('summary').filter({ hasText: 'Delivery dates, contract #, premium (optional)' }).click()
  await form.getByLabel('Start', { exact: true }).fill(start)
  await form.getByLabel('End', { exact: true }).fill('2027-12-15')
  await form.getByLabel('Contract #').fill(number)
}
