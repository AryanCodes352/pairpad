import { useEffect, useState, useCallback, useRef } from 'react'
import { callHeartbeatTimeoutMs, callPulseMs, type WorkspaceState } from '@pairpad/shared'
import { api, ApiError, ensureSession, message } from './api'
import { roomDiagnostic } from './diagnostics'

export function useWorkspace(id: string, token?: string) {
  const [room, setRoom] = useState<WorkspaceState>()
  const [count, setCount] = useState(0)
  const [error, setError] = useState('')
  const [online, setOnline] = useState(false)
  const [sessionVersion, setSessionVersion] = useState(0)
  const path = 'rooms/' + id
  const serial = useRef(0)
  const identity = useRef<string>(undefined)
  const refresh = useCallback(async () => {
    const seq = ++serial.current
    const next = await api<WorkspaceState>(path + '/workspace')
    if (seq !== serial.current) return
    if (identity.current && identity.current !== next.userId) {
      setRoom(undefined)
      throw new ApiError(403, 'Your account changed. Reload this room to continue.')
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
    let renewing = false
    let unauthorized = 0
    let lastMessage = 0
    let lastRefresh = 0
    const log = (event: string, fields = {}) => roomDiagnostic('workspace', event, fields)
    const invalidateRefresh = () => {
      serial.current++
    }

    function terminal(text: string) {
      active = false
      invalidateRefresh()
      clearTimeout(timer)
      clearInterval(watchdog)
      socket?.close()
      setOnline(false)
      setCount(0)
      setRoom(undefined)
      setError(text)
    }
    function failure(error: unknown) {
      if (!active) return
      if (error instanceof ApiError && error.status === 401 && joined && unauthorized++ < 3) {
        renewing = true
        retry()
        return
      }
      if (
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 429
      ) {
        terminal(message(error))
        return
      }
      retry()
    }
    function retry() {
      if (!active) return
      invalidateRefresh()
      const previous = socket
      socket = undefined
      previous?.close()
      setOnline(false)
      setCount(0)
      clearTimeout(timer)
      const delay = Math.min(8000, 400 * 2 ** attempt++)
      log('retry', { delay })
      timer = window.setTimeout(connect, delay)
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
        lastMessage = Date.now()
        let authenticated = false
        let refreshing = false
        let dirty = false
        const current = () => active && socket === ws
        async function reconcile() {
          dirty = true
          if (refreshing) return
          refreshing = true
          try {
            while (dirty && current()) {
              dirty = false
              await refresh()
              if (!current()) return
              lastRefresh = Date.now()
              if (!authenticated) {
                authenticated = true
                attempt = unauthorized = 0
                if (renewing) setSessionVersion((value) => value + 1)
                renewing = false
                log('ready')
                setOnline(true)
              }
            }
          } catch (error) {
            if (current()) failure(error)
          } finally {
            refreshing = false
          }
        }
        ws.onmessage = (event) => {
          if (!current()) return
          try {
            const { count, refresh: changed, pulse } = JSON.parse(event.data)
            if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid presence')
            lastMessage = Date.now()
            setCount(count)
            if (!authenticated || changed || (pulse && lastMessage - lastRefresh >= 45000))
              void reconcile()
          } catch {
            retry()
          }
        }
        ws.onclose = (event) => {
          if (!current()) return
          log('socket-closed', { code: event.code })
          if (event.code === 4401 && unauthorized++ < 3) {
            renewing = true
            retry()
            return
          }
          if (event.code >= 4400 && event.code < 4500) {
            terminal(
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
    const watchdog = window.setInterval(() => {
      if (!socket) return
      const timeout =
        socket.readyState === WebSocket.CONNECTING ? callPulseMs : callHeartbeatTimeoutMs
      if (Date.now() - lastMessage > timeout) {
        log('heartbeat-timeout')
        retry()
      }
    }, callPulseMs)
    void connect()
    return () => {
      active = false
      invalidateRefresh()
      clearTimeout(timer)
      clearInterval(watchdog)
      socket?.close()
    }
  }, [id, path, refresh, token])
  return { room, count, error, online, refresh, path, sessionVersion }
}
