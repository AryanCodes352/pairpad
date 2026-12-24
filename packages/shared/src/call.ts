export const callPulseMs = 15000
export const callHeartbeatTimeoutMs = 75000
// Bind a reconnecting browser to the account that opened its local workspace.
export const workspaceAccountProtocol = 'pairpad-account.'

type Negotiation = { pair: number; revision: number }
export type CallDescription = Negotiation & { type: 'offer' | 'answer'; sdp: string }
export type CallCandidate = {
  type: 'ice'
  candidate: string
  sdpMid: string | null
  sdpMLineIndex: number | null
  usernameFragment: string | null
} & Negotiation
export type CallSignal =
  | CallDescription
  | CallCandidate
  | ({ type: 'restart' } & Negotiation)
  | { type: 'media'; pair: number; camera: boolean; audio: boolean }
  | { type: 'publish'; enabled: boolean }
  | { type: 'drop'; pair: number }
  | { type: 'heartbeat' }
  | { type: 'leave' }

export type CallEvent =
  | Exclude<CallSignal, { type: 'heartbeat' | 'leave' | 'publish' | 'drop' }>
  | { type: 'paired'; outgoing: boolean; pair: number; userId: string }
  | { type: 'waiting' | 'pulse' }
  | { type: 'ended'; pair: number }

export function callSignal(value: unknown): CallSignal | undefined {
  if (!value || typeof value !== 'object') return
  const {
    type,
    pair,
    revision,
    sdp,
    candidate,
    sdpMid,
    sdpMLineIndex,
    usernameFragment,
    camera,
    audio,
    enabled,
  } = value as Record<string, unknown>
  if (type === 'leave' || type === 'heartbeat') return { type }
  if (type === 'publish') return typeof enabled === 'boolean' ? { type, enabled } : undefined
  if (typeof pair !== 'number' || !Number.isSafeInteger(pair) || pair < 1) return
  if (type === 'drop') return { type, pair }
  if (type === 'media') {
    if (typeof camera === 'boolean' && typeof audio === 'boolean')
      return { type, pair, camera, audio }
    return
  }
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) return
  if (type === 'restart') return { type, pair, revision }
  if (type === 'offer' || type === 'answer') {
    if (typeof sdp === 'string' && sdp.startsWith('v=0') && sdp.length <= 24000)
      return { type, pair, revision, sdp }
    return
  }
  if (
    type === 'ice' &&
    typeof candidate === 'string' &&
    (candidate === '' || candidate.startsWith('candidate:')) &&
    candidate.length <= 2048 &&
    (sdpMid === null || (typeof sdpMid === 'string' && sdpMid.length <= 64)) &&
    (sdpMLineIndex === null ||
      (typeof sdpMLineIndex === 'number' &&
        Number.isInteger(sdpMLineIndex) &&
        sdpMLineIndex >= 0 &&
        sdpMLineIndex < 32)) &&
    (sdpMid !== null || sdpMLineIndex !== null) &&
    (usernameFragment === null ||
      (typeof usernameFragment === 'string' && usernameFragment.length <= 256))
  )
    return { type, pair, revision, candidate, sdpMid, sdpMLineIndex, usernameFragment }
}
