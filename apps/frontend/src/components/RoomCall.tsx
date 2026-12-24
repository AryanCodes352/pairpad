import { useEffect, useRef, useState } from 'react'
import { Mic, MicOff, PhoneOff, Video, VideoOff } from 'lucide-react'
import { Button } from './ui/button'

import { startRoomCall } from '../lib/roomCall'

type Call = { stream?: MediaStream; signaling?: ReturnType<typeof startRoomCall> }

function release(call: Call, notify = false) {
  call.signaling?.stop(notify)
  call.stream?.getTracks().forEach((track) => track.stop())
}

function Media({ stream, local }: { stream?: MediaStream; local?: boolean }) {
  const video = useRef<HTMLVideoElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const [blocked, setBlocked] = useState(false)
  useEffect(() => {
    if (!stream || !video.current) return
    const picture = video.current
    const sound = audio.current
    let active = true
    picture.srcObject = stream
    if (stream.getVideoTracks().length) void picture.play().catch(() => {})
    setBlocked(false)
    if (sound && stream.getAudioTracks().length) {
      sound.srcObject = stream
      void sound.play().catch(() => {
        if (active) setBlocked(true)
      })
    }
    return () => {
      active = false
      picture.srcObject = null
      if (sound) sound.srcObject = null
    }
  }, [stream])

  if (!stream) return null
  return (
    <div className="min-w-0 flex-1">
      <video
        className="aspect-video max-h-32 w-full rounded bg-black object-contain"
        hidden={!stream.getVideoTracks().length}
        ref={video}
        autoPlay
        playsInline
        muted
        aria-label={local ? 'Your media' : 'Peer media'}
      />
      {!local && <audio ref={audio} autoPlay aria-label="Peer audio" />}
      {blocked && (
        <Button
          size="sm"
          onClick={() => {
            void audio.current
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
    const call: Call = {}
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
      setStatus('Connecting to call signaling…')
      call.signaling = startRoomCall(roomId, stream, {
        status: setStatus,
        remote: setRemote,
        end,
      })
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
