import type { commands, Exit } from '@yowasp/clang'
import { runtimeAsset } from './assets'
import type { Command, OutputBuffer } from './policy'
import { stream } from './streams'
import { runWasi } from './wasi'

export async function loadCpp() {
  const url = runtimeAsset('clang/bundle.js')
  const clang: { commands: typeof commands; Exit: typeof Exit } = await import(
    /* @vite-ignore */ url
  )
  return async (command: Command, output: OutputBuffer, executing: () => void) => {
    const diagnostics = stream(output, 'error')
    let wasm
    try {
      const files = await clang.commands['clang++'](
        [
          '-std=c++17',
          '-fno-color-diagnostics',
          '-Wl,--max-memory=67108864',
          'main.cpp',
          '-o',
          'program.wasm',
        ],
        { 'main.cpp': command.code },
        { stdout: diagnostics.bytes, stderr: diagnostics.bytes },
      )
      wasm = files?.['program.wasm']
    } catch (error) {
      if (!(error instanceof clang.Exit)) throw error
      output.add('error', 'C++ compilation failed.')
      return
    } finally {
      diagnostics.flush()
    }
    if (!(wasm instanceof Uint8Array))
      throw new Error('Clang did not produce a WebAssembly program.')
    executing()
    await runWasi(Uint8Array.from(wasm), ['program'], command.stdin, output)
  }
}
