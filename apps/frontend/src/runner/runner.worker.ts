import variant from '@jitl/quickjs-singlefile-mjs-release-sync'
import { newQuickJSWASMModuleFromVariant, type QuickJSHandle } from 'quickjs-emscripten-core'
import { transform } from 'sucrase'
import {
  OutputBuffer,
  maxSource,
  maxCharacters,
  maxStdin,
  timeout,
  type Command,
  type Response,
} from './policy'

// The guest runs in a separate WebAssembly heap. No module loader, DOM, credentials,
// worker messaging, timers, browser objects or network functions are exposed to it.
const send = (value: Response) => self.postMessage(value)
async function start() {
  const wasm = await newQuickJSWASMModuleFromVariant(variant)
  const vm = wasm.newContext()
  vm.runtime.setMemoryLimit(16 * 1024 * 1024)
  vm.runtime.setMaxStackSize(512 * 1024)
  let deadline = Infinity
  let output = new OutputBuffer()
  let input: string[] = []
  let nextLine = 0
  const readLine = vm.newFunction('readline', () => {
    const line = input[nextLine++]
    return line === undefined ? vm.null : vm.newString(line)
  })
  vm.setProp(vm.global, 'readline', readLine)
  readLine.dispose()
  const expired = () => performance.now() >= deadline
  vm.runtime.setInterruptHandler(() => expired() || output.exceeded)
  const consoleObject = vm.newObject()
  const format = vm.unwrapResult(
    vm.evalCode(`(value)=>{
    if(typeof value==='string') return value;
    if(value instanceof Error) return String(value);
    try {return JSON.stringify(value) ?? String(value)} catch {return String(value)}
 }`),
  )
  function display(value: QuickJSHandle) {
    const result = vm.callFunction(format, vm.undefined, value)
    if (result.error) {
      result.error.dispose()
      return '[unprintable]'
    }
    try {
      return vm.getString(result.value).slice(0, maxCharacters + 1)
    } finally {
      result.value.dispose()
    }
  }
  for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) {
    const fn = vm.newFunction(level, (...args) => {
      if (output.exceeded) return
      let line = ''
      for (const value of args) {
        line += (line ? ' ' : '') + display(value)
        if (line.length > maxCharacters) break
      }
      output.add(level === 'warn' || level === 'error' ? level : 'log', line)
    })
    vm.setProp(consoleObject, level, fn)
    fn.dispose()
  }
  vm.setProp(vm.global, 'console', consoleObject)
  consoleObject.dispose()
  self.onmessage = ({ data }: MessageEvent<Command>) => {
    output = new OutputBuffer()
    deadline = performance.now() + timeout
    let reset = false
    try {
      if (
        typeof data.code !== 'string' ||
        data.code.length > maxSource ||
        typeof data.stdin !== 'string' ||
        data.stdin.length > maxStdin ||
        !['typescript', 'javascript'].includes(data.language)
      )
        throw new Error('Unsupported input.')
      input = data.stdin ? data.stdin.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n') : []
      nextLine = 0
      const code =
        data.language === 'typescript'
          ? transform(data.code, { transforms: ['typescript'], disableESTransforms: true }).code
          : data.code
      const result = vm.evalCode(code, 'pairpad.js', { type: 'global' })
      if (result.error) {
        if (!expired() && !output.exceeded) output.add('error', display(result.error))
        result.error.dispose()
      } else {
        if (data.interactive && vm.typeof(result.value) !== 'undefined')
          output.add('result', display(result.value))
        result.value.dispose()
        while (vm.runtime.hasPendingJob() && !expired() && !output.exceeded) {
          const jobs = vm.runtime.executePendingJobs(32)
          if (jobs.error) {
            output.add('error', display(jobs.error))
            jobs.error.dispose()
            break
          }
        }
      }
    } catch (err) {
      output.add('error', err instanceof Error ? err.message : 'Runtime error.')
      reset = true
    }
    if (output.exceeded || expired()) {
      reset = true
      output.lines.push({
        kind: 'error',
        text: output.exceeded
          ? 'Output limit reached. Console reset.'
          : 'Execution timed out. Console reset.',
      })
    }
    send({ ready: false, lines: output.lines, reset })
  }
  send({ ready: true })
}
void start().catch(() =>
  send({
    ready: false,
    lines: [{ kind: 'error', text: 'Could not initialize the isolated runtime.' }],
    reset: true,
  }),
)
