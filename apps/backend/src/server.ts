import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { origin, root } from './env.js'
import express from 'express'
import type { Database } from './database.js'
import { attachSync } from './sync.js'
import { accounts } from './accounts.js'
import { rooms } from './rooms.js'
import { history } from './versions.js'
import { HttpError, secureRequest, sameOrigin, serialQueue, limit } from './security.js'

export function createApp(db: Database) {
  const app = express()
  const server = createServer(app)
  const run = serialQueue()
  const hub: ReturnType<typeof attachSync> = attachSync(server, db, run, async (roomId) => {
    await history(db, hub).save(roomId, 'Automatic snapshot')
  })
  app.disable('x-powered-by')
  if (origin) app.set('trust proxy', 1)
  // Frequent infrastructure liveness checks should not wake a suspended Neon compute.
  app.get('/healthz', (_req, res) => res.set('Cache-Control', 'no-store').json({ status: 'ok' }))
  app.use((req, res, next) => {
    if (!secureRequest(req)) throw new HttpError(403, 'HTTPS on the configured host is required.')
    if (origin) {
      const policy = [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self' data:",
        "img-src 'self' data: blob:",
        "worker-src 'self' blob:",
        "connect-src 'self' " + origin.replace('https:', 'wss:'),
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ]
      res.set({
        'Content-Security-Policy': policy.join('; '),
        'Strict-Transport-Security': 'max-age=31536000',
        'Permissions-Policy': /^\/room\/[^/]+\/?$/.test(req.path)
          ? 'camera=(self), microphone=(self), geolocation=()'
          : 'camera=(), microphone=(), geolocation=()',
      })
    }
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
    })
    if (
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      (!sameOrigin(req) || req.get('X-Pairpad') !== '1')
    )
      throw new HttpError(403, 'Invalid request origin.')
    next()
  })
  app.use(express.json({ limit: '8kb' }))
  app.get('/api/health', async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`
      res.json({ status: 'ok' })
    } catch {
      res.status(503).json({ status: 'unavailable' })
    }
  })
  app.use('/api/auth', accounts(db, run, hub.disconnect))
  app.use('/api/rooms', limit(600, 60000), rooms(db, run, hub))
  if (origin) {
    const dist = resolve(root, 'apps/frontend/dist')
    app.use(
      '/assets',
      express.static(resolve(dist, 'assets'), {
        index: false,
        redirect: false,
        setHeaders(res, path) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
          const toolchain = path.includes('toolchain.worker')
          if (toolchain || path.includes('runner.worker'))
            res.setHeader(
              'Content-Security-Policy',
              `default-src 'none'; connect-src ${toolchain ? "'self'" : "'none'"}; script-src 'self' 'wasm-unsafe-eval'; worker-src 'none'`,
            )
        },
      }),
    )
    app.use(
      '/runtimes',
      express.static(resolve(dist, 'runtimes'), {
        index: false,
        redirect: false,
        maxAge: '1h',
        setHeaders(res) {
          res.setHeader('Cache-Control', 'public, max-age=3600')
        },
      }),
    )
    app.get('/pairpad.svg', (_req, res) => res.sendFile('pairpad.svg', { root: dist }))
    app.get(['/', '/room/:id'], (_req, res) => res.sendFile('index.html', { root: dist }))
  }
  app.use((_req, res) => res.status(404).json({ error: 'Not found.' }))
  const onError: express.ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message })
      return
    }
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
      res.status(error.status).json({ error: 'Invalid request body.' })
      return
    }
    console.error('API request failed', error.code ?? error.name)
    res.status(500).json({ error: 'Request failed. Please try again.' })
  }
  app.use(onError)
  return {
    server,
    async close() {
      const stopped = new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      )
      await Promise.all([hub.close(), stopped])
    },
  }
}
