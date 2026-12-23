import { inviteMember } from './invite'
import { test, expect, type Page, type WebSocketRoute } from '@playwright/test'
import { randomBytes } from 'node:crypto'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const view = (p: Page) => p.locator('.monaco-editor .view-lines').first()
async function live(p: Page) {
  await expect(p.getByRole('status').filter({ hasText: 'Live' })).toBeVisible()
}
async function create(page: Page) {
  await page.goto('/')
  await button(page, 'Create Room').click()
  await live(page)
}
test('multiple files, all language modes, chat history and live permission changes', async ({
  page,
  browser,
}) => {
  await create(page)
  const guest = await browser.newPage()
  await guest.goto(await inviteMember(page))
  await live(guest)
  await expect(button(guest, 'New file')).toHaveCount(0)
  await expect(guest.getByLabel('Language')).toBeDisabled()
  await button(guest, 'Chat').click()
  await expect(guest.getByText(/View only/)).toBeVisible()
  await button(page, 'People').click()
  await page.getByRole('combobox', { name: /Role for/ }).selectOption('editor')
  await expect(guest.getByLabel('Message', { exact: true })).toBeVisible()
  await live(guest)
  await button(page, 'Chat').click()
  const text = 'A note <b>as text</b>'
  await guest.getByLabel('Message', { exact: true }).fill(text)
  await button(guest, 'Send message').click()
  await expect(page.getByRole('log')).toContainText(text)
  await button(page, 'New file').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('File name').fill('experiment.py')
  await expect(dialog.getByLabel('Language')).toHaveValue('python')
  await button(page, 'Create file').click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByLabel('Language')).toHaveValue('python')
  await live(page)
  await view(page).click()
  await page.keyboard.insertText('print(12345)')
  await expect(view(guest)).toContainText('Pairpad')
  await guest.getByTitle('experiment.py', { exact: true }).click()
  await expect(view(guest)).toContainText('12345')
  for (const language of ['cpp', 'java', 'javascript', 'typescript', 'python']) {
    await page.getByLabel('Language').selectOption(language)
    await expect(guest.getByLabel('Language')).toHaveValue(language)
  }
  await button(page, 'Rename experiment.py').click()
  await dialog.getByLabel('File name').fill('result.py')
  await button(page, 'Rename file').click()
  await expect(dialog).toHaveCount(0)
  await expect(button(guest, 'Rename result.py')).toBeVisible()
  await guest.reload()
  await live(guest)
  await expect(view(guest)).toContainText('12345')
  await button(guest, 'Chat').click()
  await expect(guest.getByRole('log')).toContainText(text)
  await button(page, 'People').click()
  await page.getByRole('combobox', { name: /Role for/ }).selectOption('viewer')
  await expect(guest.getByText(/View only/)).toBeVisible()
  await live(guest)
  await button(page, 'Delete result.py').click()
  await button(page, 'Delete file').click()
  await expect(view(guest)).toContainText('Pairpad')
  await expect(button(page, 'Delete index.ts')).toBeDisabled()
  await guest.close()
})

test('guest registers, signs out and returns as owner in a fresh browser', async ({
  page,
  browser,
  baseURL,
}) => {
  await create(page)
  const invite = page.url()
  const password = randomBytes(24).toString('hex')
  const username = 'owner_' + randomBytes(5).toString('hex')
  await button(page, 'Account').click()
  await button(page, 'Create account').click()
  const fill = async (p: Page) => {
    await p.getByLabel('Username').fill(username)
    await p.getByLabel('Password').fill(password)
  }
  await fill(page)
  await button(page, 'Create account').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await live(page)
  await button(page, 'Account').click()
  await expect(page.getByRole('dialog')).toContainText(username)
  await button(page, 'Sign out').click()
  await expect(page).toHaveURL(baseURL + '/')
  const next = await browser.newPage({ baseURL })
  await next.goto('/')
  await button(next, 'Sign in').click()
  await fill(next)
  await next.getByRole('dialog').getByRole('button', { name: 'Sign in', exact: true }).click()
  await button(next, 'Account').click()
  await next.getByRole('link', { name: new RegExp(invite.split('/').at(-1)!) }).click()
  await live(next)
  await expect(next.getByText('owner', { exact: true })).toBeVisible()
  await next.close()
})

test('reconnects after interrupted sockets and merges offline edits without a reload', async ({
  page,
  browser,
}) => {
  const clients = new Set<WebSocketRoute>()
  let offline = false
  await page.routeWebSocket('**/sync/**', (ws) => {
    if (offline) {
      void ws.close({ code: 1012 })
      return
    }
    clients.add(ws)
    ws.connectToServer()
  })
  await create(page)
  const guest = await browser.newPage()
  await guest.goto(await inviteMember(page))
  await live(guest)
  await button(page, 'People').click()
  await page.getByRole('combobox', { name: /Role for/ }).selectOption('editor')
  await expect(guest.getByText('editor', { exact: true })).toBeVisible()
  await live(guest)
  offline = true
  await Promise.all([...clients].map((ws) => ws.close({ code: 1012 })))
  await expect(page.getByText(/Keep this tab open/)).toBeVisible()
  for (const [p, word] of [
    [page, 'offline'],
    [guest, 'remote'],
  ] as const) {
    await view(p).click()
    await p.keyboard.press('ControlOrMeta+End')
    await p.keyboard.insertText(word)
    await expect(view(p)).toContainText(word)
  }
  offline = false
  await live(page)
  await expect(view(guest)).toContainText('offline')
  await expect(view(page)).toContainText('remote')
  await guest.close()
})
