import type { Language } from '@pairpad/shared'

export const maxCharacters = 8192
export const maxLines = 100
export const maxSource = 128 * 1024
export const maxStdin = 16 * 1024
export const timeout = 1500
export type Command = {
  language: Language
  code: string
  filename: string
  stdin: string
  interactive: boolean
}
export type Output = { kind: 'log' | 'error' | 'warn' | 'result' | 'command'; text: string }
export type Phase = 'loading' | 'compiling' | 'running'
export type Response =
  { ready: true } | { ready: false; lines: Output[]; reset: boolean } | { phase: Phase }
export class OutputBuffer {
  lines: Output[] = []
  remaining = maxCharacters
  exceeded = false
  add(kind: Output['kind'], text: string) {
    if (this.exceeded) return
    for (const part of text.split(/\r\n?|\n/, maxLines + 1)) {
      if (this.lines.length >= maxLines || this.remaining <= 0) {
        this.exceeded = true
        break
      }
      const value = part.slice(0, this.remaining)
      this.lines.push({ kind, text: value })
      this.remaining -= value.length
      if (value.length !== part.length) {
        this.exceeded = true
        break
      }
    }
  }
}
