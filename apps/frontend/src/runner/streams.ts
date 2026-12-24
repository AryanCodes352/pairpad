import { maxCharacters, type OutputBuffer } from './policy'

export class OutputLimit extends Error {}

export function stream(output: OutputBuffer, kind: 'log' | 'error') {
  const decoder = new TextDecoder()
  let pending = ''

  function write(chunk: string) {
    pending += chunk.slice(0, maxCharacters + 1)
    const lines = pending.split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) output.add(kind, line.replace(/\r$/, ''))
    if (pending.length > output.remaining) output.add(kind, pending)
    if (output.exceeded) {
      pending = ''
      throw new OutputLimit()
    }
  }

  return {
    write,
    bytes(chunk: Uint8Array | null) {
      write(chunk ? decoder.decode(chunk, { stream: true }) : decoder.decode())
    },
    flush() {
      write(decoder.decode())
      if (pending) output.add(kind, pending)
      pending = ''
    },
  }
}
