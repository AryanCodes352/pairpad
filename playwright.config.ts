import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

const baseURL = 'http://127.0.0.1:5182'
const channel =
  process.env.PLAYWRIGHT_CHANNEL ??
  (existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe') ? 'chrome' : undefined)
export default defineConfig({
  testDir: './e2e',
  timeout: 60000,
  expect: { timeout: 15000 },
  workers: 1,
  use: { baseURL, channel, trace: 'retain-on-failure', viewport: { width: 1440, height: 900 } },
  webServer: {
    command: 'npm run serve:e2e',
    url: baseURL + '/api/health',
    timeout: 90000,
    env: { PORT: '3012', WEB_PORT: '5182', PGLITE_DIR: 'memory://', DATABASE_URL: '' },
  },
})
