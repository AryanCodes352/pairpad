export const callPulseMs = 15000
export const callHeartbeatTimeoutMs = 75000

export type CallDescription = { type: 'offer' | 'answer'; revision: number; sdp: string }
export type CallCandidate = {
  type: 'ice'
  revision: number
  candidate: string
  sdpMid: string | null
  sdpMLineIndex: number | null
  usernameFragment: string | null
}
export type CallSignal =
  | CallDescription
  | CallCandidate
  | { type: 'restart'; revision: number }
  | { type: 'heartbeat' | 'leave' }

export type CallEvent =
  | Exclude<CallSignal, { type: 'heartbeat' | 'leave' }>
  | { type: 'paired'; initiator: boolean }
  | { type: 'waiting' | 'ended' | 'pulse' }

export function callSignal(value: unknown): CallSignal | undefined {
  if (!value || typeof value !== 'object') return
  const { type, revision, sdp, candidate, sdpMid, sdpMLineIndex, usernameFragment } =
    value as Record<string, unknown>
  if (type === 'leave' || type === 'heartbeat') return { type }
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) return
  if (type === 'restart') return { type, revision }
  if (type === 'offer' || type === 'answer') {
    if (typeof sdp === 'string' && sdp.startsWith('v=0') && sdp.length <= 24000)
      return { type, revision, sdp }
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
    return { type, revision, candidate, sdpMid, sdpMLineIndex, usernameFragment }
}
