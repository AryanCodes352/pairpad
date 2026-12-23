import { useEffect, useState, type FormEvent } from 'react'
import {
  BookOpen,
  CodeXml,
  LogIn,
  Moon,
  MousePointer2,
  Plus,
  Sun,
  Zap,
  LoaderCircle,
} from 'lucide-react'
import { parseRoom, inviteToken } from '@pairpad/shared'
import { Brand } from './components/Brand'
import { AccountMenu } from './components/AccountMenu'
import { Button } from './components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogTrigger,
  DialogDescription,
  DialogTitle,
} from './components/ui/dialog'
import { Preview } from './components/Preview'
import { requestRoom } from './lib/api'

function Help() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">
          <BookOpen /> How it works
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>How it works</DialogTitle>
        <DialogDescription className="mt-2 text-muted-foreground">
          Pair up in three steps. No account needed.
        </DialogDescription>
        <ol className="mt-6 space-y-5">
          {[
            ['Create a room', 'Open a fresh TypeScript editor with Create Room.'],
            [
              'Invite a teammate',
              'Use Invite to create a private, single-use link. Choose viewer or editor access and an expiry.',
            ],
            [
              'Start typing',
              'Edit files and chat in real time. Register from your guest profile to keep your rooms across devices.',
            ],
          ].map(([title, body], index) => (
            <li key={title} className="flex gap-4">
              <span className="font-mono text-primary">0{index + 1}</span>
              <div>
                <strong>{title}</strong>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{body}</p>
              </div>
            </li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  )
}

function RoomActions() {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState(
    location.pathname === '/' ? '' : 'Invalid invite link. Enter a room code to join.',
  )
  async function enter(id?: string, token?: string) {
    setBusy(true)
    setError('')
    try {
      const room = await requestRoom(id, token)
      location.assign('/room/' + room.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Please try again.')
      setBusy(false)
    }
  }
  function join(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const input = String(new FormData(e.currentTarget).get('code'))
    const id = parseRoom(input)
    if (!id) {
      setError('Enter a valid code like abcd-efgh-jkmn or a room link.')
      return
    }
    void enter(id, inviteToken(input))
  }
  return (
    <>
      <div className="actions flex gap-3.5">
        <Button onClick={() => void enter()} disabled={busy}>
          {busy && !open ? <LoaderCircle className="animate-spin" /> : <Plus strokeWidth={2.4} />}
          Create Room
        </Button>
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (!busy) {
              setOpen(next)
              setError('')
            }
          }}
        >
          <DialogTrigger asChild>
            <Button variant="outline" disabled={busy}>
              <LogIn />
              Join Room
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogTitle>Join Room</DialogTitle>
            <DialogDescription className="mt-2 text-sm text-muted-foreground">
              Paste a private invitation or enter a room code to return as an existing member.
            </DialogDescription>
            <form onSubmit={join} className="mt-6 grid gap-3">
              <label htmlFor="code" className="text-sm font-medium">
                Room code or link
              </label>
              <input
                id="code"
                name="code"
                autoComplete="off"
                spellCheck={false}
                required
                placeholder="abcd-efgh-jkmn"
                onChange={() => setError('')}
                className="w-full rounded-lg border bg-background p-3 font-mono text-sm"
              />
              {error && (
                <p role="alert" className="text-sm text-primary">
                  {error}
                </p>
              )}
              <Button className="mt-3" disabled={busy}>
                {busy ? <LoaderCircle className="animate-spin" /> : <LogIn />}Join Room
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </div>
      {error && !open && (
        <p role="alert" className="mt-4 text-sm text-primary">
          {error}
        </p>
      )}
    </>
  )
}

function Status() {
  const [online, setOnline] = useState<boolean>()
  useEffect(() => {
    let active = true
    async function check() {
      try {
        const res = await fetch('/api/health', { signal: AbortSignal.timeout(18000) })
        const ok = res.ok && (await res.json()).status === 'ok'
        if (active) setOnline(ok)
      } catch {
        if (active) setOnline(false)
      }
    }
    void check()
    // Idle landing tabs should let the web service and database sleep.
    const onVisible = () => {
      if (!document.hidden) void check()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return (
    <span className="flex items-center gap-2">
      <i className={online ? 'online' : online === false ? 'offline' : 'checking'} />
      {online === undefined
        ? 'Checking status'
        : online
          ? 'All systems online'
          : 'Service unavailable'}
    </span>
  )
}

const features = [
  { Icon: Zap, title: 'Instant rooms', body: 'Start a session in one click.' },
  { Icon: MousePointer2, title: 'Live cursors', body: 'See who’s editing, as they type.' },
  { Icon: CodeXml, title: 'Monaco Editor', body: 'The editor that powers VS Code.' },
]

export function Landing() {
  const [dark, setDark] = useState(document.documentElement.classList.contains('dark'))
  function toggle() {
    document.documentElement.classList.toggle('dark', !dark)
    localStorage.setItem('pairpad-theme', dark ? 'light' : 'dark')
    setDark(!dark)
  }
  return (
    <div className="landing">
      <header className="frame flex items-center justify-between">
        <Brand />
        <nav className="flex items-center gap-2">
          <Help />
          <AccountMenu />
          <span className="mx-1 h-5 w-px bg-border" />
          <Button
            size="icon"
            variant="ghost"
            aria-label={dark ? 'Use light theme' : 'Use dark theme'}
            onClick={toggle}
          >
            {dark ? <Sun /> : <Moon />}
          </Button>
        </nav>
      </header>
      <main className="frame">
        <section className="hero">
          <div className="intro">
            <h1>
              Code together.
              <br />
              <span>In real time.</span>
            </h1>
            <p>
              A shared code editor for pair programming, interviews, and quick debugging sessions.
            </p>
            <RoomActions />
            <small>
              Free to use <span>·</span> No sign-up required
            </small>
          </div>
          <Preview />
        </section>
        <section className="features" aria-label="Editor features">
          {features.map(({ Icon, title, body }) => (
            <article key={title}>
              <div className="feature-icon">
                <Icon size={23} />
              </div>
              <div>
                <h2>{title}</h2>
                <p>{body}</p>
              </div>
            </article>
          ))}
        </section>
      </main>
      <footer className="frame flex items-center justify-between">
        <span>© {new Date().getFullYear()} Pairpad</span>
        <Status />
      </footer>
    </div>
  )
}
