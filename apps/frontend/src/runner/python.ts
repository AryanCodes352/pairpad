import { Directory, File, PreopenDirectory, type Inode } from '@bjorn3/browser_wasi_shim'
import { unzipSync } from 'fflate'
import { runtimeBytes } from './assets'
import type { Command, OutputBuffer } from './policy'
import { runWasi } from './wasi'

export async function loadPython() {
  const archive = unzipSync(await runtimeBytes('python/runtime.zip'))
  const binary = archive['python.wasm']
  if (!binary) throw new Error('The CPython archive does not include the runtime binary.')
  const library = new Directory([])
  for (const [name, bytes] of Object.entries(archive)) {
    if (!name.startsWith('lib/') || name.endsWith('/')) continue
    const parts = name.slice(4).split('/')
    let directory = library
    for (const segment of parts.slice(0, -1)) {
      const existing = directory.contents.get(segment)
      if (existing instanceof Directory) directory = existing
      else {
        const child = new Directory([])
        directory.contents.set(segment, child)
        directory = child
      }
    }
    directory.contents.set(parts.at(-1)!, new File(bytes, { readonly: true }))
  }
  return async (command: Command, output: OutputBuffer, executing: () => void) => {
    const mount = new PreopenDirectory(
      '/',
      new Map<string, Inode>([
        ['lib', library],
        ['main.py', new File(new TextEncoder().encode(command.code), { readonly: true })],
      ]),
    )
    executing()
    await runWasi(
      Uint8Array.from(binary),
      ['python', '-B', '-s', '/main.py'],
      command.stdin,
      output,
      [mount],
      ['PYTHONHOME=/'],
    )
  }
}
