import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { restrictJavaRuntime } from './java-runtime.mjs'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../public/runtimes/', import.meta.url))
const javaSource =
  'https://raw.githubusercontent.com/petrpravda/teavm-compilation-example/c1a40116a32f6da23f6d0470da0026996fea41dc/public/vendor/teavm-javac/'
const java = {
  'compile-classlib-teavm.bin': 'ed29aa32e0aae831423a756b2e321a7f8326f81da747d7a87ec4763a9a24d6d9',
  'compiler.js': 'a60ce49a61985398c6b682f4e9dd388250d0de4ae99e54940902f6f9108b4bc8',
  'compiler.wasm-runtime.js': '4709a64b0b979090bb14999720576d614f13127932109ea3c9638154c04887cc',
  LICENSE: '50e6751797c50dedd75ef1b8a0d9e42f5f8472e9fbce91f34718e9f97b0c780a',
  'runtime-classlib-teavm.bin': 'e952dca904d368daf606f345264b2ce0d4e2173d1e35c96f1617a1df8b917fe5',
  'teavm-javac.js': '0301223337a325079d40b5399944a7b2ad4b31b998d664c27da2f93e8dd25946',
}
const pythonSource =
  'https://github.com/brettcannon/cpython-wasi-build/releases/download/v3.13.11/python-3.13.11-wasi_sdk-24.zip'
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function download(name, url, checksum) {
  const dest = join(root, name)
  const existing = await readFile(dest).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (existing && digest(existing) === checksum) return
  console.log('Preparing browser runtime asset ' + name)
  const response = await fetch(url, { signal: AbortSignal.timeout(120000) })
  if (!response.ok)
    throw new Error('Runtime download failed for ' + name + ' (' + response.status + ').')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (digest(bytes) !== checksum) throw new Error('Runtime checksum mismatch for ' + name + '.')
  const temporary = dest + '.' + process.pid + '.tmp'
  try {
    await writeFile(temporary, bytes)
    await rename(temporary, dest)
  } finally {
    await rm(temporary, { force: true })
  }
}

for (const directory of ['java', 'python', 'clang'])
  await mkdir(join(root, directory), { recursive: true })
const clang = dirname(require.resolve('@yowasp/clang'))
for (const name of [
  'bundle.js',
  'llvm.core.wasm',
  'llvm.core2.wasm',
  'llvm.core3.wasm',
  'llvm.core4.wasm',
  'llvm-resources.tar',
])
  await copyFile(join(clang, name), join(root, 'clang', name))
await Promise.all([
  ...Object.entries(java).map(([name, hash]) => download('java/' + name, javaSource + name, hash)),
  download(
    'python/runtime.zip',
    pythonSource,
    'e99a617738ade87cd263aa46cace7173faa91b5de994499c83e49d132c40bb77',
  ),
])
const javaRuntime = await readFile(join(root, 'java/compiler.wasm-runtime.js'), 'utf8')
await writeFile(join(root, 'java/console.wasm-runtime.js'), restrictJavaRuntime(javaRuntime))
