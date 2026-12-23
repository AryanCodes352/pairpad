import { useEffect, useState, useCallback, useRef } from 'react'
import type { WorkspaceState } from '@pairpad/shared'
import { api, ApiError, ensureSession, message } from './api'

export function useWorkspace(id: string, token?: string) {
  const [room, setRoom] = useState<WorkspaceState>()
  const [count, setCount] = useState(0)
  const [error, setError] = useState('')
  const [online, setOnline] = useState(false)
  const path = 'rooms/' + id
  const serial = useRef(0)
  const identity = useRef<string>(undefined)
  const refresh = useCallback(async () => {
    const seq = ++serial.current
    const next = await api<WorkspaceState>(path + '/workspace')
    if (seq !== serial.current) return
    if (identity.current && identity.current !== next.userId) {
      setError('Your account changed. Reload this room to continue.')
      return
    }
    identity.current = next.userId
    setRoom(next)
  }, [path])
  useEffect(() => {
    let active = true
    let socket: WebSocket | undefined
    let timer: number | undefined
    let attempt = 0
    let joined = false
    function failure(error: unknown) {
      if (!active) return
      if (
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 429
      ) {
        setError(message(error))
        return
      }
      socket?.close()
      retry()
    }
    function retry() {
      if (!active) return
      setOnline(false)
      setCount(0)
      clearTimeout(timer)
      timer = window.setTimeout(connect, Math.min(8000, 400 * 2 ** attempt++))
    }
    async function connect() {
      try {
        if (!joined) {
          await ensureSession()
          if (!active) return
          await api(path + '/join', 'POST', { token })
          joined = true
        }
        if (!active) return
        const url = new URL('/sync/' + id, location.href)
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
        const ws = new WebSocket(url)
        socket = ws
        ws.onopen = () => {
          if (!active) return
          attempt = 0
          void refresh()
            .then(() => {
              if (active && ws.readyState === WebSocket.OPEN) setOnline(true)
            })
            .catch(failure)
        }
        ws.onmessage = (event) => {
          if (!active) return
          const { count, refresh: changed } = JSON.parse(event.data)
          setCount(count)
          if (changed) void refresh().catch(failure)
        }
        ws.onclose = (event) => {
          if (!active || socket !== ws) return
          if (event.code >= 4400 && event.code < 4500) {
            setError(
              event.code === 4403
                ? 'Access removed. Ask the owner for a new invitation.'
                : 'Session ended. Reopen the room or sign in again.',
            )
            return
          }
          retry()
        }
      } catch (err) {
        failure(err)
      }
    }
    void connect()
    return () => {
      active = false
      clearTimeout(timer)
      socket?.close()
    }
  }, [id, path, refresh, token])
  return { room, count, error, online, refresh, path }
}
