import { useEffect, useRef, useState } from 'react'
import { Mic, MicOff, PhoneOff, Video, VideoOff } from 'lucide-react'
import { Button } from './ui/button'

type Signal =
  | { type: 'waiting' }
  | { type: 'ended' }
  | { type: 'paired'; initiator: boolean }
  | { type: 'offer' | 'answer'; sdp: string }

type Call = {
  abort: AbortController
  stream?: MediaStream
  socket?: WebSocket
  peer?: RTCPeerConnection
  timeout?: number
}

function release(call: Call, notify = false) {
  call.abort.abort()
  clearTimeout(call.timeout)
  call.peer?.close()
  if (notify && call.socket?.readyState === WebSocket.OPEN)
    call.socket.send(JSON.stringify({ type: 'leave' }))
  call.socket?.close()
  call.stream?.getTracks().forEach((track) => track.stop())
}

function gather(peer: RTCPeerConnection, signal: AbortSignal) {
  if (signal.aborted || peer.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise<void>((resolve) => {
    function finish() {
      clearTimeout(timer)
      peer.removeEventListener('icegatheringstatechange', changed)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    function changed() {
      if (peer.iceGatheringState === 'complete') finish()
    }
    const timer = window.setTimeout(finish, 5500)
    peer.addEventListener('icegatheringstatechange', changed)
    signal.addEventListener('abort', finish, { once: true })
  })
}

function Media({ stream, local }: { stream?: MediaStream; local?: boolean }) {
  const video = useRef<HTMLVideoElement>(null)
  const [blocked, setBlocked] = useState(false)
  useEffect(() => {
    if (!stream || !video.current) return
    const element = video.current
    let active = true
    element.srcObject = stream
    setBlocked(false)
    void element.play().catch(() => {
      if (active) setBlocked(true)
    })
    return () => {
      active = false
      element.srcObject = null
    }
  }, [stream])

  if (!stream) return null
  return (
    <div className="min-w-0 flex-1">
      <video
        className="aspect-video max-h-32 w-full rounded bg-black object-contain"
        ref={video}
        autoPlay
        playsInline
        muted={local}
        aria-label={local ? 'Your media' : 'Peer media'}
      />
      {blocked && (
        <Button
          size="sm"
          onClick={() => {
            void video.current
              ?.play()
              .then(() => setBlocked(false))
              .catch(() => {})
          }}
        >
          Play peer media
        </Button>
      )}
    </div>
  )
}

export function RoomCall({ roomId }: { roomId: string }) {
  const active = useRef<Call | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [local, setLocal] = useState<MediaStream>()
  const [remote, setRemote] = useState<MediaStream>()
  const [muted, setMuted] = useState(false)
  const [cameraOff, setCameraOff] = useState(false)

  useEffect(
    () => () => {
      if (active.current) release(active.current, true)
      active.current = null
    },
    [],
  )

  function end(text: string, notify = false) {
    const call = active.current
    active.current = null
    if (call) release(call, notify)
    setBusy(false)
    setLocal(undefined)
    setRemote(undefined)
    setStatus(text)
  }

  async function join(video: boolean) {
    if (active.current) return
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
      setStatus('Calls require a supported browser and HTTPS or localhost.')
      return
    }
    const call: Call = { abort: new AbortController() }
    active.current = call
    const isActive = () => active.current === call
    setBusy(true)
    setMuted(false)
    setCameraOff(!video)
    setStatus('Waiting for device permission…')

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true },
        video: video
          ? { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 20, max: 24 } }
          : false,
      })
      if (!isActive()) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      call.stream = stream
      setLocal(stream)
      const url = new URL('/call/' + roomId, location.href)
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const socket = new WebSocket(url)
      call.socket = socket
      call.timeout = window.setTimeout(() => end('Call signaling timed out.'), 12000)
      const fail = () => {
        if (isActive()) end('Could not establish a direct call. This network may require a relay.')
      }
      socket.onclose = ({ code }) => {
        if (!isActive()) return
        if (code === 4409) end('A call already has two participants or is open in another tab.')
        else if (code === 4403 || code === 4401) end('Your call access ended.')
        else if (code === 4000) end('The other participant left the call.')
        else end('Call signaling disconnected. Join again to reconnect.')
      }

      async function localDescription(peer: RTCPeerConnection, type: 'offer' | 'answer') {
        const description = type === 'offer' ? await peer.createOffer() : await peer.createAnswer()
        await peer.setLocalDescription(description)
        await gather(peer, call.abort.signal)
        if (isActive() && socket.readyState === WebSocket.OPEN && peer.localDescription)
          socket.send(JSON.stringify({ type, sdp: peer.localDescription.sdp }))
      }

      socket.onmessage = ({ data }) => {
        void (async () => {
          if (!isActive()) return
          const signal = JSON.parse(data) as Signal
          if (signal.type === 'ended') {
            end('The other participant left the call.')
          } else if (signal.type === 'waiting') {
            clearTimeout(call.timeout)
            setStatus('Waiting for another room member…')
            call.timeout = window.setTimeout(() => end('No one joined the call.'), 120000)
          } else if (signal.type === 'paired') {
            clearTimeout(call.timeout)
            setStatus('Connecting directly…')
            call.timeout = window.setTimeout(fail, 25000)
            const peer = new RTCPeerConnection({
              iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
            })
            call.peer = peer
            peer.onconnectionstatechange = () => {
              if (!isActive()) return
              if (peer.connectionState === 'connected') {
                clearTimeout(call.timeout)
                setStatus('Call connected')
              } else if (peer.connectionState === 'failed') fail()
              else if (peer.connectionState === 'disconnected') {
                clearTimeout(call.timeout)
                setStatus('Call connection interrupted…')
                call.timeout = window.setTimeout(fail, 8000)
              }
            }
            const received = new MediaStream()
            peer.ontrack = (event) => {
              received.addTrack(event.track)
              if (isActive()) setRemote(received)
            }
            stream.getTracks().forEach((track) => peer.addTrack(track, stream))
            // An audio-only caller can still receive video from their peer.
            if (!video && signal.initiator) peer.addTransceiver('video', { direction: 'recvonly' })
            if (signal.initiator) await localDescription(peer, 'offer')
          } else if (call.peer) {
            await call.peer.setRemoteDescription(signal)
            if (signal.type === 'offer') await localDescription(call.peer, 'answer')
          }
        })().catch(fail)
      }
    } catch (error) {
      if (isActive())
        end(
          error instanceof DOMException && error.name === 'NotAllowedError'
            ? 'Camera or microphone permission was denied.'
            : 'Could not open the requested devices. Check your microphone or try audio only.',
        )
    }
  }

  return (
    <div className="border-b bg-card px-3 py-2">
      <button className="text-sm font-medium" aria-expanded={open} onClick={() => setOpen(!open)}>
        Audio / video call
      </button>
      {open && (
        <section className="mt-2 grid gap-2" aria-label="Room call">
          <p className="text-xs text-muted-foreground" role="status">
            {status ||
              'Two room members can join. Media is sent directly and shared only after you join.'}
          </p>
          {busy ? (
            <div className="flex flex-wrap gap-2">
              {local && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-pressed={muted}
                    onClick={() => {
                      local.getAudioTracks().forEach((track) => {
                        track.enabled = muted
                      })
                      setMuted(!muted)
                    }}
                  >
                    {muted ? <MicOff /> : <Mic />} {muted ? 'Unmute microphone' : 'Mute microphone'}
                  </Button>
                  {!!local.getVideoTracks().length && (
                    <Button
                      size="sm"
                      variant="outline"
                      aria-pressed={cameraOff}
                      onClick={() => {
                        local.getVideoTracks().forEach((track) => {
                          track.enabled = cameraOff
                        })
                        setCameraOff(!cameraOff)
                      }}
                    >
                      {cameraOff ? <VideoOff /> : <Video />}{' '}
                      {cameraOff ? 'Resume camera' : 'Pause camera'}
                    </Button>
                  )}
                </>
              )}
              <Button size="sm" variant="outline" onClick={() => end('You left the call.', true)}>
                <PhoneOff /> Leave call
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => void join(false)}>
                <Mic /> Join audio
              </Button>
              <Button size="sm" variant="outline" onClick={() => void join(true)}>
                <Video /> Join audio and video
              </Button>
            </div>
          )}
          {(local || remote) && (
            <div className="flex max-w-md gap-2">
              {local?.getVideoTracks().length ? <Media stream={local} local /> : null}
              <Media stream={remote} />
            </div>
          )}
        </section>
      )}
    </div>
  )
}
