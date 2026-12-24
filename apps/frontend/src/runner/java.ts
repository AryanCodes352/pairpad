import { runtimeAsset, runtimeBytes } from './assets'
import type { Command, OutputBuffer } from './policy'
import { stream } from './streams'

interface Diagnostic {
  severity: string
  fileName: string | null
  lineNumber: number
  message: string
}
interface JavaCompiler {
  addSource(name: string, text: string): void
  onDiagnostic(listener: (diagnostic: Diagnostic) => void): { dispose(): void }
  compile(): boolean
  findMainClasses(): string[]
  emitWasm(options: { mainClass: string; optimization: 'simple' }): {
    ok: boolean
    bytes?: Uint8Array
  }
}
interface JavaRuntime {
  createCompiler(options: {
    backend: 'js'
    compilerJs: string
    javacClasslib: ArrayBuffer
    runtimeClasslib: ArrayBuffer
  }): Promise<JavaCompiler>
  createJavaProgram(
    bytes: Uint8Array,
    options: {
      fs: false
      wasmRuntimeUrl: string
      stdio: { stdin: string; stdout(text: string): void; stderr(text: string): void }
      wasmRuntimeOptions: { memory: { maxSize: number } }
    },
  ): Promise<{ execute(): Promise<void> }>
}

const imports = new Set([
  'teavm',
  'teavmConsole',
  'teavmDate',
  'teavmMath',
  'teavmMemory',
  'teavmAsync',
  'wasm:js-string',
  'wasm:js-string-constants',
])
const javaBootstrap = new Set([
  'createFunction1',
  'callFunction1',
  'createClass',
  'getProperty',
  'defineFunction',
  'defineStaticMethod',
  'unwrapInt',
  'wrapInt',
  'isPrimitive',
  'wrapObject',
  'javaObjectToJS',
  'unwrapJavaObject',
  'isUndefined',
  'stringBuiltinsSupported',
])

export async function loadJava() {
  const url = runtimeAsset('java/teavm-javac.js')
  const [runtime, javac, classlib] = await Promise.all([
    import(/* @vite-ignore */ url) as Promise<JavaRuntime>,
    runtimeBytes('java/compile-classlib-teavm.bin'),
    runtimeBytes('java/runtime-classlib-teavm.bin'),
  ])
  const compiler = await runtime.createCompiler({
    backend: 'js',
    compilerJs: runtimeAsset('java/compiler.js'),
    javacClasslib: javac.buffer,
    runtimeClasslib: classlib.buffer,
  })
  return async (command: Command, output: OutputBuffer, executing: () => void) => {
    if (!/^[a-zA-Z_$][a-zA-Z\d_$]*\.java$/.test(command.filename))
      throw new Error('Use a Java filename such as Main.java that matches your public class.')
    compiler.addSource(command.filename, command.code)
    const subscription = compiler.onDiagnostic((diagnostic) => {
      const location =
        diagnostic.lineNumber > 0 ? command.filename + ':' + diagnostic.lineNumber + ': ' : ''
      output.add(diagnostic.severity === 'error' ? 'error' : 'warn', location + diagnostic.message)
    })
    try {
      if (!compiler.compile()) {
        output.add('error', 'Java compilation failed.')
        return
      }
      const mainClasses = compiler.findMainClasses()
      if (mainClasses.length !== 1)
        throw new Error(
          'The Java file must declare exactly one public static void main(String[] args).',
        )
      const result = compiler.emitWasm({ mainClass: mainClasses[0]!, optimization: 'simple' })
      if (!result.ok || !result.bytes) {
        output.add('error', 'Java WebAssembly generation failed.')
        return
      }
      // The general TeaVM loader also supports host object interop. Never grant it to submitted code.
      const module = await WebAssembly.compile(Uint8Array.from(result.bytes))
      const unsupported = WebAssembly.Module.imports(module).find(
        (item) =>
          !imports.has(item.module) &&
          !(item.module === 'env' && item.name === 'memory' && item.kind === 'memory') &&
          !(item.module === 'teavmJso' && javaBootstrap.has(item.name) && item.kind === 'function'),
      )
      if (unsupported)
        throw new Error(
          'Java requires an unavailable browser capability: ' + unsupported.module + '.',
        )
      const stdout = stream(output, 'log')
      const stderr = stream(output, 'error')
      executing()
      try {
        const program = await runtime.createJavaProgram(result.bytes, {
          fs: false,
          wasmRuntimeUrl: runtimeAsset('java/console.wasm-runtime.js'),
          stdio: { stdin: command.stdin, stdout: stdout.write, stderr: stderr.write },
          wasmRuntimeOptions: { memory: { maxSize: 64 * 1024 * 1024 } },
        })
        await program.execute()
      } finally {
        stdout.flush()
        stderr.flush()
      }
    } finally {
      subscription.dispose()
    }
  }
}
