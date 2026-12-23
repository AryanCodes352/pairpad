import { useEffect, useState, type FormEvent } from 'react'
import { UserRound, ArrowUpRight } from 'lucide-react'
import type { Account } from '@pairpad/shared'
import { api, message } from '@/lib/api'
import { Button } from './ui/button'
import { Dialog, DialogTrigger, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'

export function AccountMenu({ compact = false }: { compact?: boolean }) {
  const [account, setAccount] = useState<Account | null>(null)
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<'login' | 'register' | 'profile'>('login')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    api<Account | null>('auth/me')
      .then((user) => {
        if (alive) {
          setAccount(user)
          setMode(user ? 'profile' : 'login')
        }
      })
      .catch((err) => {
        if (alive) setError(message(err))
      })
    return () => {
      alive = false
    }
  }, [])
  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    const body = event ? Object.fromEntries(new FormData(event.currentTarget)) : undefined
    setBusy(true)
    setError('')
    try {
      await api('auth/' + (event ? mode : 'logout'), 'POST', body)
      location.assign(event ? location.pathname : '/')
    } catch (err) {
      setError(message(err))
      setBusy(false)
    }
  }
  function switchMode() {
    setError('')
    setMode(mode === 'login' ? 'register' : 'login')
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) {
          setOpen(next)
          setError('')
          setMode(account ? 'profile' : 'login')
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="account-button max-sm:px-2"
          title={account?.name ?? 'Sign in'}
          aria-label={account ? 'Account' : 'Sign in'}
        >
          <UserRound />
          <span className={(compact ? 'max-lg:hidden' : 'max-sm:hidden') + ' max-w-40 truncate'}>
            {account?.name ?? 'Sign in'}
          </span>
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle className="mr-7 break-words">
          {mode === 'profile' ? account?.name : mode === 'login' ? 'Sign in' : 'Create account'}
        </DialogTitle>
        <DialogDescription className="mt-2 text-sm text-muted-foreground">
          {mode === 'profile'
            ? account?.guest
              ? 'Guest access lasts seven days in this browser. Register to keep your membership.'
              : 'Your account and recent rooms.'
            : mode === 'register'
              ? 'Choose a public username and a password with at least 15 characters.'
              : account?.guest
                ? 'Signing in replaces this guest session. Register instead to keep your guest rooms.'
                : 'Access your rooms from this device.'}
        </DialogDescription>
        {mode === 'profile' ? (
          <>
            {account?.guest && (
              <Button className="mt-5 w-full" size="sm" onClick={() => setMode('register')}>
                Create account
              </Button>
            )}
            <h3 className="mt-6 mb-2 text-sm font-semibold">Recent rooms</h3>
            <div className="max-h-56 overflow-auto">
              {account?.rooms.length ? (
                account.rooms.map((room) => (
                  <a
                    className="flex items-center gap-2 border-t py-3 text-sm hover:text-primary"
                    key={room.id}
                    href={'/room/' + room.id}
                  >
                    <span className="font-mono">{room.id}</span>
                    <span className="ml-auto text-muted-foreground">{room.role}</span>
                    <ArrowUpRight size={16} />
                  </a>
                ))
              ) : (
                <p className="text-sm text-muted-foreground">No rooms yet.</p>
              )}
            </div>
            {account?.guest ? (
              <Button
                variant="outline"
                size="sm"
                className="mt-5 w-full"
                onClick={() => setMode('login')}
              >
                Sign in
              </Button>
            ) : (
              <Button
                className="mt-5 w-full"
                variant="outline"
                disabled={busy}
                onClick={() => void submit()}
              >
                Sign out
              </Button>
            )}
          </>
        ) : (
          <form onSubmit={submit} className="mt-5 grid gap-4">
            <label className="field">
              Username
              <input
                required
                name="name"
                minLength={3}
                maxLength={24}
                autoComplete="username"
                spellCheck={false}
              />
            </label>
            <label className="field">
              Password
              <input
                required
                type="password"
                name="password"
                minLength={15}
                maxLength={256}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
            </label>
            <Button disabled={busy}>{mode === 'register' ? 'Create account' : 'Sign in'}</Button>
            <button
              type="button"
              className="text-sm text-primary"
              disabled={busy}
              onClick={switchMode}
            >
              {mode === 'login' ? 'Create account' : 'Sign in instead'}
            </button>
          </form>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm text-primary">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
