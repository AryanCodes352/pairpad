import { useState, type FormEvent } from 'react'
import { FilePlus2, Pencil, Trash2, X } from 'lucide-react'
import { languages, inferLanguage, extensions, type Language, type Source } from '@pairpad/shared'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from './ui/dialog'
import { api, message } from '../lib/api'

export function LanguageSelect({
  value,
  onChange,
  disabled = false,
}: {
  value: Language
  onChange: (l: Language) => void
  disabled?: boolean
}) {
  return (
    <select
      className="language"
      aria-label="Language"
      disabled={disabled}
      value={value}
      onChange={(e) => onChange(e.target.value as Language)}
    >
      {Object.entries(languages).map(([key, label]) => (
        <option value={key} key={key}>
          {label}
        </option>
      ))}
    </select>
  )
}
export function FileIcon({ language }: { language: Language }) {
  return (
    <span className={'file-icon ' + language}>
      {language === 'cpp' ? 'C++' : extensions[language].toUpperCase()}
    </span>
  )
}

interface Props {
  path: string
  files: Source[]
  active: Source
  writable: boolean
  online: boolean
  select: (id: string) => void
  hide: () => void
  refresh: () => Promise<void>
}
export function Files({ path, files, active, writable, online, select, hide, refresh }: Props) {
  const [action, setAction] = useState<'New file' | 'Rename file' | 'Delete file'>()
  const [target, setTarget] = useState<Source>()
  const [name, setName] = useState('')
  const [lang, setLang] = useState<Language>('typescript')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function show(kind: typeof action, file?: Source) {
    setTarget(file)
    setName(file?.name ?? '')
    setLang(file?.language ?? active.language)
    setError('')
    setAction(kind)
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const endpoint = path + '/files' + (target ? '/' + target.id : '')
      if (action === 'Delete file') await api(endpoint, 'DELETE')
      else {
        const saved = await api<Source>(endpoint, target ? 'PATCH' : 'POST', {
          name: name.trim(),
          language: lang,
        })
        if (!target || target.id === active.id) select(saved.id)
      }
      setAction(undefined)
      await refresh()
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <aside className="side-panel explorer" aria-label="Files">
      <div className="panel-heading">
        Files <span className="mr-auto text-muted-foreground">{files.length}</span>
        {writable && (
          <button
            title="New file"
            aria-label="New file"
            disabled={!online}
            onClick={() => show('New file')}
          >
            <FilePlus2 />
          </button>
        )}
        <button aria-label="Close files" onClick={hide}>
          <X />
        </button>
      </div>
      <div className="min-h-0 overflow-auto p-2">
        {files.map((f) => (
          <div key={f.id} className={'file-row ' + (active.id === f.id ? 'chosen' : '')}>
            <button
              aria-current={active.id === f.id ? 'page' : undefined}
              className="flex min-w-0 flex-1 items-center gap-2 py-3 text-left"
              title={f.name}
              disabled={!online}
              onClick={() => select(f.id)}
            >
              <FileIcon language={f.language} />
              <span className="truncate">{f.name}</span>
            </button>
            {writable && (
              <>
                <button
                  disabled={!online}
                  title="Rename"
                  aria-label={'Rename ' + f.name}
                  onClick={() => show('Rename file', f)}
                >
                  <Pencil />
                </button>
                <button
                  disabled={!online || files.length === 1}
                  title="Delete"
                  aria-label={'Delete ' + f.name}
                  onClick={() => show('Delete file', f)}
                >
                  <Trash2 />
                </button>
              </>
            )}
          </div>
        ))}
      </div>
      <Dialog
        open={!!action}
        onOpenChange={(next) => {
          if (!next && !busy) setAction(undefined)
        }}
      >
        <DialogContent>
          <DialogTitle>{action}</DialogTitle>
          <DialogDescription className="mt-2 text-sm break-words text-muted-foreground">
            {action === 'Delete file'
              ? 'Delete ' + target?.name + ' for everyone? This cannot be undone.'
              : 'Changes apply to everyone in this room.'}
          </DialogDescription>
          <form onSubmit={submit} className="mt-5 grid gap-4">
            {action !== 'Delete file' && (
              <>
                <label className="field">
                  File name
                  <input
                    placeholder="main.py"
                    required
                    minLength={2}
                    maxLength={80}
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value)
                      setLang(inferLanguage(e.target.value) ?? lang)
                    }}
                  />
                </label>
                <label className="field">
                  Language
                  <LanguageSelect value={lang} onChange={setLang} />
                </label>
              </>
            )}
            {error && (
              <p role="alert" className="text-sm text-primary">
                {error}
              </p>
            )}
            <Button disabled={busy || !online || !writable}>
              {action === 'New file' ? 'Create file' : action}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </aside>
  )
}
