import { WebSocket } from 'ws'

type Participant = { socket: WebSocket; userId: string }
type State = { participants: Participant[]; answered: boolean; offered: boolean }

export function createCalls() {
  const rooms = new Map<string, State>()
  const endings = new Map<WebSocket, () => void>()
  const send = (socket: WebSocket, message: object) => {
    if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount <= 64 * 1024)
      socket.send(JSON.stringify(message))
    else socket.terminate()
  }

  function join(socket: WebSocket, room: string, userId: string, authorized: () => boolean) {
    const state = rooms.get(room) ?? { participants: [], answered: false, offered: false }
    if (state.participants.length >= 2 || state.participants.some((p) => p.userId === userId)) {
      socket.close(4409)
      return
    }

    const position = state.participants.length
    rooms.set(room, state)
    state.participants.push({ socket, userId })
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
      if (binary || !Buffer.isBuffer(data) || data.length > 32 * 1024 || ++messages > 12) {
        socket.close(1008)
        return
      }
      const peer = state.participants[1 - position]
      try {
        const signal: unknown = JSON.parse(data.toString())
        if (!signal || typeof signal !== 'object') throw new Error()
        const { type, sdp } = signal as Record<string, unknown>
        if (type === 'leave') {
          endPair()
          socket.close(4000)
          return
        }
        if (!peer || typeof sdp !== 'string' || !sdp.startsWith('v=0') || sdp.length > 24000)
          throw new Error()
        if (type === 'offer' && position === 0 && !state.offered) state.offered = true
        else if (type === 'answer' && position === 1 && state.offered && !state.answered)
          state.answered = true
        else throw new Error()
        send(peer.socket, { type, sdp })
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
  return { join, revoke: (socket: WebSocket) => endings.get(socket)?.() }
}
