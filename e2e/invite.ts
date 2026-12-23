import { expect, type Page } from '@playwright/test'
export async function inviteMember(page: Page, role = 'viewer', copy = false) {
  await page.getByRole('button', { name: 'Invite', exact: true }).click()
  await page.getByRole('combobox', { name: 'Access', exact: true }).selectOption(role)
  await page.getByRole('button', { name: 'Create invitation' }).click()
  const link = await page.getByRole('textbox', { name: 'Private invitation' }).inputValue()
  expect(link.startsWith(page.url() + '#invite=')).toBe(true)
  if (copy) {
    await page.getByRole('button', { name: 'Copy link' }).click()
    await expect(page.getByRole('button', { name: 'Copied!' })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link)
  }
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  return link
}
