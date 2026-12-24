import {
  callHeartbeatTimeoutMs,
  callPulseMs,
  type CallCandidate,
  type CallDescription,
  type CallEvent,
  type CallSignal,
} from '@pairpad/shared'

type CallHandlers = {
  status: (status: string) => void
  remote: (stream: MediaStream) => void
  end: (status: string) => void
}

export function startRoomCall(roomId: string, stream: MediaStream, handlers: CallHandlers) {
  const url = new URL('/call/' + roomId, location.href)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const socket = new WebSocket(url)
  let peer: RTCPeerConnection | undefined
  let active = true
  let initiator = false
  let revision = 0
  let remoteRevision = 0
  let offerInFlight = false
  let recoveryAttempts = 0
  let lastPulse = Date.now()
  let deadline: number | undefined
  let retry: number | undefined
  let ordered = Promise.resolve()
  let outbound: { announced: boolean; candidates: CallCandidate[] } | undefined
  const incoming: CallCandidate[] = []
  const tracks = new Map<string, MediaStreamTrack>()
  let connectedOnce = false

  const send = (signal: CallSignal) => {
    if (active && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(signal))
  }

  function stop(notify = false) {
    if (!active) return
    if (notify) send({ type: 'leave' })
    active = false
    clearInterval(heartbeat)
    clearTimeout(deadline)
    clearTimeout(retry)
    peer?.close()
    socket.close()
  }

  function finish(status: string, notify = false) {
    if (!active) return
    stop(notify)
    handlers.end(status)
  }

  const iceFailure = () =>
    finish('No direct media path. Try another network. Some networks require a TURN relay.', true)

  const heartbeat = window.setInterval(() => {
    if (socket.readyState === WebSocket.OPEN && Date.now() - lastPulse > callHeartbeatTimeoutMs)
      finish('Call signaling stopped responding. Join again to reconnect.')
    else send({ type: 'heartbeat' })
  }, callPulseMs)

  deadline = window.setTimeout(() => finish('Call signaling timed out.'), 12000)
  socket.onopen = () => {
    lastPulse = Date.now()
    send({ type: 'heartbeat' })
  }
  socket.onclose = ({ code }) => {
    if (code === 4409) finish('A call already has two participants or is open in another tab.')
    else if (code === 4403 || code === 4401) finish('Your call access ended.')
    else if (code === 4000) finish('The other participant left the call.')
    else finish('Call signaling disconnected. Join again to reconnect.')
  }

  function reportConnected(connection: RTCPeerConnection) {
    if (connection.connectionState !== 'connected' || (recoveryAttempts > 0 && offerInFlight))
      return
    clearTimeout(deadline)
    clearTimeout(retry)
    recoveryAttempts = 0
    connectedOnce = true
    handlers.status('Call connected')
  }

  async function describe(
    connection: RTCPeerConnection,
    type: 'offer' | 'answer',
    restart = false,
  ) {
    const pending: NonNullable<typeof outbound> = { announced: false, candidates: [] }
    outbound = pending
    const description =
      type === 'offer'
        ? await connection.createOffer({ iceRestart: restart })
        : await connection.createAnswer()
    if (!active) return
    await connection.setLocalDescription(description)
    if (!active || !connection.localDescription) return
    send({ type, revision, sdp: connection.localDescription.sdp })
    pending.announced = true
    for (const item of pending.candidates) send(item)
    pending.candidates.length = 0
  }

  async function offer(connection: RTCPeerConnection, restart = false) {
    if (!active || offerInFlight || connection.signalingState !== 'stable') return
    revision++
    offerInFlight = true
    await describe(connection, 'offer', restart)
  }

  function scheduleRepair(connection: RTCPeerConnection) {
    if (!active || !revision) return
    handlers.status('Reconnecting media…')
    clearTimeout(retry)
    retry = window.setTimeout(
      () => {
        if (!active) return
        if (++recoveryAttempts > 2) {
          iceFailure()
          return
        }
        clearTimeout(deadline)
        deadline = window.setTimeout(() => {
          if (offerInFlight) iceFailure()
          else scheduleRepair(connection)
        }, 18000)
        if (initiator) void offer(connection, true).catch(iceFailure)
        else send({ type: 'restart', revision })
      },
      connection.iceConnectionState === 'failed' ? 0 : 4000,
    )
  }

  function createPeer() {
    const connection = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
    })
    connection.onicecandidate = ({ candidate }) => {
      if (!active || !candidate || !outbound) return
      const item: CallCandidate = {
        type: 'ice',
        revision,
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid,
        sdpMLineIndex: candidate.sdpMLineIndex,
        usernameFragment: candidate.usernameFragment,
      }
      if (outbound.announced) send(item)
      else if (outbound.candidates.length < 96) outbound.candidates.push(item)
    }
    connection.onconnectionstatechange = () => {
      if (!active) return
      if (connection.connectionState === 'connected') reportConnected(connection)
      else if (
        connection.connectionState === 'failed' ||
        connection.connectionState === 'disconnected'
      )
        scheduleRepair(connection)
    }
    connection.oniceconnectionstatechange = () => {
      if (active && connection.iceConnectionState === 'failed') scheduleRepair(connection)
    }
    connection.ontrack = (event) => {
      if (!active) return
      tracks.set(event.track.kind, event.track)
      handlers.remote(new MediaStream([...tracks.values()]))
    }
    stream.getTracks().forEach((track) => connection.addTrack(track, stream))
    if (initiator && !stream.getVideoTracks().length)
      connection.addTransceiver('video', { direction: 'recvonly' })
    return connection
  }

  async function addCandidate(connection: RTCPeerConnection, item: CallCandidate) {
    if (item.revision < remoteRevision) return
    if (item.revision > remoteRevision || !connection.remoteDescription) {
      if (incoming.length < 96) incoming.push(item)
      return
    }
    const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = item
    const remote = connection.remoteDescription.sdp
    if (usernameFragment && !remote.split(/\r?\n/).includes('a=ice-ufrag:' + usernameFragment))
      return
    // One rejected candidate must not discard the viable candidates still in flight.
    try {
      await connection.addIceCandidate({
        candidate,
        sdpMid,
        sdpMLineIndex,
        usernameFragment: usernameFragment ?? undefined,
      })
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'OperationError')) throw error
    }
  }

  async function applyDescription(connection: RTCPeerConnection, signal: CallDescription) {
    if (signal.revision < revision) return
    revision = signal.revision
    await connection.setRemoteDescription({ type: signal.type, sdp: signal.sdp })
    if (!active) return
    remoteRevision = revision
    for (const item of incoming.splice(0)) await addCandidate(connection, item)
    if (signal.type === 'offer') {
      if (connectedOnce && connection.connectionState !== 'connected')
        handlers.status('Reconnecting media…')
      await describe(connection, 'answer')
    } else offerInFlight = false
    reportConnected(connection)
  }

  socket.onmessage = ({ data }) => {
    if (!active) return
    let event: CallEvent
    try {
      event = JSON.parse(data) as CallEvent
    } catch {
      finish('Call signaling received an invalid message.', true)
      return
    }
    lastPulse = Date.now()
    if (event.type === 'pulse') {
      send({ type: 'heartbeat' })
      return
    }
    if (event.type === 'ended') {
      finish('The other participant left the call.')
      return
    }
    ordered = ordered
      .then(async () => {
        if (!active) return
        if (event.type === 'waiting') {
          clearTimeout(deadline)
          handlers.status('Waiting for another room member…')
        } else if (event.type === 'paired') {
          initiator = event.initiator
          handlers.status('Connecting directly…')
          clearTimeout(deadline)
          deadline = window.setTimeout(iceFailure, 50000)
          peer = createPeer()
          if (initiator) await offer(peer)
        } else if (peer && event.type === 'ice') await addCandidate(peer, event)
        else if (peer && (event.type === 'offer' || event.type === 'answer'))
          await applyDescription(peer, event)
        else if (peer && event.type === 'restart' && initiator && event.revision === revision)
          await offer(peer, true)
      })
      .catch(iceFailure)
  }

  return { stop }
}
