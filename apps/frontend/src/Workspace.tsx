import { useState, useEffect, useRef } from 'react'
import { Files as FilesIcon, LogOut, UsersRound, MessageSquare, LockKeyhole } from 'lucide-react'
import { canEdit, languages, type Language, type Source } from '@pairpad/shared'
import { Brand } from './components/Brand'
import { Button } from './components/ui/button'
import { AccountMenu } from './components/AccountMenu'
import { Files, FileIcon, LanguageSelect } from './components/Files'
import { People, Chat } from './components/Collaboration'
import { EditorPane } from './components/EditorPane'
import { api, message } from './lib/api'
import { useWorkspace } from './lib/useWorkspace'
import type { Connection } from './lib/editor'
import { HistoryDialog } from './components/History'
import { InviteDialog } from './components/Invite'
import { Console } from './components/Console'
import { RoomCall } from './components/RoomCall'
import './workspace.css'

export default function Workspace({ id, token }: { id: string; token?: string }) {
  const { room, path, refresh, online, error, count, sessionVersion } = useWorkspace(id, token)
  const [files, setFiles] = useState(() => innerWidth >= 900)
  const [panel, setPanel] = useState<'chat' | 'people'>()
  const [status, setStatus] = useState<Connection>('Connecting')
  const [selected, setSelected] = useState(() => sessionStorage.getItem('file:' + id))
  const editor = useRef<{ read: () => string }>(null)
  const [warning, setWarning] = useState('')
  const [switching, setSwitching] = useState(false)
  const [lastRead, setRead] = useState<number>()
  const latest = room?.messages.at(-1)?.id ?? 0
  const active = room?.files.find((f) => f.id === selected) ?? room?.files[0]

  useEffect(() => {
    document.title = (active?.name ?? id) + ' · Pairpad'
  }, [active?.name, id])
  useEffect(() => {
    if (panel === 'chat' || (room && lastRead === undefined)) setRead(latest)
  }, [latest, panel, lastRead, room])

  useEffect(() => {
    function close(e: KeyboardEvent) {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) {
        setPanel(undefined)
        if (innerWidth < 900) setFiles(false)
      }
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [])
  useEffect(() => {
    if (status !== 'Reconnecting') return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [status])
  function choose(fileId: string) {
    sessionStorage.setItem('file:' + id, fileId)
    setSelected(fileId)
    setWarning('')
    if (innerWidth < 900) setFiles(false)
  }
  function toggle(next: 'chat' | 'people') {
    setPanel(panel === next ? undefined : next)
    if (innerWidth < 900) setFiles(false)
  }
  async function language(language: Language) {
    if (!active || switching || active.language === language) return
    setWarning('')
    setSwitching(true)
    try {
      const file = await api<Source>(path + '/files/starter/' + language, 'PUT')
      await refresh()
      choose(file.id)
    } catch (err) {
      setWarning(message(err))
    } finally {
      setSwitching(false)
    }
  }
  if (error || !room || !active)
    return (
      <main className="grid min-h-dvh place-content-center justify-items-center gap-6 p-6 text-center">
        <Brand />
        {error ? <p role="alert">{error}</p> : <p role="status">Connecting to room…</p>}
        <Button asChild>
          <a href="/">Back to home</a>
        </Button>
      </main>
    )
  const editable = canEdit(room.role)
  const live = status === 'Live' && online
  const ready = online && status !== 'Reconnecting'
  const shared = { room, path, online, close: () => setPanel(undefined) }
  return (
    <main className="workspace flex h-dvh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-3 sm:gap-3 sm:px-6">
        <Brand />
        <span className="hidden border-l pl-4 font-mono text-sm text-muted-foreground md:block">
          {id}
        </span>
        <div className="ml-auto">
          <AccountMenu compact />
        </div>
        {room.role === 'owner' && <InviteDialog path={path} online={online} />}
        <Button asChild size="sm" variant="outline" className="max-sm:px-3">
          <a href="/" aria-label="Leave room">
            <LogOut />
            <span className="max-sm:hidden">Leave room</span>
          </a>
        </Button>
      </header>
      {warning && (
        <p role="alert" className="border-b p-2 text-sm text-primary">
          {warning}
        </p>
      )}
      <div className="tools flex items-center gap-2 border-b bg-card px-3 py-1.5 sm:px-5">
        <Button
          size="icon"
          variant="ghost"
          aria-label="Toggle files"
          aria-pressed={files}
          onClick={() => {
            setFiles(!files)
            if (innerWidth < 900) setPanel(undefined)
          }}
        >
          <FilesIcon />
        </Button>
        <HistoryDialog path={path} live={live} role={room.role} />
        <FileIcon language={active.language} />
        <span className="truncate text-sm" title={active.name}>
          {active.name}
        </span>
        <div className="ml-auto">
          <LanguageSelect
            disabled={!editable || !live || switching}
            value={active.language}
            onChange={language}
          />
        </div>
        <Button
          size="sm"
          variant="ghost"
          aria-label="People"
          aria-pressed={panel === 'people'}
          onClick={() => toggle('people')}
        >
          <UsersRound />
          <span>
            {count} <span className="max-sm:hidden">connected</span>
          </span>
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Chat"
          className="relative"
          aria-pressed={panel === 'chat'}
          onClick={() => toggle('chat')}
        >
          <MessageSquare />
          <span className="max-sm:hidden">Chat</span>
          {lastRead !== undefined && latest > lastRead && (
            <i
              aria-label="Unread messages"
              className="absolute top-1 right-1 size-2 rounded-full bg-primary"
            />
          )}
        </Button>
      </div>
      <RoomCall key={id} roomId={id} userId={room.userId} members={room.members} />
      <div className="work-area relative flex min-h-0 flex-1 overflow-hidden">
        {(files || panel) && (
          <button
            aria-label="Dismiss panel"
            className="shade"
            onClick={() => {
              setPanel(undefined)
              setFiles(false)
            }}
          />
        )}
        {files && (
          <Files
            path={path}
            files={room.files}
            active={active}
            writable={editable}
            online={ready}
            select={choose}
            hide={() => setFiles(false)}
            refresh={refresh}
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <EditorPane
            ref={editor}
            roomId={id}
            userId={room.userId}
            file={active}
            writable={editable}
            sessionVersion={sessionVersion}
            onStatus={setStatus}
          />
          <Console
            key={active.id + active.language}
            file={active}
            code={() => editor.current?.read() ?? ''}
            live={live}
          />
        </div>
        {panel === 'people' && <People {...shared} />}
        {panel === 'chat' && <Chat {...shared} refresh={refresh} />}
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t px-4 py-2.5 text-xs text-muted-foreground">
        <i className={live ? 'online' : 'offline'} />
        <span role="status">{live ? 'Live' : status === 'Live' ? 'Reconnecting' : status}</span>
        <span className="flex items-center gap-1 border-l pl-2 capitalize">
          {!editable && <LockKeyhole size={12} />}
          {room.role}
        </span>
        {status === 'Reconnecting' && <span>Keep this tab open to sync edits.</span>}
        <span className="ml-auto font-mono md:hidden">{id}</span>
        <span className="ml-auto hidden md:inline">{languages[active.language]} · UTF-8 · LF</span>
      </footer>
    </main>
  )
}
