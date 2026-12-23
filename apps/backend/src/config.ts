import { resolve } from 'node:path'
import { root } from './env.js'
import { postgresUrl } from './policy.js'
import { connectDatabase } from './database.js'

export const port = Number(process.env.PORT || 3001)
export function openConfiguredDatabase() {
  const data = process.env.PGLITE_DIR || '.data/pairpad'
  return connectDatabase(
    postgresUrl(process.env),
    data === 'memory://' ? undefined : resolve(root, data),
  )
}
