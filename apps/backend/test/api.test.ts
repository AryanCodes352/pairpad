import { afterAll, beforeAll, describe, it, expect } from 'vitest'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import * as Y from 'yjs'
import { initialCode, roomPattern } from '@pairpad/shared'
import { connectDatabase } from '../src/database.js'
import { createApp } from '../src/server.js'

describe('Pairpad API with embedded PostgreSQL', () => {
  let database: Awaited<ReturnType<typeof connectDatabase>>
  let app: ReturnType<typeof createApp>
  let url: string
  beforeAll(async () => {
    database = await connectDatabase()
    app = createApp(database.db)
    app.server.listen(0, '127.0.0.1')
    await once(app.server, 'listening')
    const address = app.server.address()
    if (!address || typeof address === 'string') throw new Error('Missing server port')
    url = 'http://127.0.0.1:' + address.port
  })
  afterAll(async () => {
    await app?.close()
    await database?.close()
  })
  it('checks database health', async () => {
    const res = await fetch(url + '/api/health')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })
  })
  it('reuses a guest session across room visits without consuming new guest slots', async () => {
    const endpoint = url + '/api/auth/guest'
    const headers = { Origin: url, 'X-Pairpad': '1' }
    const session = await fetch(endpoint, { method: 'POST', headers })
    const cookie = session.headers.get('set-cookie')!.split(';')[0]!
    for (let i = 0; i < 36; i++) {
      const response = await fetch(endpoint, { method: 'POST', headers: { ...headers, cookie } })
      expect(response.status).toBe(204)
      expect(response.headers.has('set-cookie')).toBe(false)
    }
    expect((await fetch(endpoint, { method: 'POST', headers })).status).toBe(204)
  })
  it('creates distinct rooms and stores a single seeded Yjs document', async () => {
    const headers = { Origin: url, 'X-Pairpad': '1' }
    const session = await fetch(url + '/api/auth/guest', { method: 'POST', headers })
    const cookie = session.headers.get('set-cookie')!.split(';')[0]!
    const create = async () => {
      const res = await fetch(url + '/api/rooms', {
        method: 'POST',
        headers: { ...headers, cookie },
      })
      expect(res.status).toBe(201)
      return (await res.json()).id as string
    }
    const [id, other] = await Promise.all([create(), create()])
    expect(id).toMatch(roomPattern)
    expect(other).not.toBe(id)
    const room = await fetch(url + '/api/rooms/' + id, { headers: { cookie } })
    expect(await room.json()).toEqual({ id })
    const saved = await database.db.sourceFile.findFirstOrThrow({ where: { roomId: id } })
    const doc = new Y.Doc()
    Y.applyUpdate(doc, saved.snapshot)
    expect(doc.getText('code').toString()).toBe(initialCode)
    doc.destroy()
  })
  it('distinguishes malformed and unknown room codes', async () => {
    expect((await fetch(url + '/api/rooms/invalid')).status).toBe(400)
    expect((await fetch(url + '/api/rooms/0000-0000-0000')).status).toBe(401)
  })
  it('rejects signaling from unauthenticated and cross-origin sockets', async () => {
    for (const [origin, code] of [
      [url, 4401],
      ['https://other.invalid', 4403],
    ] as const) {
      const socket = new WebSocket(url.replace('http', 'ws') + '/call/0000-0000-0000', { origin })
      expect((await once(socket, 'close'))[0]).toBe(code)
    }
  })
  it('creates one shared language starter and leaves existing documents intact', async () => {
    const headers = { Origin: url, 'X-Pairpad': '1' }
    const session = await fetch(url + '/api/auth/guest', { method: 'POST', headers })
    const cookie = session.headers.get('set-cookie')!.split(';')[0]!
    const response = await fetch(url + '/api/rooms', {
      method: 'POST',
      headers: { ...headers, cookie },
    })
    const { id } = await response.json()
    const starter = url + '/api/rooms/' + id + '/files/starter/java'
    expect((await fetch(starter, { method: 'PUT', headers })).status).toBe(401)
    const request = () => fetch(starter, { method: 'PUT', headers: { ...headers, cookie } })
    const results = await Promise.all([request(), request()])
    expect(results.map((res) => res.status).sort()).toEqual([200, 201])
    const [first, second] = await Promise.all(results.map((res) => res.json()))
    expect(first).toEqual(second)
    expect(first).toMatchObject({ name: 'Main.java', language: 'java' })
    const files = await database.db.sourceFile.findMany({
      where: { roomId: id },
      orderBy: { name: 'asc' },
    })
    expect(files).toHaveLength(2)
    for (const file of files) {
      const document = new Y.Doc()
      try {
        Y.applyUpdate(document, file.snapshot)
        const code = document.getText('code').toString()
        if (file.name === 'index.ts') expect(code).toBe(initialCode)
        else expect(code).toContain('System.out.println("Hello, World!")')
      } finally {
        document.destroy()
      }
    }
  })
  it.each([
    ['bad', 4400],
    ['0000-0000-0000', 4401],
  ] as const)('rejects websocket for %s', async (id, code) => {
    const socket = new WebSocket(url.replace('http', 'ws') + '/sync/' + id, { origin: url })
    expect((await once(socket, 'close'))[0]).toBe(code)
  })
})
