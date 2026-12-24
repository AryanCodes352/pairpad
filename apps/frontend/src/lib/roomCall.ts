import {
  callHeartbeatTimeoutMs,
  callPulseMs,
  workspaceAccountProtocol,
  type CallEvent,
  type CallSignal,
} from '@pairpad/shared'
import { createCallPeer, type LocalMedia } from './callPeer'
import { roomDiagnostic } from './diagnostics'

type CallHandlers = {
  status: (status: string) => void
  remote: (pair: number, userId: string, stream: MediaStream | undefined) => void
  end: (status: string) => void
}

export function startRoomCall(roomId: string, userId: string, handlers: CallHandlers) {
  const url = new URL('/call/' + roomId, location.href)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const protocols = [
    'pairpad-call',
    workspaceAccountProtocol + userId,
    'call-instance.' + crypto.randomUUID(),
  ]
  const peers = new Map<
    number,
    {
      connection: ReturnType<typeof createCallPeer>
      state: 'connecting' | 'connected'
    }
  >()
  let local: LocalMedia = {}
  let socket: WebSocket | undefined
  let active = true
  let ready = false
  let attempts = 0
  let lastPulse = Date.now()
  let deadline: number | undefined
  let retry: number | undefined

  function send(signal: CallSignal) {
    if (active && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(signal))
  }

  function updateStatus(empty = 'Room media ready') {
    const states = [...peers.values()]
    handlers.status(
      states.some(({ state }) => state === 'connected')
        ? 'Call connected'
        : states.length
          ? 'Connecting media…'
          : empty,
    )
  }

  function setMedia(next: LocalMedia) {
    const publishing = !!(local.audio || local.video)
    local = next
    const enabled = !!(next.audio || next.video)
    if (!ready) return
    if (publishing !== enabled) send({ type: 'publish', enabled })
    if (enabled) for (const { connection } of peers.values()) connection.sync()
  }

  function resetPeers() {
    for (const { connection } of peers.values()) connection.close()
    peers.clear()
  }

  function stop(notify = false) {
    if (!active) return
    if (notify) send({ type: 'leave' })
    active = false
    clearInterval(heartbeat)
    clearTimeout(deadline)
    clearTimeout(retry)
    resetPeers()
    socket?.close()
  }

  function receive(event: CallEvent) {
    lastPulse = Date.now()
    if (event.type === 'pulse') send({ type: 'heartbeat' })
    else if (event.type === 'waiting') {
      ready = true
      attempts = 0
      clearTimeout(deadline)
      if (local.audio || local.video) send({ type: 'publish', enabled: true })
      updateStatus()
    } else if (event.type === 'paired') {
      const { pair, userId: peerId } = event
      const connection = createCallPeer(
        event,
        send,
        () => local,
        (stream) => handlers.remote(pair, peerId, stream),
        (state) => {
          const entry = peers.get(pair)
          if (!entry) return
          if (state === 'failed') {
            peers.delete(pair)
            send({ type: 'drop', pair })
            updateStatus('Could not connect to a peer. Some networks require a TURN relay.')
          } else {
            entry.state = state
            updateStatus()
          }
        },
      )
      peers.set(pair, { connection, state: 'connecting' })
      updateStatus()
    } else if ('pair' in event) {
      const entry = peers.get(event.pair)
      if (event.type === 'ended') {
        entry?.connection.close()
        peers.delete(event.pair)
        updateStatus()
      } else entry?.connection.receive(event)
    }
  }

  function finish(status: string) {
    stop()
    handlers.end(status)
  }

  function connect() {
    if (!active) return
    const ws = new WebSocket(url, protocols)
    socket = ws
    deadline = window.setTimeout(() => ws.close(4001), 12000)
    ws.onopen = () => {
      lastPulse = Date.now()
      send({ type: 'heartbeat' })
    }
    ws.onmessage = ({ data }) => {
      if (!active || ws !== socket) return
      try {
        receive(JSON.parse(data) as CallEvent)
      } catch {
        finish('Room media signaling failed.')
      }
    }
    ws.onclose = ({ code }) => {
      if (!active || ws !== socket) return
      roomDiagnostic('call', 'socket-closed', { code })
      if (code === 4403 || code === 4401) finish('Your room media access ended.')
      else if (code === 1008 || code === 4002 || code === 4400 || attempts >= 15)
        finish('Room media disconnected. Reopen the room to reconnect.')
      else {
        socket = undefined
        ready = false
        clearTimeout(deadline)
        resetPeers()
        handlers.status('Reconnecting to room media…')
        retry = window.setTimeout(connect, Math.min(8000, 500 * 2 ** attempts++))
      }
    }
  }

  const heartbeat = window.setInterval(() => {
    if (socket?.readyState === WebSocket.OPEN && Date.now() - lastPulse > callHeartbeatTimeoutMs)
      socket.close(4001)
    else send({ type: 'heartbeat' })
  }, callPulseMs)

  connect()
  return { stop, setMedia }
}
