import { test, expect, type Page } from '@playwright/test'
import { inviteMember } from './invite'

const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const source = (p: Page) => p.locator('.monaco-editor .view-lines').first()
async function live(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Live' })).toBeVisible()
}
async function create(p: Page) {
  await p.goto('/')
  await btn(p, 'Create Room').click()
  await live(p)
}
async function edit(p: Page, text: string) {
  await source(p).click()
  await p.keyboard.press('ControlOrMeta+a')
  await p.keyboard.insertText(text)
}

test('single-use invitations protect raw room URLs, and removal ends live access', async ({
  page,
  browser,
}) => {
  await create(page)
  const guest = await browser.newPage()
  await guest.goto(page.url())
  await expect(guest.getByRole('alert')).toContainText('Room not found')
  await guest.goto(await inviteMember(page, 'editor'))
  await live(guest)
  expect(guest.url()).toEqual(page.url())
  await expect(btn(guest, 'Invite')).toHaveCount(0)
  await expect(btn(guest, 'New file')).toBeVisible()
  await btn(page, 'People').click()
  await btn(page, 'Remove').click()
  await btn(page, 'Confirm removal').click()
  await expect(guest.getByRole('alert').filter({ hasText: 'Access removed' })).toBeVisible()
  await expect(guest.locator('.monaco-editor')).toHaveCount(0)
  await guest.reload()
  await expect(guest.getByRole('alert')).toContainText('Room not found')
  await guest.close()
})

test('owner restores a persistent version for both browsers and keeps a backup', async ({
  page,
  browser,
}) => {
  await create(page)
  const guest = await browser.newPage()
  await guest.goto(await inviteMember(page, 'editor'))
  await live(guest)
  await edit(page, 'const historyValue = 100')
  await expect(source(guest)).toContainText('100')
  await btn(page, 'Version history').click()
  await page.getByLabel('Version name').fill('Working solution')
  await btn(page, 'Save version').click()
  await expect(page.getByText('Working solution')).toBeVisible()
  await btn(page, 'Close').click()
  await edit(guest, 'const historyValue = 200')
  await expect(source(page)).toContainText('200')
  await btn(guest, 'Version history').click()
  await guest.getByText('Working solution').click()
  await expect(guest.getByLabel('Snapshot contents')).toContainText('100')
  await expect(btn(guest, 'Restore version')).toHaveCount(0)
  await btn(guest, 'Close').click()
  await page.reload()
  await live(page)
  await btn(page, 'Version history').click()
  await page.getByText('Working solution').click()
  await btn(page, 'Restore version').click()
  await btn(page, 'Confirm restore').click()
  for (const p of [page, guest]) {
    await expect(source(p)).toContainText('100')
    await live(p)
  }
  await btn(page, 'Version history').click()
  await page.getByText(/Before restoring/).click()
  await expect(page.getByLabel('Snapshot contents')).toContainText('200')
  await guest.close()
})

test('browser sandbox runs TypeScript and JS, maintains a local REPL and denies network capabilities', async ({
  page,
  context,
}) => {
  await create(page)
  const output = page.getByLabel('Console output')
  const input = page.getByLabel('Console input')
  const requests: string[] = []
  context.on('request', (r) => {
    if (r.url().includes('runner-probe')) requests.push(r.url())
  })
  const script = page.waitForResponse((r) => r.url().includes('runner.worker'))
  await btn(page, 'Run').click()
  expect((await script).headers()['content-security-policy']).toContain("connect-src 'none'")
  await expect(output).toContainText('Hello, Pairpad!')
  await input.fill('const answer: number = 40')
  await input.press('Enter')
  await expect(output).toContainText('undefined')
  await input.fill('answer + 2')
  await input.press('Enter')
  await expect(output).toContainText('42')
  await input.press('ArrowUp')
  await expect(input).toHaveValue('answer + 2')
  await btn(page, 'Clear output').click()
  await expect(output).not.toContainText('42')
  await page.getByLabel('Language', { exact: true }).selectOption('javascript')
  await expect(page.getByLabel('Language', { exact: true })).toHaveValue('javascript')
  await edit(
    page,
    `console.log("JS", 6*7);
console.log([typeof document,typeof window,typeof Worker,typeof self,typeof WebSocket,typeof fetch,typeof XMLHttpRequest,typeof require,typeof process,typeof importScripts,typeof postMessage].every(v=>v==="undefined"));
fetch('/runner-probe')`,
  )
  await btn(page, 'Run').click()
  await expect(output).toContainText('JS 42')
  await expect(output).toContainText('true')
  await expect(output).toContainText('ReferenceError')
  expect(requests).toEqual([])
  for (const lang of ['java', 'python', 'cpp']) {
    await page.getByLabel('Language', { exact: true }).selectOption(lang)
    await expect(page.getByText(/execution unavailable/)).toBeVisible()
    await expect(btn(page, 'Run')).toHaveCount(0)
  }
})

test('timeouts, stop, output limits, errors and subsequent execution', async ({ page }) => {
  await create(page)
  const output = page.getByLabel('Console output')
  const run = async (text: string) => {
    await edit(page, text)
    await btn(page, 'Run').click()
  }
  await run('while(true) {}')
  await expect(output).toContainText('timed out')
  await run('while(true) {}')
  await btn(page, 'Stop').click()
  await expect(output).toContainText('Stopped')
  await run('for(let i=0;i<5000;i++) console.log(i)')
  await expect(output).toContainText('Output limit reached')
  expect(await output.locator('div').count()).toBeLessThan(106)
  await run('console.log("x".repeat(500000))')
  await expect(output).toContainText('Output limit reached')
  expect((await output.innerText()).length).toBeLessThan(8400)
  await run('throw new Error("example failure")')
  await expect(output).toContainText('example failure')
  await run('console.log("recovered")')
  await expect(output).toContainText('recovered')
})
