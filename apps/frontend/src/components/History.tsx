import { useEffect, useState, type FormEvent } from 'react'
import { History, RotateCcw, BookmarkPlus } from 'lucide-react'
import type { Role, VersionInfo, Version } from '@pairpad/shared'
import { api, message } from '../lib/api'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTrigger, DialogTitle } from './ui/dialog'

export function HistoryDialog({ path, role, live }: { path: string; role: Role; live: boolean }) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<VersionInfo[]>([])
  const [snapshot, setSnapshot] = useState<Version>()
  const [index, setIndex] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const endpoint = path + '/versions'
  useEffect(() => {
    if (!open) return
    let active = true
    setBusy(true)
    api<VersionInfo[]>(endpoint)
      .then((list) => {
        if (active) {
          setItems(list)
          setMore(list.length === 30)
        }
      })
      .catch((err) => {
        if (active) setError(message(err))
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => {
      active = false
    }
  }, [endpoint, open])
  async function perform(fn: () => Promise<void>) {
    setError('')
    setBusy(true)
    try {
      await fn()
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    void perform(async () => {
      const item = await api<VersionInfo>(endpoint, 'POST', {
        label: new FormData(form).get('label'),
      })
      form.reset()
      setItems((previous) => [item, ...previous])
    })
  }
  function inspect(id: number) {
    void perform(async () => {
      const next = await api<Version>(endpoint + '/' + id)
      setIndex(0)
      setConfirm(false)
      setSnapshot(next)
    })
  }
  function restore() {
    if (!snapshot) return
    void perform(async () => {
      await api(endpoint + '/' + snapshot.id + '/restore', 'POST')
      setOpen(false)
    })
  }
  const file = snapshot?.files[index]
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) {
          setOpen(next)
          setError('')
          setSnapshot(undefined)
          setConfirm(false)
          setItems([])
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="icon" variant="ghost" title="Version history" aria-label="Version history">
          <History />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-4xl">
        <DialogTitle>Version history</DialogTitle>
        <DialogDescription className="mt-2 text-sm text-muted-foreground">
          Workspace snapshots include every file and language. Chat and access stay unchanged.
        </DialogDescription>
        {role !== 'viewer' && (
          <form onSubmit={save} className="mt-5 flex gap-2">
            <input
              aria-label="Version name"
              placeholder="Name this version"
              name="label"
              className="min-w-0 flex-1 rounded-lg border bg-background px-3 text-sm"
              required
              maxLength={80}
            />
            <Button size="sm" disabled={!live || busy}>
              <BookmarkPlus />
              Save version
            </Button>
          </form>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm text-primary">
            {error}
          </p>
        )}
        <div className="versions">
          <div className="version-list">
            {items.map((v) => (
              <button
                key={v.id}
                disabled={busy}
                aria-pressed={v.id === snapshot?.id}
                onClick={() => inspect(v.id)}
              >
                <strong>{v.label}</strong>
                <small>
                  #{v.id} · {v.author ?? 'Pairpad'}
                </small>
                <small>{new Date(v.createdAt).toLocaleString()}</small>
              </button>
            ))}
            {more && (
              <button
                disabled={busy}
                onClick={() =>
                  perform(async () => {
                    const previous = await api<VersionInfo[]>(
                      endpoint + '?before=' + items.at(-1)?.id,
                    )
                    setItems((old) => [...old, ...previous])
                    setMore(previous.length === 30)
                  })
                }
              >
                Load older versions
              </button>
            )}
          </div>
          {snapshot && file ? (
            <div className="version-preview">
              <select
                aria-label="Preview file"
                value={index}
                onChange={(e) => setIndex(Number(e.target.value))}
              >
                {snapshot.files.map((f, i) => (
                  <option key={f.name} value={i}>
                    {f.name} · {f.language}
                  </option>
                ))}
              </select>
              <pre aria-label="Snapshot contents">{file.code || 'Empty file'}</pre>
              {role === 'owner' && (
                <div className="border-t p-3">
                  {confirm ? (
                    <>
                      <p className="mb-2 text-sm">
                        Replace all files with version #{snapshot.id}? A backup will be saved first.
                        Unsynced edits may be lost.
                      </p>
                      <div className="flex gap-2">
                        <Button size="sm" onClick={restore} disabled={!live || busy}>
                          Confirm restore
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setConfirm(false)}>
                          Cancel
                        </Button>
                      </div>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setConfirm(true)}
                      disabled={!live || busy}
                    >
                      <RotateCcw />
                      Restore version
                    </Button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="grid place-items-center p-6 text-center text-sm text-muted-foreground">
              {busy ? 'Loading…' : 'Select a version to preview its files.'}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
