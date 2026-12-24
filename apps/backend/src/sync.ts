import type { Server } from 'node:http'
import { WebSocketServer, WebSocket } from 'ws'
import * as Y from 'yjs'
import * as sync from 'y-protocols/sync'
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import {
  roomPattern,
  canEdit,
  callPulseMs,
  callHeartbeatTimeoutMs,
  workspaceAccountProtocol,
} from '@pairpad/shared'
import type { Database } from './database.js'
import { createCalls } from './calls.js'

import { sessionFor, sameOrigin, type Queue } from './security.js'

// y-websocket multiplexes binary Yjs sync and ephemeral awareness messages.
const SYNC = 0
const AWARENESS = 1
function packet(kind: number) {
  const encoder = encoding.createEncoder()
  encoding.writeVarUint(encoder, kind)
  return encoder
}
type Change = { added: number[]; updated: number[]; removed: number[] }

class LiveFile {
  private doc = new Y.Doc()
  private presence = new Awareness(this.doc)
  private clients = new Map<WebSocket, Set<number>>()
  private dirty = false
  private saving?: Promise<void>
  constructor(
    private id: string,
    snapshot: Uint8Array,
    private db: Database,
    private changed: () => void,
  ) {
    Y.applyUpdate(this.doc, snapshot)
    this.presence.setLocalState(null)
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      this.dirty = true
      this.changed()
      const encoder = packet(SYNC)
      sync.writeUpdate(encoder, update)
      this.broadcast(encoding.toUint8Array(encoder), origin)
    })
    this.presence.on('update', ({ added, updated, removed }: Change, origin: WebSocket) => {
      const ids = this.clients.get(origin)
      added.forEach((id) => ids?.add(id))
      removed.forEach((id) => ids?.delete(id))
      // The provider expects its own awareness heartbeat back, even when alone.
      this.broadcast(this.awarenessPacket([...added, ...updated, ...removed]), null)
    })
  }
  private awarenessPacket(ids: number[]) {
    const encoder = packet(AWARENESS)
    encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(this.presence, ids))
    return encoding.toUint8Array(encoder)
  }
  private broadcast(bytes: Uint8Array, origin: unknown) {
    for (const client of this.clients.keys()) {
      if (client === origin || client.readyState !== WebSocket.OPEN) continue
      if (client.bufferedAmount > 4 * 1024 * 1024) client.close(1013)
      else client.send(bytes)
    }
  }
  join(client: WebSocket, writable: boolean, active: () => boolean) {
    const ids = new Set<number>()
    this.clients.set(client, ids)
    client.once('close', () => {
      removeAwarenessStates(this.presence, [...ids], client)
      this.clients.delete(client)
    })
    let windowStart = Date.now()
    let messages = 0,
      bytes = 0
    client.on('message', (data, isBinary) => {
      if (!active() || client.readyState !== WebSocket.OPEN) return
      if (!isBinary || !Buffer.isBuffer(data)) {
        client.close(1003)
        return
      }
      if (Date.now() - windowStart >= 1000) {
        windowStart = Date.now()
        messages = bytes = 0
      }
      bytes += data.length
      if (++messages > 300 || bytes > 4 * 1024 * 1024) {
        client.close(1013)
        return
      }
      try {
        const decoder = decoding.createDecoder(data)
        const kind = decoding.readVarUint(decoder)
        if (kind === SYNC) {
          // A viewer can request missing bytes, never supply a state vector response or update.
          if (!writable && decoding.peekVarUint(decoder) !== sync.messageYjsSyncStep1) {
            client.close(4403)
            return
          }
          const reply = packet(SYNC)
          sync.readSyncMessage(decoder, reply, this.doc, client, () => client.close(1007))
          if (encoding.length(reply) > 1) client.send(encoding.toUint8Array(reply))
        } else if (kind === AWARENESS) {
          if (!writable) {
            client.send(this.awarenessPacket([]))
            return
          }
          applyAwarenessUpdate(this.presence, decoding.readVarUint8Array(decoder), client)
        } else client.close(1003)
      } catch {
        client.close(1007)
      }
    })
    const hello = packet(SYNC)
    sync.writeSyncStep1(hello, this.doc)
    if (writable) client.send(encoding.toUint8Array(hello))
    if (this.presence.getStates().size)
      client.send(this.awarenessPacket([...this.presence.getStates().keys()]))
  }
  // Keep a single write in flight. Edits during a write mark the next snapshot dirty.
  async flush() {
    if (this.saving) await this.saving
    if (!this.dirty || this.saving) return
    this.dirty = false
    const snapshot = Buffer.from(Y.encodeStateAsUpdate(this.doc))
    this.saving = this.db.sourceFile
      .updateMany({ where: { id: this.id }, data: { snapshot } })
      .then(() => {})
      .catch((error) => {
        this.dirty = true
        throw error
      })
      .finally(() => {
        this.saving = undefined
      })
    await this.saving
  }
  get idle() {
    return this.clients.size === 0 && !this.dirty && !this.saving
  }
  text() {
    return this.doc.getText('code').toString()
  }
  destroy() {
    this.doc.destroy()
  }
}

