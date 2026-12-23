import { useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import type { Source } from '@pairpad/shared'
import { mountEditor, type Connection } from '../lib/editor'
export function EditorPane({
  roomId,
  file,
  writable,
  onStatus,
  ref,
}: {
  roomId: string
  file: Source
  writable: boolean
  onStatus: (s: Connection) => void
  ref: Ref<{ read: () => string }>
}) {
  const node = useRef<HTMLDivElement>(null)
  const mounted = useRef<ReturnType<typeof mountEditor> | undefined>(undefined)
  const source = useRef(file)
  useImperativeHandle(ref, () => ({ read: () => mounted.current?.read() ?? '' }), [])
  source.current = file
  useEffect(() => {
    onStatus('Connecting')
    const instance = mountEditor(node.current!, roomId, source.current, writable, onStatus)
    mounted.current = instance
    return () => {
      mounted.current = undefined
      instance.dispose()
    }
  }, [roomId, file.id, writable, onStatus])
  useEffect(() => {
    mounted.current?.language(file.language)
  }, [file.language])
  return <div ref={node} className="min-h-0 flex-1 overflow-hidden" />
}
