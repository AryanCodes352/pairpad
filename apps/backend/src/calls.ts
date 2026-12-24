import { WebSocket } from 'ws'
import { callHeartbeatTimeoutMs, callSignal, type CallEvent } from '@pairpad/shared'

type Participant = { socket: WebSocket; userId: string; lastHeartbeat: number }
type State = { participants: Participant[]; answered: boolean; revision: number }

export function createCalls() {
  const rooms = new Map<string, State>()
  const endings = new Map<WebSocket, () => void>()
  const send = (socket: WebSocket, message: CallEvent) => {
    if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount <= 64 * 1024)
      socket.send(JSON.stringify(message))
    else socket.terminate()
  }

  function join(socket: WebSocket, room: string, userId: string, authorized: () => boolean) {
    const state = rooms.get(room) ?? { participants: [], answered: true, revision: 0 }
    if (state.participants.length >= 2 || state.participants.some((p) => p.userId === userId)) {
      socket.close(4409)
      return
    }

    const position = state.participants.length
    rooms.set(room, state)
    const participant = { socket, userId, lastHeartbeat: Date.now() }
    state.participants.push(participant)
    function endPair() {
      if (rooms.get(room) !== state) return
      rooms.delete(room)
      for (const peer of state.participants) {
        endings.delete(peer.socket)
        if (peer.socket === socket) continue
        send(peer.socket, { type: 'ended' })
        peer.socket.close(4000)
      }
    }
    endings.set(socket, endPair)
    socket.once('close', endPair)
    let windowStart = Date.now()
    let messages = 0
    socket.on('message', (data, binary) => {
      if (Date.now() - windowStart >= 60000) {
        windowStart = Date.now()
        messages = 0
      }
      if (!authorized() || rooms.get(room) !== state) {
        socket.close(4403)
        return
      }
      if (binary || !Buffer.isBuffer(data) || data.length > 32 * 1024 || ++messages > 200) {
        socket.close(1008)
        return
      }
      const peer = state.participants[1 - position]
      try {
        const signal = callSignal(JSON.parse(data.toString()))
        if (!signal) throw new Error()
        if (signal.type === 'heartbeat') {
          participant.lastHeartbeat = Date.now()
          return
        }
        if (signal.type === 'leave') {
          endPair()
          socket.close(4000)
          return
        }
        if (!peer || !('revision' in signal)) throw new Error()
        if (signal.type === 'offer') {
          if (position !== 0 || !state.answered || signal.revision !== state.revision + 1)
            throw new Error()
          state.revision = signal.revision
          state.answered = false
        } else {
          if (signal.revision < state.revision) return
          if (signal.revision !== state.revision) throw new Error()
          if (signal.type === 'answer') {
            if (position !== 1 || state.answered) throw new Error()
            state.answered = true
          } else if (signal.type === 'restart' && position !== 1) throw new Error()
        }
        send(peer.socket, signal)
      } catch {
        socket.close(1008)
      }
    })

    if (position === 0) send(socket, { type: 'waiting' })
    else {
      send(socket, { type: 'paired', initiator: false })
      send(state.participants[0]!.socket, { type: 'paired', initiator: true })
    }
  }
  function pulse() {
    const now = Date.now()
    for (const [room, state] of rooms) {
      const expired = state.participants.find(
        (peer) => now - peer.lastHeartbeat > callHeartbeatTimeoutMs,
      )
      if (expired) {
        endings.get(expired.socket)?.()
        expired.socket.close(4010)
        continue
      }
      if (rooms.get(room) === state)
        for (const peer of state.participants) send(peer.socket, { type: 'pulse' })
    }
  }
  return { join, pulse, revoke: (socket: WebSocket) => endings.get(socket)?.() }
}
