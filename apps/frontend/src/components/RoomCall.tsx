import { useEffect, useMemo, useRef, useState } from 'react'
import { Mic, MicOff, Video, VideoOff } from 'lucide-react'
import type { WorkspaceState } from '@pairpad/shared'
import { Button } from './ui/button'
import { startRoomCall } from '../lib/roomCall'
import type { LocalMedia } from '../lib/callPeer'

type Device = keyof LocalMedia
type Call = {
  tracks: LocalMedia
  pending: Set<Device>
  signaling?: ReturnType<typeof startRoomCall>
}
type Feed = { userId: string; stream: MediaStream }

function Media({ stream, local }: { stream?: MediaStream; local?: boolean }) {
  const video = useRef<HTMLVideoElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const [pictureBlocked, setPictureBlocked] = useState(false)
  const [soundBlocked, setSoundBlocked] = useState(false)
  const videoTrack = stream?.getVideoTracks()[0]
  const audioTrack = local ? undefined : stream?.getAudioTracks()[0]
  useEffect(() => {
    if (!videoTrack || !video.current) return
    const picture = video.current
    let active = true
    picture.srcObject = new MediaStream([videoTrack])
    setPictureBlocked(false)
    void picture.play().catch(() => {
      if (active) setPictureBlocked(true)
    })
    return () => {
      active = false
      picture.srcObject = null
    }
  }, [videoTrack])
  useEffect(() => {
    if (!audioTrack || !audio.current) return
    const sound = audio.current
    let active = true
    sound.srcObject = new MediaStream([audioTrack])
    setSoundBlocked(false)
    void sound.play().catch(() => {
      if (active) setSoundBlocked(true)
    })
    return () => {
      active = false
      sound.srcObject = null
    }
  }, [audioTrack])
  if (!videoTrack && !audioTrack) return null
  return (
    <div className="min-w-0 flex-1">
      {videoTrack && (
        <video
          className="aspect-video max-h-32 w-full rounded bg-black object-contain"
          ref={video}
          autoPlay
          playsInline
          muted
          aria-label={local ? 'Your media' : 'Peer media'}
        />
      )}
      {audioTrack && <audio ref={audio} autoPlay aria-label="Peer audio" />}
      {((videoTrack && pictureBlocked) || (audioTrack && soundBlocked)) && (
        <Button
          size="sm"
          onClick={() => {
            void video.current
              ?.play()
              .then(() => setPictureBlocked(false))
              .catch(() => {})
            void audio.current
              ?.play()
              .then(() => setSoundBlocked(false))
              .catch(() => {})
          }}
        >
          {local ? 'Play camera preview' : 'Play peer media'}
        </Button>
      )}
    </div>
  )
}

export function RoomCall({
  roomId,
  userId,
  members,
}: {
  roomId: string
  userId: string
  members: WorkspaceState['members']
}) {
  const active = useRef<Call | null>(null)
  const [open, setOpen] = useState(false)
  const [available, setAvailable] = useState(false)
  const [status, setStatus] = useState('Connecting to room media…')
  const [local, setLocal] = useState<LocalMedia>({})
  const [pending, setPending] = useState<Device[]>([])
  const [error, setError] = useState('')
  const [feeds, setFeeds] = useState<Map<number, Feed>>(() => new Map())
  const preview = useMemo(() => local.video && new MediaStream([local.video]), [local.video])

  useEffect(() => {
    const call: Call = { tracks: {}, pending: new Set() }
    active.current = call
    function release() {
      if (active.current !== call) return
      active.current = null
      for (const track of Object.values(call.tracks)) track.stop()
    }
    const timer = window.setTimeout(() => {
      if (!window.RTCPeerConnection || !window.isSecureContext) {
        setStatus('Room media requires a supported browser and HTTPS or localhost.')
        return
      }
      call.signaling = startRoomCall(roomId, userId, {
        status: setStatus,
        remote: (pair, sender, stream) => {
          if (active.current !== call) return
          setFeeds((previous) => {
            const next = new Map(previous)
            if (stream) next.set(pair, { userId: sender, stream })
            else next.delete(pair)
            return next
          })
        },
        end: (message) => {
          release()
          setAvailable(false)
          setLocal({})
          setPending([])
          setFeeds(new Map())
          setStatus(message)
        },
      })
      setAvailable(true)
    }, 0)
    return () => {
      clearTimeout(timer)
      release()
      call.signaling?.stop(true)
    }
  }, [roomId, userId])

  function update(call: Call, kind: Device, track?: MediaStreamTrack) {
    call.tracks[kind]?.stop()
    call.tracks = { ...call.tracks, [kind]: track }
    setLocal(call.tracks)
    call.signaling?.setMedia(call.tracks)
  }

  async function toggle(kind: Device) {
    const call = active.current
    if (!call?.signaling || call.pending.has(kind)) return
    setError('')
    if (call.tracks[kind]) {
      update(call, kind)
      return
    }
    call.pending.add(kind)
    setPending([...call.pending])
    const device = kind === 'video' ? 'camera' : 'microphone'
    try {
      const stream = await navigator.mediaDevices.getUserMedia(
        kind === 'video'
          ? {
              video: {
                width: { ideal: 640 },
                height: { ideal: 360 },
                frameRate: { ideal: 20, max: 24 },
              },
            }
          : { audio: { echoCancellation: true } },
      )
      if (active.current !== call) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      const track = stream.getTracks().find((item) => item.kind === kind)
      if (!track || track.readyState === 'ended') throw new Error('Capture unavailable')
      update(call, kind, track)
      track.addEventListener(
        'ended',
        () => {
          if (active.current === call && call.tracks[kind] === track) update(call, kind)
        },
        { once: true },
      )
    } catch (reason) {
      if (active.current === call) {
        setError(
          reason instanceof DOMException && reason.name === 'NotAllowedError'
            ? 'Permission denied for your ' + device + '. You can still watch other room members.'
            : 'Could not use your ' + device + '. Check your device and try again.',
        )
      }
    } finally {
      call.pending.delete(kind)
      if (active.current === call) setPending([...call.pending])
    }
  }

  return (
    <section className="border-b bg-card px-3 py-2" aria-label="Room media">
      <button className="text-sm font-medium" aria-expanded={open} onClick={() => setOpen(!open)}>
        Audio / video call
      </button>
      {open && (
        <div className="mt-2 grid gap-2">
          <p className="text-xs text-muted-foreground" role="status">
            {status}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!available || pending.includes('video')}
              onClick={() => void toggle('video')}
            >
              {local.video ? <VideoOff /> : <Video />}
              {local.video ? 'Turn off camera' : 'Turn on camera'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!available || pending.includes('audio')}
              onClick={() => void toggle('audio')}
            >
              {local.audio ? <MicOff /> : <Mic />}
              {local.audio ? 'Turn off microphone' : 'Turn on microphone'}
            </Button>
          </div>
          {error && (
            <p className="text-xs text-primary" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
      {(local.video || feeds.size > 0) && (
        <div className="mt-2 flex max-h-48 flex-wrap gap-2 overflow-auto" aria-label="Live media">
          {preview && (
            <div className="w-44 max-w-full">
              <Media stream={preview} local />
            </div>
          )}
          {[...feeds].map(([pair, { userId: sender, stream }]) => {
            const name = members.find((member) => member.id === sender)?.name ?? 'Room member'
            return (
              <div
                key={pair}
                className="w-44 max-w-full"
                role="group"
                aria-label={'Media from ' + name}
              >
                <p className="truncate text-xs text-muted-foreground">{name}</p>
                <Media stream={stream} />
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
