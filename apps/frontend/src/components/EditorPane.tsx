import { useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import type { Source } from '@pairpad/shared'
import { mountEditor, type Connection } from '../lib/editor'
export function EditorPane({
  roomId,
  userId,
  file,
  writable,
  sessionVersion,
  onStatus,
  ref,
}: {
  roomId: string
  userId: string
  file: Source
  writable: boolean
  sessionVersion: number
  onStatus: (s: Connection) => void
  ref: Ref<{ read: () => string }>
}) {
  const node = useRef<HTMLDivElement>(null)
  const mounted = useRef<ReturnType<typeof mountEditor> | undefined>(undefined)
  const source = useRef(file)
  const session = useRef(sessionVersion)
  session.current = sessionVersion
  useImperativeHandle(ref, () => ({ read: () => mounted.current?.read() ?? '' }), [])
  source.current = file
  useEffect(() => {
    onStatus('Connecting')
    const instance = mountEditor(
      node.current!,
      roomId,
      source.current,
      writable,
      onStatus,
      session.current,
      userId,
    )
    mounted.current = instance
    return () => {
      mounted.current = undefined
      instance.dispose()
    }
  }, [roomId, userId, file.id, writable, onStatus])
  useEffect(() => {
    mounted.current?.language(file.language)
  }, [file.language])
  useEffect(() => {
    mounted.current?.resumeSession(sessionVersion)
  }, [sessionVersion])
  return <div ref={node} className="min-h-0 flex-1 overflow-hidden" />
}
