import { useState, useRef, useEffect, type FormEvent } from 'react'
import { Send, ShieldCheck, X } from 'lucide-react'
import { type WorkspaceState, canEdit } from '@pairpad/shared'
import { api, message } from '../lib/api'
import { Button } from './ui/button'

type PanelProps = { room: WorkspaceState; online: boolean; path: string; close: () => void }
export function People({ room, online, path, close }: PanelProps) {
  const [removing, setRemoving] = useState('')
  async function remove(userId: string) {
    if (removing !== userId) {
      setRemoving(userId)
      return
    }
    setBusy(true)
    setError('')
    try {
      await api(path + '/members/' + userId, 'DELETE')
      setRemoving('')
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function change(userId: string, role: string) {
    setError('')
    setBusy(true)
    try {
      await api(path + '/members/' + userId, 'PATCH', { role })
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <aside className="side-panel" aria-label="People">
      <div className="panel-heading">
        People{' '}
        <button aria-label="Close people" className="ml-auto" onClick={close}>
          <X />
        </button>
      </div>
      <div className="min-h-0 overflow-auto px-4">
        {room.members.map((member) => (
          <div key={member.id} className="flex items-center gap-2 border-b py-4 text-sm">
            <div className="mr-auto min-w-0 break-words">
              {member.name}
              {room.userId === member.id && (
                <small className="block text-muted-foreground">You</small>
              )}
            </div>
            {room.role === 'owner' && member.role !== 'owner' ? (
              <div className="grid gap-1">
                <select
                  className="role-select"
                  aria-label={'Role for ' + member.name}
                  value={member.role}
                  disabled={!online || busy}
                  onChange={(e) => void change(member.id, e.target.value)}
                >
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                </select>
                <button
                  className="text-xs text-primary"
                  disabled={!online || busy}
                  onClick={() => remove(member.id)}
                >
                  {removing === member.id ? 'Confirm removal' : 'Remove'}
                </button>
                {removing === member.id && (
                  <button className="text-xs" onClick={() => setRemoving('')}>
                    Cancel
                  </button>
                )}
              </div>
            ) : (
              <span className="flex items-center gap-1 text-xs text-muted-foreground capitalize">
                {member.role === 'owner' && <ShieldCheck size={15} />}
                {member.role}
              </span>
            )}
          </div>
        ))}
        {error && (
          <p role="alert" className="mt-4 text-sm text-primary">
            {error}
          </p>
        )}
        <p className="py-4 text-xs leading-relaxed text-muted-foreground">
          {room.members.some((m) => m.role === 'owner')
            ? 'Private room. Only the owner can invite people, change permissions or remove access.'
            : 'This legacy room is read-only until a local administrator assigns an owner.'}
        </p>
      </div>
    </aside>
  )
}

export function Chat({
  room,
  online,
  path,
  close,
  refresh,
}: PanelProps & { refresh: () => Promise<void> }) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const last = room.messages.at(-1)?.id
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [last])
  async function send(e: FormEvent) {
    e.preventDefault()
    if (!online || !draft.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      await api(path + '/messages', 'POST', { body: draft })
      setDraft('')
    } catch (err) {
      setError(message(err))
      return
    } finally {
      setBusy(false)
    }
    void refresh().catch(() => {
      // The room channel also reconciles persisted chat on notification or reconnect.
    })
  }
  return (
    <aside className="side-panel" aria-label="Room chat">
      <div className="panel-heading">
        Room chat
        <button className="ml-auto" aria-label="Close chat" onClick={close}>
          <X />
        </button>
      </div>
      <div role="log" aria-live="polite" className="flex-1 overflow-auto p-4">
        {!room.messages.length && (
          <p className="my-8 text-center text-sm text-muted-foreground">No messages yet.</p>
        )}
        {room.messages.map((m) => (
          <div className="mb-5" key={m.id}>
            <div className="mb-1 flex items-baseline gap-2 text-xs">
              <strong className={'break-all ' + (m.userId === room.userId ? 'text-primary' : '')}>
                {m.name}
              </strong>
              <time className="ml-auto shrink-0 text-muted-foreground" dateTime={m.createdAt}>
                {new Date(m.createdAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
            </div>
            <p className="text-sm whitespace-pre-wrap break-words">{m.body}</p>
          </div>
        ))}
        <div ref={end} />
      </div>
      {error && (
        <p role="alert" className="px-4 text-sm text-primary">
          {error}
        </p>
      )}
      {canEdit(room.role) ? (
        <form onSubmit={send} className="flex items-center gap-2 border-t p-3">
          <input
            autoComplete="off"
            className="min-w-0 flex-1 rounded-lg border bg-background p-2.5 text-sm"
            aria-label="Message"
            value={draft}
            disabled={busy}
            placeholder="Write a message…"
            maxLength={1000}
            onChange={(e) => setDraft(e.target.value)}
          />
          <Button size="icon" aria-label="Send message" disabled={!online || busy || !draft.trim()}>
            <Send />
          </Button>
        </form>
      ) : (
        <p className="border-t p-4 text-xs text-muted-foreground">
          View only. Ask the owner for editor access to chat.
        </p>
      )}
    </aside>
  )
}
