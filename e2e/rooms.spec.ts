import { inviteMember } from './invite'
import { test, expect, type Page, type WebSocketRoute } from '@playwright/test'

async function live(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Live' })).toBeVisible()
  await expect(page.locator('.monaco-editor').first()).toBeVisible()
}
const code = (page: Page) => page.locator('.monaco-editor .view-lines').first()

test('chat catches up after reconnect and rejoin, with same-account session rotation', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90000)
  const peer = await browser.newPage({ baseURL })
  const headers = { Origin: baseURL!, 'X-Pairpad': '1' }
  const owner = { name: 'chat_owner', password: crypto.randomUUID() }
  const editor = { name: 'chat_editor', password: crypto.randomUUID() }
  for (const [client, data] of [
    [page, owner],
    [peer, editor],
  ] as const)
    expect((await client.request.post('/api/auth/register', { headers, data })).status()).toBe(201)
  const chat = (client: Page) => client.getByRole('log')
  const open = (client: Page) => client.getByRole('button', { name: 'Chat', exact: true }).click()
  async function send(client: Page, body: string) {
    await client.getByRole('textbox', { name: 'Message' }).fill(body)
    await client.getByRole('button', { name: 'Send message' }).click()
  }
  let blocked = false
  let roomSocket: WebSocketRoute | undefined
  await peer.routeWebSocket(/\/sync\/[a-z0-9-]+$/, (socket) => {
    if (blocked) socket.close({ code: 1012 })
    else {
      roomSocket = socket
      socket.connectToServer()
    }
  })
  try {
    await page.goto('/')
    await page.getByRole('button', { name: 'Create Room' }).click()
    await live(page)
    await peer.goto(await inviteMember(page, 'editor'))
    await live(peer)
    await open(page)
    await open(peer)
    await send(peer, 'Before reconnect')
    await expect(chat(page)).toContainText('Before reconnect')

    blocked = true
    roomSocket?.close({ code: 1012 })
    await expect(peer.getByRole('status').filter({ hasText: /^Reconnecting$/ })).toBeVisible()
    await send(page, 'Persisted during outage')
    await expect(chat(page)).toContainText('Persisted during outage')
    blocked = false
    await live(peer)
    await expect(chat(peer).getByText('Persisted during outage')).toHaveCount(1)

    expect((await peer.request.post('/api/auth/login', { headers, data: editor })).status()).toBe(
      204,
    )
    await expect
      .poll(async () => {
        return chat(peer).getByText('Persisted during outage').count()
      })
      .toBe(1)
    await expect(peer.getByRole('status').filter({ hasText: /^Live$/ })).toBeVisible()
    await send(peer, 'After rotating session')
    await expect(chat(page)).toContainText('After rotating session')

    for (let cycle = 1; cycle <= 2; cycle++) {
      await peer.getByRole('link', { name: 'Leave room' }).click()
      await expect(page.getByText('1 connected')).toBeVisible()
      await send(page, 'Between visits ' + cycle)
      await peer.goto(page.url())
      await live(peer)
      await open(peer)
      await expect(chat(peer).getByText('Between visits ' + cycle)).toHaveCount(1)
      await send(peer, 'Returned ' + cycle)
      await expect(chat(page).getByText('Returned ' + cycle)).toHaveCount(1)
    }

    expect((await peer.request.post('/api/auth/login', { headers, data: owner })).status()).toBe(
      204,
    )
    await expect(peer.getByRole('alert').filter({ hasText: 'Your account changed' })).toBeVisible()
    await expect(chat(peer)).toHaveCount(0)
  } finally {
    await peer.close()
  }
})

async function approve(owner: Page, guest: Page) {
  await expect(guest.getByText('viewer', { exact: true })).toBeVisible()
  await owner.getByRole('button', { name: 'People', exact: true }).click()
  await owner.getByRole('combobox', { name: /Role for/ }).selectOption('editor')
  await expect(guest.getByText('editor', { exact: true })).toBeVisible()
  await live(guest)
  await owner.getByRole('button', { name: 'Close people' }).click()
}

