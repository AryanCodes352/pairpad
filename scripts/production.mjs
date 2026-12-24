import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { fork, execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  copyFileSync,
  chmodSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:https'
import { createServer as tcp } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { createProxyServer } from 'http-proxy-3'
import { chromium, expect } from '@playwright/test'
import { WebSocket } from 'ws'
import { fakeMediaArgs } from '../e2e/media-fixture.ts'
import { observeCall, soakCall } from './call-soak.mjs'

const host = '127.0.0.1'
async function listen(server) {
  server.listen(0, host)
  await once(server, 'listening')
  return server.address().port
}
async function availablePort() {
  const server = tcp()
  const port = await listen(server)
  await new Promise((resolve) => server.close(resolve))
  return port
}

async function temporaryDatabase(dir, password) {
  const port = await availablePort()
  const data = join(dir, 'pg')
  const pg = (program, args) =>
    execFileSync(join(process.env.PG_BIN || '', program), args, {
      cwd: dir,
      windowsHide: true,
      stdio: program === 'pg_ctl' ? 'ignore' : 'pipe',
    })
  const pwfile = join(dir, 'password')
  writeFileSync(pwfile, password + '\n', { mode: 0o600 })
  pg('initdb', [
    '-D',
    data,
    '-U',
    'pairpad',
    '-A',
    'scram-sha-256',
    '--pwfile=' + pwfile,
    '--no-locale',
    '-E',
    'UTF8',
  ])
  rmSync(pwfile)
  for (const file of ['server.crt', 'server.key']) copyFileSync(join(dir, file), join(data, file))
  chmodSync(join(data, 'server.key'), 0o600)
  pg('pg_ctl', [
    '-D',
    data,
    '-l',
    join(dir, 'postgres.log'),
    '-o',
    '-h ' + host + ' -p ' + port + ' -c ssl=on',
    '-w',
    'start',
  ])
  return {
    url: 'postgresql://pairpad:' + password + '@' + host + ':' + port + '/postgres?sslmode=require',
    close: () => pg('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']),
  }
}

async function startService(cleanup, port, origin, url, cert) {
  const child = fork('apps/backend/dist/index.js', [], {
    silent: true,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      PUBLIC_ORIGIN: origin,
      HOST: host,
      DATABASE_URL: url,
      DIRECT_URL: url,
      NODE_EXTRA_CA_CERTS: cert,
      CHECKPOINT_DISABLE: '1',
    },
  })
  let logs = ''
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => {
      logs += chunk
    })
  const stopped = once(child, 'exit')
  async function close() {
    if (!child.connected) return
    child.send('shutdown')
    const timer = setTimeout(() => child.kill(), 10000)
    const [code] = await stopped
    clearTimeout(timer)
    assert.equal(code, 0)
    assert.ok(
      !logs.includes(new URL(url).password),
      'Unexpected database credential in service logs',
    )
  }
  cleanup.push(close)
  // Allow the service's 120-second migration timeout plus connection setup.
  const deadline = Date.now() + 150000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        'Production startup failed. ' +
          (logs.match(/Migration failed\. (P\d{4})?/)?.[0] ?? 'Check database and build.'),
      )
    }
    const response = await fetch('http://' + host + ':' + port + '/healthz').catch(() => null)
    if (response?.ok) return close
    await delay(100)
  }
  child.kill()
  await stopped
  throw new Error('Production startup timed out')
}

const button = (page, name) => page.getByRole('button', { name, exact: true })
const source = (page) => page.locator('.monaco-editor .view-lines').first()
const live = (page) =>
  expect(page.getByRole('status').filter({ hasText: 'Live' })).toBeVisible({ timeout: 20000 })
async function insert(page, text, replace = false) {
  await source(page).click()
  await page.keyboard.press(replace ? 'ControlOrMeta+a' : 'ControlOrMeta+End')
  await page.evaluate((value) => {
    const clipboardData = new globalThis.DataTransfer()
    clipboardData.setData('text/plain', value)
    globalThis.document.activeElement.dispatchEvent(
      new globalThis.ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    )
  }, text)
}
async function register(page, name) {
  const response = await page.evaluate(
    async (body) =>
      (
        await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Pairpad': '1' },
          body: JSON.stringify(body),
        })
      ).status,
    { name, password: randomBytes(32).toString('hex') },
  )
  assert.equal(response, 201)
  await page.reload()
}

