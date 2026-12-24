import { fileURLToPath, URL } from 'node:url'
import { defineConfig, loadEnv, type Connect } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
const root = fileURLToPath(new URL('../../', import.meta.url))
const headers: Connect.NextHandleFunction = (req, res, next) => {
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader(
    'Permissions-Policy',
    /^\/room\/[^/?]+\/?(?:\?|$)/.test(req.url ?? '')
      ? 'camera=(self), microphone=(self), geolocation=()'
      : 'camera=(), microphone=(), geolocation=()',
  )
  const worker = req.url?.split('?')[0]?.includes('runner.worker')
  const toolchain = req.url?.split('?')[0]?.includes('toolchain.worker')
  res.setHeader(
    'Content-Security-Policy',
    worker || toolchain
      ? `default-src 'none'; connect-src ${toolchain ? "'self'" : "'none'"}; script-src 'self' 'wasm-unsafe-eval'; worker-src 'none'`
      : "base-uri 'self'; frame-ancestors 'none'; object-src 'none'; form-action 'self'; worker-src 'self' blob:",
  )
  next()
}
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, '')
  const api = 'http://127.0.0.1:' + (env.PORT || 3001)
  return {
    envDir: root,
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'pairpad-headers',
        configureServer(server) {
          server.middlewares.use(headers)
        },
        configurePreviewServer(server) {
          server.middlewares.use(headers)
        },
      },
    ],
    worker: { format: 'es' },
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) }, dedupe: ['yjs'] },
    server: {
      host: '127.0.0.1',
      fs: {
        deny: [
          '.env',
          '.env.*',
          '*.{crt,pem,key}',
          '**/.git/**',
          '**/.data/**',
          '**/apps/backend/**',
          '**/test-results/**',
          '**/playwright-report/**',
        ],
      },
      port: Number(env.WEB_PORT || 5173),
      strictPort: true,
      proxy: {
        '/api': { target: api, changeOrigin: false },
        '/sync': { target: api, ws: true, changeOrigin: false },
        '/call': { target: api, ws: true, changeOrigin: false },
      },
    },
  }
})