type Peer = {
  roomId: string
  userId: string
  digest: string
  expires: number
  fileId?: string
  call: boolean
  lastPong: number
}

export function attachSync(
  server: Server,
  db: Database,
  run: Queue,
  checkpoint: (roomId: string) => Promise<void>,
) {
  const wss = new WebSocketServer({ server, maxPayload: 1024 * 1024 })
  const calls = createCalls()
  const files = new Map<string, LiveFile>()
  const peers = new Map<WebSocket, Peer>()
  const waiting = new Set<Promise<void>>()
  const pending = new Map<string, NodeJS.Timeout>()
  function cancelCheckpoint(roomId: string) {
    clearTimeout(pending.get(roomId))
    pending.delete(roomId)
  }
  function schedule(roomId: string) {
    if (pending.has(roomId)) return
    const timer = setTimeout(() => {
      void run(async () => {
        if (pending.get(roomId) !== timer) return
        pending.delete(roomId)
        try {
          await checkpoint(roomId)
        } catch {
          console.error('History checkpoint failed. Retrying.')
          schedule(roomId)
        }
      })
    }, 15000)
    pending.set(roomId, timer)
  }

  function notify(roomId: string, refresh = true, pulse = false) {
    const targets = [...peers].filter(
      ([client, p]) =>
        !p.call && !p.fileId && p.roomId === roomId && client.readyState === WebSocket.OPEN,
    )
    const payload = JSON.stringify({ count: targets.length, refresh, pulse })
    for (const [client] of targets) {
      if (client.bufferedAmount > 64 * 1024) client.terminate()
      else client.send(payload)
    }
  }
  function revoke(match: (p: Peer) => boolean, code: number) {
    for (const [client, peer] of peers) {
      if (match(peer)) {
        peers.delete(client)
        if (peer.call) calls.revoke(client)
        client.close(code)
        if (!peer.fileId && !peer.call) notify(peer.roomId, false)
      }
    }
  }
  wss.on('connection', (client, req) => {
    client.on('error', () => client.terminate())
    if (wss.clients.size > 128) {
      client.close(1013)
      return
    }
    if (!sameOrigin(req)) {
      client.close(4403)
      return
    }
    const path = req.url?.match(/^\/sync\/([^/?]+)(?:\/([a-f0-9-]{36}))?$/)
    const callPath = req.url?.match(/^\/call\/([^/?]+)$/)
    const roomId = path?.[1] ?? callPath?.[1],
      fileId = path?.[2]
    if (!roomId || !roomPattern.test(roomId)) {
      client.close(4400)
      return
    }
    client.pause()
    const task = run(async () => {
      const session = await sessionFor(db, req)
      if (!session) {
        client.close(4401)
        return
      }
      const { userId, digest, expiresAt } = session
      const protocols =
        req.headers['sec-websocket-protocol']?.split(',').map((value) => value.trim()) ?? []
      const account = protocols.find((value) => value.startsWith(workspaceAccountProtocol))
      if (account && account !== workspaceAccountProtocol + userId) {
        client.close(4401)
        return
      }
      const member = await db.membership.findUnique({
        where: { roomId_userId: { roomId, userId } },
      })
      if (!member) {
        client.close(4403)
        return
      }
      let file: LiveFile | undefined
      if (fileId) {
        // Always check the room-to-file relation, including cache hits.
        const row = await db.sourceFile.findUnique({
          where: { id: fileId, roomId },
          select: { snapshot: true },
        })
        if (!row) {
          client.close(4404)
          return
        }
        file = files.get(fileId) ?? new LiveFile(fileId, row.snapshot, db, () => schedule(roomId))
        files.set(fileId, file)
      }
      if (client.readyState !== WebSocket.OPEN) return
      const peer = {
        roomId,
        fileId,
        call: !!callPath,
        userId,
        digest,
        expires: expiresAt.getTime(),
        lastPong: Date.now(),
      }
      peers.set(client, peer)
      client.on('pong', () => {
        peer.lastPong = Date.now()
      })
      client.once('close', () => {
        if (peers.delete(client) && !fileId && !callPath) notify(roomId, false)
      })
      if (file) {
        file.join(
          client,
          canEdit(member.role),
          () => peers.has(client) && peer.expires > Date.now(),
        )
      } else if (callPath) {
        const instance = protocols.find((value) => /^call-instance\.[a-f0-9-]{36}$/.test(value))
        calls.join(
          client,
          roomId,
          userId,
          () => peers.has(client) && peer.expires > Date.now(),
          instance,
        )
      } else {
        client.on('message', () => client.close(1003))
        notify(roomId, false)
      }
    })
      .catch((error) => {
        console.error('Room load failed', error.name)
        client.close(1011)
      })
      .finally(() => {
        waiting.delete(task)
        client.resume()
      })
    waiting.add(task)
  })
  const ping = setInterval(() => {
    calls.pulse()
    const rooms = new Set<string>()
    for (const [client, p] of peers) {
      if (p.call || client.readyState !== WebSocket.OPEN) continue
      if (Date.now() - p.lastPong > callHeartbeatTimeoutMs) client.terminate()
      else {
        client.ping()
        if (!p.fileId) rooms.add(p.roomId)
      }
    }
    for (const room of rooms) notify(room, false, true)
  }, callPulseMs)
  const tick = setInterval(() => {
    revoke((p) => p.expires <= Date.now(), 4401)
    for (const [id, file] of files) {
      if (file.idle) {
        files.delete(id)
        file.destroy()
      } else void file.flush().catch(() => console.error('Snapshot failed, will retry'))
    }
  }, 500)
  return {
    notify,
    schedule,
    cancelCheckpoint,
    text: (id: string) => files.get(id)?.text(),
    pauseFiles: (roomId: string) => revoke((p) => p.roomId === roomId && !!p.fileId, 1012),
    removeMember: (roomId: string, userId: string) =>
      revoke((p) => p.roomId === roomId && p.userId === userId, 4403),
    disconnect: (digest: string) => revoke((p) => p.digest === digest, 4401),
    changeRole: (roomId: string, userId: string) =>
      revoke((p) => p.roomId === roomId && p.userId === userId && !!p.fileId, 4410),
    removeFile(id: string) {
      revoke((p) => p.fileId === id, 4404)
      files.get(id)?.destroy()
      files.delete(id)
    },
    async close() {
      clearInterval(tick)
      clearInterval(ping)
      for (const client of wss.clients) client.terminate()
      await Promise.all(waiting)
      await new Promise<void>((resolve) => wss.close(() => resolve()))
      await run(async () => {
        for (const id of pending.keys()) {
          cancelCheckpoint(id)
          await checkpoint(id).catch(() => console.error('History checkpoint failed at shutdown.'))
        }
      })
      await Promise.all(
        [...files.values()].map(async (file) => {
          await file.flush()
          file.destroy()
        }),
      )
    },
  }
}
