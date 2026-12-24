import { useEffect, useRef, useState } from 'react'
import { Play, Square, Terminal, Trash2, RotateCcw, X, ShieldCheck } from 'lucide-react'
import type { Source } from '@pairpad/shared'
import { languages } from '@pairpad/shared'
import { Button } from './ui/button'
import {
  maxSource,
  maxStdin,
  timeout,
  maxLines,
  maxCharacters,
  type Command,
  type Response,
  type Output,
} from '../runner/policy'

type Runtime = { worker: Worker; ready: boolean; timer?: number }
export function Console({ file, code, live }: { file: Source; code: () => string; live: boolean }) {
  const [open, setOpen] = useState(false)
  const [running, setRunning] = useState(false)
  const [input, setInput] = useState('')
  const [stdin, setStdin] = useState('')
  const [phase, setPhase] = useState('')
  const [lines, setLines] = useState<Output[]>([])
  const active = useRef<Runtime | null>(null)
  const end = useRef<HTMLDivElement>(null)
  const commands = useRef<string[]>([])
  const cursor = useRef(0)
  const repl = file.language === 'typescript' || file.language === 'javascript'
  function destroy() {
    const current = active.current
    active.current = null
    if (current) {
      clearTimeout(current.timer)
      current.worker.terminate()
    }
  }
  useEffect(() => destroy, [])
  useEffect(() => {
    if (open) end.current?.scrollIntoView({ block: 'nearest' })
  }, [lines, open])
  function append(...newLines: Output[]) {
    setLines((previous) => {
      const all = previous.concat(newLines).slice(-300)
      let total = 0
      for (let i = all.length - 1; i >= 0; i--) {
        total += all[i]!.text.length
        if (total > 32768) return all.slice(i + 1)
      }
      return all
    })
  }
  function stop(text = 'Stopped. Console reset.') {
    destroy()
    setRunning(false)
    append({ kind: 'warn', text })
  }
  function evaluate(source: string, interactive: boolean) {
    const language = file.language
    if (running || (interactive && !repl)) return
    setOpen(true)
    if (source.length > maxSource) {
      append({ kind: 'error', text: 'Source exceeds the 131,072-character limit.' })
      return
    }
    if (!interactive) {
      destroy()
      setLines([])
    }
    append({ kind: 'command', text: interactive ? '› ' + source : 'Run ' + file.name })
    setRunning(true)
    setPhase('Starting runtime…')
    try {
      const session = active.current ?? {
        worker: repl
          ? new Worker(new URL('../runner/runner.worker.ts', import.meta.url), { type: 'module' })
          : new Worker(new URL('../runner/toolchain.worker.ts', import.meta.url), {
              type: 'module',
            }),
        ready: false,
      }
      active.current = session
      const run = () => {
        clearTimeout(session.timer)
        session.timer = window.setTimeout(
          () => stop(repl ? 'Execution timed out. Console reset.' : 'Runtime startup timed out.'),
          repl ? timeout + 500 : 100000,
        )
        session.worker.postMessage({
          language,
          code: source,
          filename: file.name,
          stdin,
          interactive,
        } satisfies Command)
      }
      session.worker.onerror = (e) => {
        e.preventDefault()
        if (active.current === session) stop('Runtime failed. Console reset.')
      }
      session.worker.onmessage = ({ data }: MessageEvent<Response>) => {
        if (active.current !== session) return
        if ('phase' in data) {
          clearTimeout(session.timer)
          const stage = {
            loading: 'Loading browser runtime…',
            compiling: 'Preparing program…',
            running: 'Running…',
          }[data.phase]
          setPhase(stage)
          const limit = { loading: 100000, compiling: 45000, running: 4000 }[data.phase]
          const message = {
            loading: 'Runtime loading timed out.',
            compiling: 'Compilation timed out.',
            running: 'Execution timed out.',
          }[data.phase]
          session.timer = window.setTimeout(() => stop(message + ' Console reset.'), limit)
          return
        }
        if (data.ready) {
          session.ready = true
          run()
          return
        }
        clearTimeout(session.timer)
        setRunning(false)
        if (data.reset) destroy()
        append(
          ...data.lines
            .slice(0, maxLines + 1)
            .map((line) => ({ ...line, text: line.text.slice(0, maxCharacters) })),
        )
        if (!data.lines.length)
          append({ kind: 'result', text: interactive ? 'undefined' : 'Finished without output.' })
      }
      if (session.ready) run()
      else session.timer = window.setTimeout(() => stop('Runtime startup timed out.'), 10000)
    } catch {
      stop('Could not start the isolated runtime.')
    }
  }
  return (
    <section className="console-panel" aria-label="Execution">
      <div className="console-toolbar">
        <button
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="inline-flex items-center gap-2 font-medium"
        >
          <Terminal size={16} />
          Console
        </button>
        <>
          <span className="sandbox-badge">
            <ShieldCheck size={14} />
            Isolated · No network
          </span>
          {open && (
            <>
              <button title="Clear output" aria-label="Clear output" onClick={() => setLines([])}>
                <Trash2 size={15} />
              </button>
              <button
                title="Reset console"
                aria-label="Reset console"
                onClick={() => {
                  destroy()
                  setRunning(false)
                  setLines([])
                  setInput('')
                }}
              >
                <RotateCcw size={15} />
              </button>
            </>
          )}
          {running ? (
            <Button size="sm" className="run" onClick={() => stop()}>
              <Square /> Stop
            </Button>
          ) : (
            <Button
              size="sm"
              className="run"
              disabled={!live}
              onClick={() => evaluate(code(), false)}
            >
              <Play />
              Run
            </Button>
          )}
        </>
        {open && (
          <button aria-label="Close console" onClick={() => setOpen(false)}>
            <X size={16} />
          </button>
        )}
      </div>
      {open && (
        <div className="console-body">
          <div role="log" aria-label="Console output" className="console-output">
            {!lines.length && (
              <span className="text-muted-foreground">
                {repl
                  ? 'Run the open file or enter a ' +
                    languages[file.language] +
                    ' expression below.'
                  : 'Run this file in your browser. Enter any standard input below before running.'}
              </span>
            )}
            {lines.map((l, i) => (
              <div key={i} className={'out-' + l.kind}>
                {l.text || ' '}
              </div>
            ))}
            <div ref={end} />
          </div>
          {running && (
            <div role="status" className="px-4 text-xs text-muted-foreground">
              {phase}
            </div>
          )}
          <label className="flex items-start gap-3 border-t px-4 py-2 text-xs text-muted-foreground">
            <span className="pt-1">Stdin</span>
            <textarea
              aria-label="Standard input"
              className="min-w-0 flex-1 resize-y rounded border bg-background px-2 py-1 text-foreground"
              rows={2}
              placeholder="Optional input for the next run"
              spellCheck={false}
              maxLength={maxStdin}
              value={stdin}
              onChange={(event) => setStdin(event.target.value)}
            />
          </label>
          {repl && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (!input.trim() || running) return
                commands.current = [...commands.current, input].slice(-40)
                cursor.current = commands.current.length
                evaluate(input, true)
                setInput('')
              }}
            >
              <span>›</span>
              <input
                aria-label="Console input"
                autoComplete="off"
                spellCheck={false}
                maxLength={2048}
                placeholder="Enter an expression"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                    e.preventDefault()
                    cursor.current = Math.max(
                      0,
                      Math.min(
                        commands.current.length,
                        cursor.current + (e.key === 'ArrowUp' ? -1 : 1),
                      ),
                    )
                    setInput(commands.current[cursor.current] ?? '')
                  }
                }}
              />
              <button disabled={running || !input.trim()}>Enter ↵</button>
            </form>
          )}
        </div>
      )}
    </section>
  )
}
