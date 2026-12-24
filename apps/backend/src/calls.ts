import { WebSocket } from 'ws'
import { callHeartbeatTimeoutMs, callSignal, type CallEvent } from '@pairpad/shared'

type Participant = {
  socket: WebSocket
  userId: string
  instance?: string
  authorized: () => boolean
  lastHeartbeat: number
  publishing: boolean
  pairs: Set<Pair>
}
type Pair = {
  id: number
  publisher: Participant
  viewer: Participant
  revision: number
  answered: boolean
}
type Room = { participants: Set<Participant>; pairs: Map<number, Pair> }

export function createCalls() {
  const rooms = new Map<string, Room>()
  const endings = new Map<WebSocket, () => void>()
  let nextPair = 0
  const log = (event: string, pair: number, revision?: number) => {
    if (process.env.PAIRPAD_DIAGNOSTICS === '1')
      console.info('[pairpad:call]', { event, pair, revision })
  }
  const send = (socket: WebSocket, message: CallEvent) => {
    if (socket.readyState !== WebSocket.OPEN) return
    if (socket.bufferedAmount <= 64 * 1024) socket.send(JSON.stringify(message))
    else socket.terminate()
  }

  function pairWith(state: Room, publisher: Participant, viewer: Participant) {
    if (publisher.userId === viewer.userId || !publisher.authorized() || !viewer.authorized())
      return
    const pair = { id: ++nextPair, publisher, viewer, revision: 0, answered: true }
    state.pairs.set(pair.id, pair)
    publisher.pairs.add(pair)
    viewer.pairs.add(pair)
    log('paired', pair.id)
    send(viewer.socket, {
      type: 'paired',
      pair: pair.id,
      outgoing: false,
      userId: publisher.userId,
    })
    send(publisher.socket, { type: 'paired', pair: pair.id, outgoing: true, userId: viewer.userId })
  }

  function endPair(state: Room, pair: Pair, departed?: Participant) {
    if (!state.pairs.delete(pair.id)) return
    for (const participant of [pair.publisher, pair.viewer]) {
      participant.pairs.delete(pair)
      if (participant !== departed) send(participant.socket, { type: 'ended', pair: pair.id })
    }
    log('pair-ended', pair.id)
  }

  function join(
    socket: WebSocket,
    room: string,
    userId: string,
    authorized: () => boolean,
    instance?: string,
  ) {
    const previous = [...(rooms.get(room)?.participants ?? [])].find(
      (peer) => instance && peer.userId === userId && peer.instance === instance,
    )
    if (previous) {
      endings.get(previous.socket)?.()
      previous.socket.close(4002)
    }
    const state = rooms.get(room) ?? {
      participants: new Set<Participant>(),
      pairs: new Map<number, Pair>(),
    }
    rooms.set(room, state)
    const participant: Participant = {
      socket,
      userId,
      instance,
      authorized,
      lastHeartbeat: Date.now(),
      publishing: false,
      pairs: new Set(),
    }
    state.participants.add(participant)
    function leave() {
      if (!state.participants.delete(participant)) return
      endings.delete(socket)
      for (const pair of participant.pairs) endPair(state, pair, participant)
      if (!state.participants.size) rooms.delete(room)
    }
    endings.set(socket, leave)
    socket.once('close', leave)
    let windowStart = Date.now()
    let messages = 0
    socket.on('message', (data, binary) => {
      if (Date.now() - windowStart >= 60000) {
        windowStart = Date.now()
        messages = 0
      }
      if (!authorized() || !state.participants.has(participant)) {
        socket.close(4403)
        return
      }
      if (
        binary ||
        !Buffer.isBuffer(data) ||
        data.length > 32 * 1024 ||
        ++messages > 200 + participant.pairs.size * 120
      ) {
        socket.close(1008)
        return
      }
      try {
        const signal = callSignal(JSON.parse(data.toString()))
        if (!signal) throw new Error()
        if (signal.type === 'heartbeat') {
          participant.lastHeartbeat = Date.now()
          return
        }
        if (signal.type === 'leave') {
          leave()
          socket.close(4000)
          return
        }
        if (signal.type === 'publish') {
          if (participant.publishing === signal.enabled) return
          participant.publishing = signal.enabled
          if (signal.enabled) {
            for (const viewer of state.participants) pairWith(state, participant, viewer)
          } else {
            for (const pair of participant.pairs)
              if (pair.publisher === participant) endPair(state, pair)
          }
          return
        }
        const pair = state.pairs.get(signal.pair)
        if (!pair) return // A departed viewer can leave ICE frames in flight.
        const outgoing = participant === pair.publisher
        if (!outgoing && participant !== pair.viewer) throw new Error()
        if (signal.type === 'drop') {
          endPair(state, pair)
          return
        }
        const peer = outgoing ? pair.viewer : pair.publisher
        if (!peer.authorized()) return
        if (signal.type === 'media') {
          if (!outgoing) throw new Error()
          send(peer.socket, signal)
          return
        }
        if (signal.type === 'offer') {
          if (!outgoing || !pair.answered || signal.revision !== pair.revision + 1)
            throw new Error()
          pair.revision = signal.revision
          pair.answered = false
          log('offer', pair.id, pair.revision)
        } else {
          if (signal.revision < pair.revision) return
          if (signal.revision !== pair.revision) throw new Error()
          if (signal.type === 'answer') {
            if (outgoing || pair.answered) throw new Error()
            pair.answered = true
            log('answer', pair.id, pair.revision)
          } else if (signal.type === 'restart' && outgoing) throw new Error()
        }
        send(peer.socket, signal)
      } catch {
        socket.close(1008)
      }
    })

    send(socket, { type: 'waiting' })
    for (const publisher of state.participants)
      if (publisher.publishing) pairWith(state, publisher, participant)
  }

  function pulse() {
    const now = Date.now()
    for (const state of rooms.values()) {
      for (const participant of state.participants) {
        if (now - participant.lastHeartbeat > callHeartbeatTimeoutMs) {
          endings.get(participant.socket)?.()
          participant.socket.close(4010)
        } else send(participant.socket, { type: 'pulse' })
      }
    }
  }
  return { join, pulse, revoke: (socket: WebSocket) => endings.get(socket)?.() }
}
