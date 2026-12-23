import { roomPattern, type RoomInfo } from '@pairpad/shared'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
export async function api<T = void>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch('/api/' + path, {
      method,
      headers: { 'X-Pairpad': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    })
  } catch {
    throw new ApiError(0, 'Can’t reach Pairpad. Check your connection and try again.')
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new ApiError(response.status, data?.error ?? 'Service unavailable. Try again.')
  }
  return response.status === 204 || response.headers.get('content-type')?.startsWith('text/')
    ? (undefined as T)
    : response.json()
}
let inFlight: Promise<void> | undefined
export function ensureSession() {
  inFlight ??= api('auth/guest', 'POST').finally(() => {
    inFlight = undefined
  })
  return inFlight
}
export async function requestRoom(id?: string, token?: string): Promise<RoomInfo> {
  await ensureSession()
  if (id) return api('rooms/' + id + '/join', 'POST', { token })
  const room = await api<RoomInfo>('rooms', 'POST')
  if (!roomPattern.test(room.id)) throw new Error('Invalid room response.')
  return room
}
export function message(error: unknown) {
  return error instanceof Error ? error.message : 'Please try again.'
}
