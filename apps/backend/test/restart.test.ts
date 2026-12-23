import { it, expect } from 'vitest'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { WebSocket } from 'ws'
import * as Y from 'yjs'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import * as sync from 'y-protocols/sync'
import { connectDatabase } from '../src/database.js'
import { createApp } from '../src/server.js'

async function start(dir: string) {
  const storage = await connectDatabase(undefined, dir)
  const app = createApp(storage.db)
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const address = app.server.address()
  if (!address || typeof address === 'string') throw new Error('Missing server address')
  const origin = 'http://127.0.0.1:' + address.port
  return {
    async close() {
      await app.close()
      await storage.close()
    },
    async request(path: string, cookie = '', body?: object) {
      const response = await fetch(origin + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { origin, cookie, 'X-Pairpad': '1', 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      })
      expect(response.ok).toBe(true)
      return response
    },
    async file(path: string, cookie: string) {
      const ws = new WebSocket(origin.replace('http', 'ws') + '/sync/' + path, {
        origin,
        headers: { cookie },
      })
      await once(ws, 'message')
      return ws
    },
  }
}
async function read(ws: WebSocket) {
  const doc = new Y.Doc()
  try {
    const hello = encoding.createEncoder()
    encoding.writeVarUint(hello, 0)
    sync.writeSyncStep1(hello, doc)
    ws.send(encoding.toUint8Array(hello))
    const [answer] = await once(ws, 'message')
    const decoder = decoding.createDecoder(answer)
    expect(decoding.readVarUint(decoder)).toBe(0)
    sync.readSyncMessage(decoder, encoding.createEncoder(), doc, null)
    return doc.getText('code').toString()
  } finally {
    doc.destroy()
  }
}
it('flushes pending edits and recovers the session, owner, files and chat after an API restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pairpad-restart-'))
  try {
    const first = await start(dir)
    let cookie = '',
      roomId = '',
      fileId = ''
    try {
      const session = await first.request('auth/guest', '', {})
      cookie = session.headers.get('set-cookie')!.split(';')[0]!
      roomId = (await (await first.request('rooms', cookie, {})).json()).id
      const path = 'rooms/' + roomId
      await first.request(path + '/messages', cookie, { body: 'saved chat' })
      fileId = (
        await (
          await first.request(path + '/files', cookie, { name: 'hello.py', language: 'python' })
        ).json()
      ).id
      const socket = await first.file(roomId + '/' + fileId, cookie)
      const doc = new Y.Doc()
      doc.getText('code').insert(0, 'print("persistent")')
      const frame = encoding.createEncoder()
      encoding.writeVarUint(frame, 0)
      sync.writeUpdate(frame, Y.encodeStateAsUpdate(doc))
      socket.send(encoding.toUint8Array(frame))
      doc.destroy()
      expect(await read(socket)).toContain('persistent')
    } finally {
      await first.close()
    }
    const second = await start(dir)
    try {
      const state = await (await second.request('rooms/' + roomId + '/workspace', cookie)).json()
      expect(state.role).toBe('owner')
      expect(state.files).toHaveLength(2)
      expect(state.messages[0].body).toBe('saved chat')
      const versions = await (await second.request('rooms/' + roomId + '/versions', cookie)).json()
      expect(versions[0].label).toBe('Automatic snapshot')
      const version = await (
        await second.request('rooms/' + roomId + '/versions/' + versions[0].id, cookie)
      ).json()
      expect(version.files).toContainEqual({
        name: 'hello.py',
        language: 'python',
        code: 'print("persistent")',
      })
      const socket = await second.file(roomId + '/' + fileId, cookie)
      expect(await read(socket)).toBe('print("persistent")')
    } finally {
      await second.close()
    }
  } finally {
    if (dirname(dir) === tmpdir() && dir.startsWith(join(tmpdir(), 'pairpad-restart-')))
      await rm(dir, { recursive: true, force: true })
  }
}, 30000)
