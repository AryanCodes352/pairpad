import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, it, expect } from 'vitest'
import { WebSocket } from 'ws'
import * as Y from 'yjs'
import * as encoding from 'lib0/encoding'
import * as sync from 'y-protocols/sync'
import { workspaceAccountProtocol } from '@pairpad/shared'
import { connectDatabase } from '../src/database.js'
import { createApp } from '../src/server.js'

let database: Awaited<ReturnType<typeof connectDatabase>>
let app: ReturnType<typeof createApp>
let origin: string
beforeAll(async () => {
  database = await connectDatabase()
  app = createApp(database.db)
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const address = app.server.address()
  if (!address || typeof address === 'string') throw new Error('Missing address')
  origin = 'http://127.0.0.1:' + address.port
})
afterAll(async () => {
  await app?.close()
  await database?.close()
})

function request(path: string, cookie = '', method = 'GET', body?: unknown, source = origin) {
  return fetch(origin + '/api/' + path, {
    method,
    headers: { origin: source, cookie, 'X-Pairpad': '1', 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
}
function socket(path: string, cookie: string, source = origin) {
  return new WebSocket(origin.replace('http', 'ws') + '/sync/' + path, {
    origin: source,
    headers: { cookie },
  })
}
const cookie = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!
const guest = async () => cookie(await request('auth/guest', '', 'POST'))
const create = async (key: string) =>
  (await (await request('rooms', key, 'POST')).json()).id as string
async function fixture() {
  const owner = await guest(),
    viewer = await guest()
  const room = await create(owner)
  const base = 'rooms/' + room
  const { token } = await (await request(base + '/invites', owner, 'POST', {})).json()
  await request(base + '/join', viewer, 'POST', { role: 'owner', token })
  const state = await (await request(base + '/workspace', viewer)).json()
  const file = state.files[0].id
  const role = (role: string, actor = owner) =>
    request(base + '/members/' + state.userId, actor, 'PATCH', { role })
  return { room, owner, viewer, base, file, role, userId: state.userId }
}

it('rejects missing sessions, cross-origin writes, weak passwords and forged cookies', async () => {
  expect((await request('rooms', '', 'POST')).status).toBe(401)
  expect((await request('rooms', await guest(), 'POST', {}, 'https://example.org')).status).toBe(
    403,
  )
  expect(
    (await request('auth/register', '', 'POST', { name: 'test', password: 'short' })).status,
  ).toBe(400)
  expect((await request('rooms', 'pairpad_session=' + 'a'.repeat(64), 'POST')).status).toBe(401)
})
it('upgrades guest ownership, rotates cookies, hashes credentials and invalidates live sockets at logout', async () => {
  const old = await guest()
  const room = await create(old)
  const credentials = { name: 'CaseUser', password: randomBytes(20).toString('hex') }
  const res = await request('auth/register', old, 'POST', credentials)
  expect(res.status).toBe(201)
  const key = cookie(res)
  expect(key).not.toEqual(old)
  expect(res.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Strict/)
  expect(await (await request('auth/me', old)).json()).toBeNull()
  const user = await database.db.user.findUniqueOrThrow({ where: { name: 'caseuser' } })
  expect(user.passwordHash).not.toContain(credentials.password)
  expect(await database.db.session.findUnique({ where: { digest: key.split('=')[1]! } })).toBeNull()
  expect((await request('auth/register', '', 'POST', credentials)).status).toBe(409)
  expect(
    (
      await request('auth/login', '', 'POST', {
        ...credentials,
        password: credentials.password + 'x',
      })
    ).status,
  ).toBe(401)
  const ws = socket(room, key)
  await once(ws, 'message')
  const close = once(ws, 'close')
  await request('auth/logout', key, 'POST')
  expect((await close)[0]).toBe(4401)
  expect((await request('rooms/' + room + '/workspace', key)).status).toBe(401)
  const login = await request('auth/login', '', 'POST', credentials)
  expect(login.status).toBe(204)
  const me = await (await request('auth/me', cookie(login))).json()
  expect(me.rooms).toEqual([{ id: room, role: 'owner' }])
  expect(me).not.toHaveProperty('passwordHash')
})
it('enforces membership, origin, immutable owner and viewer read-only access', async () => {
  const { owner, viewer, room, base, role, file } = await fixture()
  const other = await guest()
  expect((await request(base + '/workspace', other)).status).toBe(403)
  expect((await once(socket(room + '/' + file, other), 'close'))[0]).toBe(4403)
  expect((await once(socket(room, owner, 'https://example.org'), 'close'))[0]).toBe(4403)
  expect((await role('editor', viewer)).status).toBe(403)
  expect((await role('owner')).status).toBe(400)
  const ownerId = (await (await request('auth/me', owner)).json()).id
  expect(
    (await request(base + '/members/' + ownerId, owner, 'PATCH', { role: 'editor' })).status,
  ).toBe(403)
  for (const [path, method] of [
    ['files', 'POST'],
    ['files/' + file, 'PATCH'],
    ['files/' + file, 'DELETE'],
    ['messages', 'POST'],
  ]) {
    expect(
      (
        await request(base + '/' + path, viewer, method, {
          body: 'read only',
          name: 'test.py',
          language: 'python',
        })
      ).status,
    ).toBe(403)
  }
})
it('keeps an open editor and call from reconnecting under a different room member', async () => {
  const { owner, room, file, userId } = await fixture()
  for (const path of ['/sync/' + room + '/' + file, '/call/' + room]) {
    const ws = new WebSocket(
      origin.replace('http', 'ws') + path,
      ['pairpad-test', workspaceAccountProtocol + userId],
      { origin, headers: { cookie: owner } },
    )
    const messages: unknown[] = []
    ws.on('message', (message) => messages.push(message))
    expect((await once(ws, 'close'))[0]).toBe(4401)
    expect(messages).toEqual([])
  }
})
it.each([sync.messageYjsSyncStep2, sync.messageYjsUpdate])(
  'rejects viewer document write frame %s',
  async (kind) => {
    const { viewer, room, file } = await fixture()
    const ws = socket(room + '/' + file, viewer)
    const close = once(ws, 'close')
    await once(ws, 'open')
    const doc = new Y.Doc()
    doc.getText('code').insert(0, 'blocked')
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, 0)
    encoding.writeVarUint(encoder, kind)
    encoding.writeVarUint8Array(encoder, Y.encodeStateAsUpdate(doc))
    ws.send(encoding.toUint8Array(encoder))
    expect((await close)[0]).toBe(4403)
    doc.destroy()
  },
)
it('checks editor access on every action and disconnects the open file on demotion', async () => {
  const { viewer, owner, role, base, file, room, userId } = await fixture()
  expect((await role('editor')).status).toBe(204)
  expect((await role('viewer', viewer)).status).toBe(403)
  const ws = socket(room + '/' + file, viewer)
  await once(ws, 'message')
  const close = once(ws, 'close')
  const text = 'message from editor'
  expect(
    (
      await request(base + '/messages', viewer, 'POST', {
        body: text,
        userId: 'fake',
        name: 'owner',
      })
    ).status,
  ).toBe(201)
  const state = await (await request(base + '/workspace', owner)).json()
  expect(state.messages[0]).toMatchObject({ body: text, userId })
  await role('viewer')
  expect((await close)[0]).toBe(4410)
  expect((await request(base + '/messages', viewer, 'POST', { body: 'blocked' })).status).toBe(403)
})
it('validates filenames, file isolation, language and last-file invariants', async () => {
  const { owner, base, file } = await fixture()
  const add = (name: string, language = 'python') =>
    request(base + '/files', owner, 'POST', { name, language })
  expect((await add('../unsafe.py')).status).toBe(400)
  expect((await add('ok.py', 'unsupported')).status).toBe(400)
  expect((await add('INDEX.TS')).status).toBe(409)
  expect((await request(base + '/files/' + file, owner, 'DELETE')).status).toBe(409)
  const second = await create(owner)
  expect((await once(socket(second + '/' + file, owner), 'close'))[0]).toBe(4404)
  expect(
    (
      await request('rooms/' + second + '/files/' + file, owner, 'PATCH', {
        name: 'ok.py',
        language: 'python',
      })
    ).status,
  ).toBe(404)
  const extra = await (await add('sample.py')).json()
  const results = await Promise.all(
    [file, extra.id].map((id) => request(base + '/files/' + id, owner, 'DELETE')),
  )
  expect(results.map((r) => r.status).sort()).toEqual([204, 409])
})
it('blocks expired sessions and throttles repeated authentication attempts', async () => {
  const key = await guest()
  const { id } = await (await request('auth/me', key)).json()
  await database.db.session.updateMany({ where: { userId: id }, data: { expiresAt: new Date(0) } })
  expect((await request('rooms', key, 'POST')).status).toBe(401)
  const attempts = await Promise.all(
    Array.from({ length: 17 }, () => request('auth/login', '', 'POST', {})),
  )
  expect(attempts.at(-1)?.status).toBe(429)
})
it('keeps rooms private and consumes a scoped invitation only once, even during concurrent redemption', async () => {
  const owner = await guest(),
    a = await guest(),
    b = await guest()
  const base = 'rooms/' + (await create(owner))
  const other = 'rooms/' + (await create(owner))
  expect((await request(base, a)).status).toBe(404)
  expect((await request(base + '/join', a, 'POST', { role: 'owner' })).status).toBe(404)
  const result = await request(base + '/invites', owner, 'POST', { role: 'editor', hours: 1 })
  expect(result.status).toBe(201)
  const { token, id } = await result.json()
  expect(token).toMatch(/^[a-zA-Z0-9_-]{43}$/)
  const stored = await database.db.invitation.findUniqueOrThrow({ where: { id } })
  expect(JSON.stringify(stored)).not.toContain(token)
  expect(await (await request(base + '/invites', owner)).text()).not.toContain(stored.digest)
  expect((await request(other + '/join', a, 'POST', { token })).status).toBe(404)
  const responses = await Promise.all(
    [a, b].map((key) => request(base + '/join', key, 'POST', { token, role: 'owner' })),
  )
  expect(responses.map((r) => r.status).sort()).toEqual([200, 404])
  const winner = responses[0]!.ok ? a : b
  const state = await (await request(base + '/workspace', winner)).json()
  expect(state.role).toBe('editor')
  expect((await request(base + '/invites', winner, 'POST', {})).status).toBe(403)
  expect((await request(base + '/members/' + state.userId, owner, 'DELETE')).status).toBe(204)
  expect((await request(base + '/join', winner, 'POST', { token })).status).toBe(404)
})

it('enforces expiration, revocation, account restriction and permitted invite roles', async () => {
  const owner = await guest(),
    recipient = await guest(),
    someone = await guest()
  const base = 'rooms/' + (await create(owner))
  const make = async (body: object) =>
    (await request(base + '/invites', owner, 'POST', body)).json()
  const join = (token: string, key = someone) => request(base + '/join', key, 'POST', { token })
  expect((await request(base + '/invites', owner, 'POST', { role: 'owner' })).status).toBe(400)
  expect((await request(base + '/invites', owner, 'POST', { hours: 0 })).status).toBe(400)
  const expired = await make({})
  await database.db.invitation.update({
    where: { id: expired.id },
    data: { expiresAt: new Date(0) },
  })
  expect((await join(expired.token)).status).toBe(404)
  const revoked = await make({})
  expect((await request(base + '/invites/' + revoked.id, owner, 'DELETE')).status).toBe(204)
  expect((await join(revoked.token)).status).toBe(404)
  const user = await (await request('auth/me', recipient)).json()
  await database.db.user.update({
    where: { id: user.id },
    data: {
      name: 'target',
      passwordHash: await (
        await import('../src/security.js')
      ).hashPassword(randomBytes(24).toString('hex')),
    },
  })
  const targeted = await make({ recipient: 'target' })
  expect((await join(targeted.token)).status).toBe(404)
  expect((await join(targeted.token, recipient)).status).toBe(200)
  expect((await request(base + '/invites', recipient)).status).toBe(403)
})

it('limits history to members, protects restore, and restores deleted files with fresh identities', async () => {
  const { base, room, owner, viewer, role, file } = await fixture()
  const outsider = await guest()
  const versions = base + '/versions'
  expect((await request(versions, outsider)).status).toBe(403)
  expect((await request(versions, viewer, 'POST', { label: 'blocked' })).status).toBe(403)
  await role('editor')
  const extra = await (
    await request(base + '/files', viewer, 'POST', { name: 'test.java', language: 'java' })
  ).json()
  const checkpoint = await (await request(versions, viewer, 'POST', { label: 'two files' })).json()
  expect(checkpoint.id).toBeTruthy()
  const restore = versions + '/' + checkpoint.id + '/restore'
  expect((await request(restore, viewer, 'POST')).status).toBe(403)
  const another = 'rooms/' + (await create(owner)) + '/versions/' + checkpoint.id
  expect((await request(another, owner)).status).toBe(404)
  expect((await request(another + '/restore', owner, 'POST')).status).toBe(404)
  await request(base + '/files/' + extra.id, owner, 'DELETE')
  await request(base + '/messages', owner, 'POST', { body: 'keep me' })
  expect((await request(restore, owner, 'POST')).status).toBe(204)
  const state = await (await request(base + '/workspace', viewer)).json()
  expect(state.files).toHaveLength(2)
  expect(state.files).toContainEqual(
    expect.objectContaining({ name: 'test.java', language: 'java' }),
  )
  expect(state.role).toBe('editor')
  expect(state.messages[0].body).toBe('keep me')
  expect((await once(socket(room + '/' + file, owner), 'close'))[0]).toBe(4404)
  const list = await (await request(versions, owner)).json()
  expect(list[1].label).toMatch(/Before restoring/)
  const backup = await (await request(versions + '/' + list[1].id, owner)).json()
  expect(backup.files).toHaveLength(1)
})
