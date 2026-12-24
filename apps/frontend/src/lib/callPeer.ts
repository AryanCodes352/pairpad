import type { CallCandidate, CallEvent, CallSignal } from '@pairpad/shared'
import { roomDiagnostic } from './diagnostics'

type Paired = Extract<CallEvent, { type: 'paired' }>
type PeerEvent = Extract<CallEvent, { pair: number }>
export type LocalMedia = { audio?: MediaStreamTrack; video?: MediaStreamTrack }

export function createCallPeer(
  { pair, outgoing }: Paired,
  send: (signal: CallSignal) => void,
  media: () => LocalMedia,
  remote: (stream: MediaStream | undefined) => void,
  status: (status: 'connecting' | 'connected' | 'failed') => void,
) {
  const connection = new RTCPeerConnection({
    iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
  })
  let active = true
  let revision = 0
  let remoteRevision = 0
  let offerInFlight = false
  let attempts = 0
  let deadline: number | undefined
  let retry: number | undefined
  let pending = Promise.resolve()
  let outbound: { announced: boolean; candidates: CallCandidate[] } | undefined
  const incoming: CallCandidate[] = []
  const tracks = new Map<string, MediaStreamTrack>()
  const senders = new Map<'video' | 'audio', RTCRtpSender>()
  let visibility = { camera: false, audio: false }
  const log = (event: string, fields = {}) => roomDiagnostic('call', event, { pair, ...fields })

  function close() {
    if (!active) return
    active = false
    clearTimeout(deadline)
    clearTimeout(retry)
    connection.close()
    if (!outgoing) remote(undefined)
  }

  function fail(error?: unknown) {
    if (!active) return
    log('peer-failed', { name: error instanceof Error ? error.name : undefined, revision })
    close()
    status('failed')
  }

  function enqueue(operation: () => Promise<void> | void) {
    pending = pending
      .then(async () => {
        if (active) await operation()
      })
      .catch(fail)
  }

  function showRemote() {
    const visible = [...tracks.values()].filter((track) =>
      track.kind === 'video' ? visibility.camera : visibility.audio,
    )
    remote(visible.length ? new MediaStream(visible) : undefined)
  }

  async function syncMedia() {
    const local = media()
    for (const [kind, sender] of senders) {
      if (!active) return
      if (sender.track !== (local[kind] ?? null)) await sender.replaceTrack(local[kind] ?? null)
    }
    if (active) send({ type: 'media', pair, camera: !!local.video, audio: !!local.audio })
  }

  async function describe(type: 'offer' | 'answer', restart = false) {
    const next = { announced: false, candidates: [] as CallCandidate[] }
    outbound = next
    const description =
      type === 'offer'
        ? await connection.createOffer({ iceRestart: restart })
        : await connection.createAnswer()
    if (!active) return
    await connection.setLocalDescription(description)
    if (!active || !connection.localDescription) return
    send({ type, pair, revision, sdp: connection.localDescription.sdp })
    next.announced = true
    for (const item of next.candidates) send(item)
    next.candidates.length = 0
  }

  async function offer(restart = false) {
    if (offerInFlight || connection.signalingState !== 'stable') return
    revision++
    offerInFlight = true
    await describe('offer', restart)
  }

  function connected() {
    if (connection.connectionState !== 'connected' || offerInFlight) return
    clearTimeout(deadline)
    clearTimeout(retry)
    attempts = 0
    status('connected')
  }

  function repair() {
    if (!active || !revision) return
    status('connecting')
    clearTimeout(retry)
    retry = window.setTimeout(
      () => {
        if (!active) return
        if (++attempts > 2) {
          fail()
          return
        }
        clearTimeout(deadline)
        deadline = window.setTimeout(() => {
          if (offerInFlight) fail()
          else repair()
        }, 18000)
        if (outgoing) enqueue(() => offer(true))
        else send({ type: 'restart', pair, revision })
      },
      connection.iceConnectionState === 'failed' ? 0 : 4000,
    )
  }

  connection.onicecandidate = ({ candidate }) => {
    if (!active || !candidate || !outbound) return
    const item: CallCandidate = {
      type: 'ice',
      pair,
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
    const state = connection.connectionState
    log('connection-state', { state })
    if (state === 'connected') connected()
    else if (state === 'failed' || state === 'disconnected') repair()
  }
  connection.oniceconnectionstatechange = () => {
    if (!active) return
    log('ice-state', { state: connection.iceConnectionState })
    if (connection.iceConnectionState === 'failed') repair()
  }
  connection.ontrack = ({ track }) => {
    if (!active || outgoing) return
    tracks.set(track.kind, track)
    track.addEventListener(
      'ended',
      () => {
        if (!active || tracks.get(track.kind) !== track) return
        tracks.delete(track.kind)
        showRemote()
      },
      { once: true },
    )
    showRemote()
  }

  async function addCandidate(item: CallCandidate) {
    if (item.revision < remoteRevision) return
    if (item.revision > remoteRevision || !connection.remoteDescription) {
      if (incoming.length < 96) incoming.push(item)
      return
    }
    const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = item
    if (
      usernameFragment &&
      !connection.remoteDescription.sdp.split(/\r?\n/).includes('a=ice-ufrag:' + usernameFragment)
    )
      return
    try {
      await connection.addIceCandidate({
        candidate,
        sdpMid,
        sdpMLineIndex,
        usernameFragment: usernameFragment ?? undefined,
      })
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'OperationError')) throw error
      log('ice-candidate-rejected', { revision: item.revision })
    }
  }

  function receive(event: PeerEvent) {
    enqueue(async () => {
      if (event.type === 'media' && !outgoing) {
        visibility = event
        showRemote()
      } else if (event.type === 'ice') await addCandidate(event)
      else if (event.type === 'offer' || event.type === 'answer') {
        if (event.revision < revision) return
        revision = event.revision
        await connection.setRemoteDescription({ type: event.type, sdp: event.sdp })
        if (!active) return
        remoteRevision = revision
        for (const item of incoming.splice(0)) await addCandidate(item)
        if (event.type === 'offer') {
          for (const transceiver of connection.getTransceivers()) transceiver.direction = 'recvonly'
          await describe('answer')
        } else offerInFlight = false
        connected()
      } else if (event.type === 'restart' && outgoing && event.revision === revision)
        await offer(true)
    })
  }

  deadline = window.setTimeout(fail, 50000)
  if (outgoing) {
    for (const kind of ['audio', 'video'] as const) {
      const transceiver = connection.addTransceiver(media()[kind] ?? kind, {
        direction: 'sendonly',
      })
      senders.set(kind, transceiver.sender)
    }
    enqueue(async () => {
      await syncMedia()
      if (active) await offer()
    })
  }
  return {
    close,
    receive,
    sync: () => {
      if (outgoing) enqueue(syncMedia)
    },
  }
}