test('create, copy, join, exchange edits and reload a persisted room', async ({
  page,
  browser,
  baseURL,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/')
  await expect(page.getByText('All systems online')).toBeVisible()
  await page.getByRole('button', { name: 'Create Room' }).click()
  await live(page)
  await expect(code(page)).toContainText('Pairpad')
  const invite = await inviteMember(page, 'viewer', true)
  const guest = await browser.newPage({ baseURL })
  guest.on('pageerror', (error) => errors.push(error.message))
  await guest.goto('/')
  await guest.getByRole('button', { name: 'Join Room' }).click()
  await guest.getByLabel('Room code or link').fill(invite)
  await guest.getByRole('dialog').getByRole('button', { name: 'Join Room' }).click()
  await live(guest)
  await expect(page.getByText('2 connected')).toBeVisible()
  await approve(page, guest)
  await code(page).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('const alpha = 42')
  await expect(code(page)).toContainText('alpha')
  await expect(code(guest)).toContainText('alpha')
  await code(guest).click()
  await guest.keyboard.press('ControlOrMeta+End')
  await guest.keyboard.insertText(' // beta')
  await expect(code(page)).toContainText('beta')
  await expect(page.locator('.yRemoteSelectionHead').first()).toBeAttached()
  await guest.keyboard.press('ControlOrMeta+z')
  await expect(code(page)).not.toContainText('beta')
  await expect(code(page)).toContainText('alpha')
  await guest.keyboard.press('ControlOrMeta+Shift+z')
  await expect(code(page)).toContainText('beta')
  await guest.close()
  await expect(page.getByText('1 connected')).toBeVisible()
  await page.getByRole('link', { name: 'Leave room' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  // Wait for the idle room to be flushed and evicted before reopening.
  await page.waitForTimeout(1300)
  await page.goto(invite)
  await live(page)
  await expect(code(page)).toContainText('alpha')
  await expect(code(page)).toContainText('beta')
  expect(errors).toEqual([])
})
test('phone layout, theme, help, and join errors', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await page.getByRole('button', { name: 'Use light theme' }).click()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Use dark theme' })).toBeVisible()
  await page.getByRole('button', { name: 'How it works' }).click()
  await expect(page.getByRole('dialog')).toContainText('Invite a teammate')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Join Room' }).click()
  const field = page.getByLabel('Room code or link')
  await field.fill('nope')
  await field.press('Enter')
  await expect(page.getByRole('alert')).toContainText('valid code')
  await field.fill('0000-0000-0000')
  await field.press('Enter')
  await expect(page.getByRole('alert')).toContainText('Room not found')
  await page.goto('/room/0000-0000-0000')
  await expect(page.getByRole('alert')).toContainText('Room not found')
})

test('simultaneous edits converge and a separate room stays isolated', async ({
  browser,
  page,
  baseURL,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Create Room' }).click()
  await live(page)
  const guest = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 } })
  await guest.goto('/')
  await guest.getByRole('button', { name: 'Join Room' }).click()
  const field = guest.getByLabel('Room code or link')
  await field.fill(await inviteMember(page))
  await field.press('Enter')
  await live(guest)
  await expect(page.getByText('2 connected')).toBeVisible()
  await approve(page, guest)
  const other = await browser.newPage({ baseURL })
  await other.goto('/')
  await other.getByRole('button', { name: 'Create Room' }).click()
  await live(other)
  const editBoundary = async (client: Page, key: 'Home' | 'End', word: string) => {
    await code(client).click()
    await client.keyboard.press('ControlOrMeta+' + key)
    await client.keyboard.insertText(word)
  }
  // Exercise concurrent, disjoint edits. A cursor inside an incoming edit can
  // legitimately interleave the two words when both writers use the same boundary.
  await Promise.all([
    editBoundary(page, 'Home', '// north\n'),
    editBoundary(guest, 'End', '\n// south'),
  ])
  for (const client of [page, guest]) {
    await expect(code(client)).toContainText('north')
    await expect(code(client)).toContainText('south')
  }
  expect(await code(guest).textContent()).toEqual(await code(page).textContent())
  await expect(other.getByText('1 connected')).toBeVisible()
  await expect(code(other)).not.toContainText(/north|south/)
  await guest.close()
  await other.close()
})
