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

it('relays just the current ICE revision and lets the initiator restart after an answer', () => {
  const calls = createCalls()
  const first = new SignalingSocket()
  const second = new SignalingSocket()
  calls.join(first.asSocket(), 'room', 'first', () => true)
  calls.join(second.asSocket(), 'room', 'second', () => true)

  first.receive({ type: 'offer', revision: 1, sdp: 'v=0' })
  const ice = {
    type: 'ice',
    revision: 1,
    candidate: '',
    sdpMid: 'video',
    sdpMLineIndex: 1,
    usernameFragment: null,
  }
  second.receive(ice)
  expect(first.events).toContainEqual(ice)
  second.receive({ type: 'answer', revision: 1, sdp: 'v=0' })
  second.receive({ type: 'restart', revision: 1 })
  expect(first.events.at(-1)).toEqual({ type: 'restart', revision: 1 })
  first.receive({ type: 'offer', revision: 2, sdp: 'v=0' })
  const relayed = first.events.length
  second.receive(ice)
  expect(first.events).toHaveLength(relayed)
  second.receive({ type: 'answer', revision: 2, sdp: 'v=0' })
  expect(first.events.at(-1)).toEqual({ type: 'answer', revision: 2, sdp: 'v=0' })
})

it('keeps a healthy waiting user beyond two minutes and closes a missing heartbeat', () => {
  vi.useFakeTimers()
  const calls = createCalls()
  const first = new SignalingSocket()
  const second = new SignalingSocket()
  calls.join(first.asSocket(), 'room', 'first', () => true)
  for (let i = 0; i < 10; i++) {
    vi.advanceTimersByTime(15000)
    calls.pulse()
    expect(first.events.at(-1)).toEqual({ type: 'pulse' })
    first.receive({ type: 'heartbeat' })
  }
  expect(first.closeCode).toBeUndefined()
  calls.join(second.asSocket(), 'room', 'second', () => true)
  expect(first.events.at(-1)).toEqual({ type: 'paired', initiator: true })
  for (let i = 0; i < 6; i++) {
    vi.advanceTimersByTime(15000)
    first.receive({ type: 'heartbeat' })
    calls.pulse()
  }
  expect(second.closeCode).toBe(4010)
  expect(first.events.at(-1)).toEqual({ type: 'ended' })
  expect(first.closeCode).toBe(4000)
})
