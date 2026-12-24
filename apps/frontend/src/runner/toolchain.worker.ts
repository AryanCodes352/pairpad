import { loadCpp } from './cpp'
import { loadJava } from './java'
import { loadPython } from './python'
import { maxSource, maxStdin, OutputBuffer, type Command, type Response } from './policy'
import { OutputLimit } from './streams'

const toolchains = { cpp: loadCpp, java: loadJava, python: loadPython }
const send = (value: Response) => self.postMessage(value)
// Disposable per run. The page can terminate the worker even during synchronous compilation.
self.onmessage = async ({ data }: MessageEvent<Command>) => {
  self.onmessage = null
  const output = new OutputBuffer()
  try {
    if (
      data.interactive ||
      !Object.hasOwn(toolchains, data.language) ||
      typeof data.code !== 'string' ||
      data.code.length > maxSource ||
      typeof data.stdin !== 'string' ||
      data.stdin.length > maxStdin
    )
      throw new Error('Unsupported execution request.')
    const load = toolchains[data.language as keyof typeof toolchains]
    send({ phase: 'loading' })
    const execute = await load()
    send({ phase: 'compiling' })
    await execute(data, output, () => send({ phase: 'running' }))
  } catch (error) {
    if (!(error instanceof OutputLimit))
      output.add('error', error instanceof Error ? error.message : 'Browser runtime failed.')
  }
  if (output.exceeded)
    output.lines.push({ kind: 'error', text: 'Output limit reached. Console reset.' })
  send({ ready: false, reset: true, lines: output.lines })
}
send({ ready: true })
