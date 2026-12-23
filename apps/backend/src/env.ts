import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { config } from 'dotenv'
import { siteOrigin } from './policy.js'

export const root = fileURLToPath(new URL('../../../', import.meta.url))
if (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test')
  config({ path: resolve(root, '.env'), quiet: true })
export const origin = siteOrigin(process.env)
