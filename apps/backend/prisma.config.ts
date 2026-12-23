import { config } from 'dotenv'
import { defineConfig } from 'prisma/config'
import { postgresUrl } from './src/policy.ts'

if (process.env.NODE_ENV !== 'production') config({ path: '../../.env', quiet: true })
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Client generation is a build step with no database or runtime secrets.
  datasource: {
    url: process.argv.includes('generate') ? '' : (postgresUrl(process.env, true) ?? ''),
  },
})
