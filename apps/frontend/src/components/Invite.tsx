import { useEffect, useState, type FormEvent } from 'react'
import { Check, Copy, UserPlus, Link2Off } from 'lucide-react'
import type { Invite } from '@pairpad/shared'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTrigger, DialogTitle } from './ui/dialog'
import { api, message } from '../lib/api'

export function InviteDialog({ path, online }: { path: string; online: boolean }) {
  const [open, setOpen] = useState(false)
  const [invites, setInvites] = useState<Invite[]>([])
  const [issued, setIssued] = useState<{ link: string; id: string }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const endpoint = path + '/invites'
  useEffect(() => {
    if (!open) return
    let active = true
    api<Invite[]>(endpoint)
      .then((list) => {
        if (active) setInvites(list)
      })
      .catch((err) => {
        if (active) setError(message(err))
      })
    return () => {
      active = false
    }
  }, [open, endpoint])
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    setCopied(false)
    try {
      const { token, ...invite } = await api<Invite & { token: string }>(endpoint, 'POST', {
        ...body,
        hours: Number(body.hours),
      })
      setIssued({ link: location.origin + location.pathname + '#invite=' + token, id: invite.id })
      setInvites((old) => [invite, ...old])
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }
  async function revoke(id: string) {
    setBusy(true)
    setError('')
    try {
      await api(endpoint + '/' + id, 'DELETE')
      setInvites((old) => old.filter((i) => i.id !== id))
      if (id === issued?.id) setIssued(undefined)
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) {
          setOpen(next)
          setIssued(undefined)
          setCopied(false)
          setError('')
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" className="max-sm:px-3" disabled={!online}>
          <UserPlus />
          Invite
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Invite a teammate</DialogTitle>
        <DialogDescription className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Each private link works once. Leave the username blank to let anyone with the link claim
          it.
        </DialogDescription>
        {issued ? (
          <div className="mt-5 space-y-3">
            <label className="field">
              Private invitation
              <input readOnly value={issued.link} onFocus={(e) => e.target.select()} />
            </label>
            <p className="text-xs text-muted-foreground">
              Copy this link now. It won’t be shown again.
            </p>
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(issued.link)
                    setCopied(true)
                  } catch {
                    setError('Select and copy the link above.')
                  }
                }}
              >
                {copied ? <Check /> : <Copy />}
                {copied ? 'Copied!' : 'Copy link'}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setIssued(undefined)}>
                Create another
              </Button>
            </div>
          </div>
        ) : (
          <form className="mt-5 grid gap-4" onSubmit={create}>
            <label className="field">
              Restrict to username (optional)
              <input
                name="recipient"
                autoComplete="off"
                maxLength={24}
                placeholder="Registered username"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="field">
                Access
                <select name="role">
                  <option value="viewer">Viewer</option>
                  <option value="editor">Editor</option>
                </select>
              </label>
              <label className="field">
                Expires in
                <select name="hours" defaultValue="24">
                  <option value="1">1 hour</option>
                  <option value="24">24 hours</option>
                  <option value="168">7 days</option>
                </select>
              </label>
            </div>
            <Button disabled={busy || !online}>Create invitation</Button>
          </form>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm text-primary">
            {error}
          </p>
        )}
        {invites.length > 0 && (
          <div className="mt-6">
            <h3 className="mb-2 font-semibold">Pending invitations</h3>
            <div className="max-h-48 overflow-auto">
              {invites.map((invite) => (
                <div key={invite.id} className="flex items-center gap-2 border-t py-3 text-sm">
                  <div className="mr-auto break-all">
                    {invite.recipient ?? 'Link holder'} · {invite.role}
                    <small className="block text-muted-foreground">
                      Expires {new Date(invite.expiresAt).toLocaleString()}
                    </small>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => revoke(invite.id)}
                    disabled={busy || !online}
                  >
                    <Link2Off /> Revoke
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
