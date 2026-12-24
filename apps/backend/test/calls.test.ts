import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { createCalls } from '../src/calls.js'

class SignalingSocket extends EventEmitter {
  readyState: number = WebSocket.OPEN
  bufferedAmount = 0
  events: unknown[] = []
  closeCode?: number
  send(text: string) {
    this.events.push(JSON.parse(text))
  }
  close(code: number) {
    this.closeCode = code
    this.readyState = WebSocket.CLOSED
    this.emit('close')
  }
  terminate() {
    this.close(1006)
  }
  receive(event: object) {
    this.emit('message', Buffer.from(JSON.stringify(event)), false)
  }
  asSocket() {
    return this as unknown as WebSocket
  }
}

afterEach(() => vi.useRealTimers())

const join = (
  calls: ReturnType<typeof createCalls>,
  user: string,
  room = 'room',
  instance?: string,
) => {
  const client = new SignalingSocket()
  calls.join(client.asSocket(), room, user, () => true, instance)
  return client
}

it('pairs a publisher with all room viewers and never pairs two passive viewers', () => {
  const calls = createCalls()
  const first = join(calls, 'first')
  const second = join(calls, 'second')
  const otherRoom = join(calls, 'x', 'another')
  expect(first.events).toEqual([{ type: 'waiting' }])
  first.receive({ type: 'publish', enabled: true })
  const third = join(calls, 'third')
  expect(first.events.slice(1)).toEqual([
    { type: 'paired', pair: 1, outgoing: true, userId: 'second' },
    { type: 'paired', pair: 2, outgoing: true, userId: 'third' },
  ])
  expect(second.events.at(-1)).toEqual({
    type: 'paired',
    pair: 1,
    outgoing: false,
    userId: 'first',
  })
  expect(third.events.at(-1)).toEqual({ type: 'paired', pair: 2, outgoing: false, userId: 'first' })
  expect(otherRoom.events).toEqual([{ type: 'waiting' }])
  second.receive({ type: 'publish', enabled: true })
  expect(first.events.at(-1)).toEqual({
    type: 'paired',
    pair: 3,
    outgoing: false,
    userId: 'second',
  })
  first.receive({ type: 'publish', enabled: false })
  expect(second.events.at(-1)).toEqual({ type: 'ended', pair: 1 })
  expect(first.events).not.toContainEqual({ type: 'ended', pair: 3 })
})

it('relays only the current ICE revision to the authorized peer in that pair', () => {
  const calls = createCalls()
  const first = join(calls, 'first')
  const second = join(calls, 'second')
  const third = join(calls, 'third')
  first.receive({ type: 'publish', enabled: true })
  first.receive({ type: 'media', pair: 1, camera: true, audio: false })
  expect(second.events.at(-1)).toEqual({ type: 'media', pair: 1, camera: true, audio: false })
  first.receive({ type: 'offer', pair: 1, revision: 1, sdp: 'v=0' })
  const ice = {
    type: 'ice',
    pair: 1,
    revision: 1,
    candidate: '',
    sdpMid: 'video',
    sdpMLineIndex: 1,
    usernameFragment: null,
  }
  second.receive(ice)
  expect(first.events).toContainEqual(ice)
  expect(third.events).not.toContainEqual(ice)
  second.receive({ type: 'answer', pair: 1, revision: 1, sdp: 'v=0' })
  second.receive({ type: 'restart', pair: 1, revision: 1 })
  expect(first.events.at(-1)).toEqual({ type: 'restart', pair: 1, revision: 1 })
  first.receive({ type: 'offer', pair: 1, revision: 2, sdp: 'v=0' })
  second.receive(ice)
  expect(first.events.at(-1)).toEqual({ type: 'restart', pair: 1, revision: 1 })
  third.receive(ice)
  expect(third.closeCode).toBe(1008)
})

it('keeps a healthy waiting user alive and closes a missing heartbeat', () => {
  vi.useFakeTimers()
  const calls = createCalls()
  const first = join(calls, 'first')
  for (let i = 0; i < 10; i++) {
    vi.advanceTimersByTime(15000)
    calls.pulse()
    expect(first.events.at(-1)).toEqual({ type: 'pulse' })
    first.receive({ type: 'heartbeat' })
  }
  first.receive({ type: 'publish', enabled: true })
  const second = join(calls, 'second')
  for (let i = 0; i < 6; i++) {
    vi.advanceTimersByTime(15000)
    first.receive({ type: 'heartbeat' })
    calls.pulse()
  }
  expect(second.closeCode).toBe(4010)
  expect(first.events).toContainEqual({ type: 'ended', pair: 1 })
  expect(first.closeCode).toBeUndefined()
})

it('replaces a half-open watcher and rejects stale signals without interrupting other viewers', () => {
  const calls = createCalls()
  const first = join(calls, 'first')
  const second = join(calls, 'second', 'room', 'same-tab')
  const third = join(calls, 'third')
  first.receive({ type: 'publish', enabled: true })
  const reconnect = join(calls, 'second', 'room', 'same-tab')
  expect(second.closeCode).toBe(4002)
  expect(first.events).toContainEqual({ type: 'ended', pair: 1 })
  expect(third.events).not.toContainEqual({ type: 'ended', pair: 2 })
  expect(reconnect.events.at(-1)).toEqual({
    type: 'paired',
    pair: 3,
    outgoing: false,
    userId: 'first',
  })
  first.receive({ type: 'media', pair: 1, camera: false, audio: false })
  expect(reconnect.events.at(-1)).toEqual({
    type: 'paired',
    pair: 3,
    outgoing: false,
    userId: 'first',
  })
  calls.revoke(first.asSocket())
  expect(reconnect.events.at(-1)).toEqual({ type: 'ended', pair: 3 })
  expect(third.events.at(-1)).toEqual({ type: 'ended', pair: 2 })
})
