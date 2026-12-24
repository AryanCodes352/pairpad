import { ConsoleStdout, File, OpenFile, WASI, type Fd } from '@bjorn3/browser_wasi_shim'
import type { OutputBuffer } from './policy'
import { stream } from './streams'

export async function runWasi(
  binary: Uint8Array<ArrayBuffer>,
  argv: string[],
  stdin: string,
  output: OutputBuffer,
  mounts: Fd[] = [],
  env: string[] = [],
) {
  const stdout = stream(output, 'log')
  const stderr = stream(output, 'error')
  const wasi = new WASI(argv, env, [
    new OpenFile(new File(new TextEncoder().encode(stdin), { readonly: true })),
    new ConsoleStdout(stdout.bytes),
    new ConsoleStdout(stderr.bytes),
    ...mounts,
  ])
  const module = await WebAssembly.compile(binary)
  // Guests receive only this WASI interface and the descriptors above.
  const instance = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: wasi.wasiImport,
  })
  const exports = instance.exports
  if (!(exports.memory instanceof WebAssembly.Memory) || typeof exports._start !== 'function')
    throw new Error('The compiled program has no WASI entry point.')
  try {
    const status = wasi.start({
      exports: { memory: exports.memory, _start: exports._start as () => void },
    })
    if (status !== 0) output.add('error', 'Program exited with status ' + status + '.')
  } finally {
    stdout.flush()
    stderr.flush()
  }
}