test('production · TLS PostgreSQL, secure browser sessions, WSS and restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pairpad-prod-'))
  // Only this fresh, disposable cluster receives migrations. Never read a developer DB URL.
  const cert = join(dir, 'server.crt')
  const key = join(dir, 'server.key')
  const cleanup = []
  t.after(async () => {
    const failures = []
    for (const fn of cleanup.reverse()) {
      try {
        await fn()
      } catch (error) {
        failures.push(error)
      }
    }
    if (failures.length) throw failures[0]
  })
  cleanup.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 4 }))
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=IP:127.0.0.1,DNS:localhost',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'pipe', windowsHide: true },
  )
  const db = await temporaryDatabase(dir, randomBytes(24).toString('hex'))
  cleanup.push(db.close)
  const port = await availablePort()
  const target = 'http://' + host + ':' + port
  const proxy = createProxyServer({
    target,
    headers: { 'x-forwarded-proto': 'https', 'x-forwarded-for': host },
  })
  proxy.on('error', (_error, _request, res) => res.destroy())
  const edge = createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (req, res) =>
    proxy.web(req, res),
  )
  edge.on('upgrade', (req, socket, head) => proxy.ws(req, socket, head))
  const origin = 'https://' + host + ':' + (await listen(edge))
  cleanup.push(() => {
    edge.close()
    edge.closeAllConnections()
  })
  const start = () => startService(cleanup, port, origin, db.url, cert)
  const stop = await start()
  assert.equal((await fetch(target + '/api/health')).status, 403)
  const channel =
    process.env.PLAYWRIGHT_CHANNEL ??
    (existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe') ? 'chrome' : undefined)
  const browser = await chromium.launch({
    channel,
    args: fakeMediaArgs(dir),
  })
  cleanup.push(() => browser.close())
  const remoteBrowser = await chromium.launch({
    channel,
    args: fakeMediaArgs(dir, true),
  })
  cleanup.push(() => remoteBrowser.close())
  const options = { ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } }
  const page = await browser.newPage(options)
  const peer = await remoteBrowser.newPage(options)
  const callSignals =
    process.env.PAIRPAD_CALL_SOAK === '1'
      ? await Promise.all([page, peer].map(observeCall))
      : undefined
  const sockets = []
  const errors = []
  for (const p of [page, peer]) {
    p.on('websocket', (ws) => sockets.push(ws.url()))
    p.on('pageerror', (e) => errors.push(e.name))
    p.setDefaultTimeout(15000)
  }
  const home = await page.goto(origin)
  assert.equal(home.status(), 200)
  assert.equal((await page.request.get(origin + '/pairpad.svg')).status(), 200)
  assert.match(home.headers()['strict-transport-security'], /max-age=/)
  assert.match(home.headers()['content-security-policy'], /wss:/)
  await page.getByText('All systems online').waitFor()
  if (process.env.PAIRPAD_SCREENSHOTS === '1') {
    await page.evaluate(() => globalThis.document.fonts.ready)
    await page.screenshot({ path: 'docs/screenshots/landing.png', fullPage: true })
  }
  assert.equal((await page.request.get(origin + '/.env')).status(), 404)
  assert.equal(
    (
      await page.request.post(origin + '/api/auth/guest', {
        headers: { Origin: 'https://other.invalid', 'X-Pairpad': '1' },
      })
    ).status(),
    403,
  )
  const badSocket = new WebSocket(origin.replace('https:', 'wss:') + '/sync/0000-0000-0000', {
    origin: 'https://other.invalid',
    ca: readFileSync(cert),
  })
  assert.equal((await once(badSocket, 'close'))[0], 4403)
  await register(page, 'arjun')
  await peer.goto(origin)
  await register(peer, 'maya')
  await button(page, 'Create Room').click()
  await live(page)
  const session = (await page.context().cookies()).find((c) => c.name === '__Host-pairpad_session')
  assert.ok(
    session?.secure && session.httpOnly && session.sameSite === 'Strict' && session.path === '/',
  )
  const room = page.url()
  await button(page, 'Invite').click()
  await page.getByRole('combobox', { name: 'Access', exact: true }).selectOption('editor')
  await button(page, 'Create invitation').click()
  const link = await page.getByRole('textbox', { name: 'Private invitation' }).inputValue()
  await button(page, 'Close').click()
  await peer.goto(link).catch(() => {
    throw new Error('Invitation navigation failed')
  })
  await live(peer)
  for (const p of [page, peer]) {
    await p.context().grantPermissions(['camera', 'microphone'])
    await button(p, 'Audio / video call').click()
  }
  await button(page, 'Turn on camera').click()
  await expect(peer.getByLabel('Peer media')).toBeVisible()
  for (const p of [page, peer]) await button(p, 'Turn on microphone').click()
  await button(peer, 'Turn on camera').click()
  for (const p of [page, peer]) {
    await expect(p.getByText('Call connected')).toBeVisible({ timeout: 30000 })
    const media = p.getByLabel('Peer media')
    const play = button(p, 'Play peer media')
    await expect
      .poll(async () => {
        if (await play.isVisible()) await play.click()
        return media.evaluate((element) => element.currentTime)
      })
      .toBeGreaterThan(0)
    await expect.poll(() => media.evaluate((element) => element.videoWidth)).toBeGreaterThan(0)
  }
  if (callSignals) await soakCall([page, peer], callSignals)
  await button(page, 'Turn off camera').click()
  await expect(peer.getByLabel('Peer media')).toHaveCount(0)
  await expect(peer.getByLabel('Your media')).toBeVisible()
  await button(peer, 'Turn off camera').click()
  for (const p of [page, peer]) await button(p, 'Turn off microphone').click()
  for (const p of [page, peer]) await button(p, 'Audio / video call').click()
  assert.ok(peer.url() === room)
  assert.ok(sockets.length >= 4 && sockets.every((url) => url.startsWith('wss://')))
  await insert(
    page,
    'function twoSum(nums: number[], target: number) {\n  const seen = new Map<number, number>()\n\n  for (const [i, value] of nums.entries()) {\n    const match = seen.get(target - value)\n    if (match !== undefined) return [match, i]\n    seen.set(value, i)\n  }\n\n  return []\n}\n',
    true,
  )
  await expect(source(peer)).toContainText('twoSum')
  await insert(peer, '\nconsole.log("Indices:", twoSum([2, 7, 11, 15], 9).join(", "))')
  await expect(source(page)).toContainText('console.log')
  const script = page.waitForResponse((r) => r.url().includes('runner.worker'))
  await button(page, 'Run').click()
  assert.match((await script).headers()['content-security-policy'], /connect-src 'none'/)
  await expect(page.getByLabel('Console output')).toContainText('Indices: 0, 1')
  for (const p of [page, peer]) await button(p, 'Chat').click()
  const message = 'Nice! That handles duplicate values too.'
  for (const [p, text] of [
    [page, 'One pass with a map. O(n) time.'],
    [peer, message],
  ]) {
    await p.getByLabel('Message', { exact: true }).fill(text)
    await button(p, 'Send message').click()
    await expect(
      page.getByRole('complementary', { name: 'Room chat' }).getByRole('log'),
    ).toContainText(text)
  }
  if (process.env.PAIRPAD_SCREENSHOTS === '1') {
    await page.mouse.move(1, 1)
    await page.screenshot({ path: 'docs/screenshots/workspace.png' })
  }
  await button(page, 'Version history').click()
  await page.getByLabel('Version name').fill('Linear time')
  await button(page, 'Save version').click()
  await page.getByText('Linear time').waitFor()
  // Close both clients before restart so Yjs cannot repopulate lost server data.
  await Promise.all([page.goto('about:blank'), peer.goto('about:blank')])
  await stop()
  const stopAgain = await start()
  await page.goto(room)
  await live(page)
  await expect(source(page)).toContainText('console.log')
  await button(page, 'Chat').click()
  await expect(
    page.getByRole('complementary', { name: 'Room chat' }).getByRole('log'),
  ).toContainText(message)
  await button(page, 'Version history').click()
  await page.getByText('Linear time').waitFor()
  await button(page, 'Close').click()
  await peer.goto(room)
  await live(peer)
  await insert(peer, '\n// after restart')
  await expect(source(page)).toContainText('after restart')
  for (const [language, filename] of [
    ['cpp', 'main.cpp'],
    ['python', 'main.py'],
    ['java', 'Main.java'],
  ]) {
    await page.getByLabel('Language', { exact: true }).selectOption(language)
    await expect(page).toHaveTitle(filename + ' · Pairpad')
    await live(page)
    await button(page, 'Run').click()
    await expect(button(page, 'Run')).toBeVisible({ timeout: 120000 })
    await expect(page.getByLabel('Console output')).toContainText('Hello, World!')
  }
  assert.deepEqual(errors, [])
  await stopAgain()
})
