import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { access } from 'node:fs/promises'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { origin, root } from './env.js'
import { checkDatabasePair } from './policy.js'
import { openConfiguredDatabase, port } from './config.js'
import { createApp } from './server.js'

async function start() {
  if (origin) {
    checkDatabasePair(process.env)
    await access(resolve(root, 'apps/frontend/dist/index.html'))
    console.log('Checking PostgreSQL migrations.')
    // Free web services run migrations at startup. Keep CLI diagnostics out of public logs.
    const cli = createRequire(import.meta.url).resolve('prisma/build/index.js')
    const migration = spawnSync(process.execPath, [cli, 'migrate', 'deploy'], {
      cwd: resolve(root, 'apps/backend'),
      stdio: 'pipe',
      timeout: 120000,
    })
    if (migration.status !== 0) {
      const code = migration.stderr?.toString().match(/\bP\d{4}\b/)?.[0]
      console.error('Migration failed.', code ?? 'Check DIRECT_URL and migration status.')
      process.exit(1)
    }
    delete process.env.DIRECT_URL
    console.log('PostgreSQL migrations ready.')
  }
  const database = await openConfiguredDatabase()
  const app = createApp(database.db)
  app.server.listen(port, origin && process.env.HOST !== '127.0.0.1' ? '0.0.0.0' : '127.0.0.1')
  await once(app.server, 'listening')
  console.log('Pairpad API listening on', origin ?? 'http://127.0.0.1:' + port)
  let stopping = false
  async function shutdown() {
    if (stopping) return
    stopping = true
    try {
      await app.close()
      await database.close()
    } catch {
      console.error('Failed to flush workspace state during shutdown.')
      process.exit(1)
    }
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
  // Also drain on shutdown requests from a local parent process (Windows has no SIGTERM).
  if (process.send)
    process.once('message', (message) => {
      if (message === 'shutdown') {
        process.disconnect()
        void shutdown()
      }
    })
}

start().catch(() => {
  console.error('Pairpad startup failed. Check PORT, build output and PostgreSQL configuration.')
  process.exit(1)
})
