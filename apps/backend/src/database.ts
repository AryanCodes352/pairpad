import { readdir, readFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaPGlite } from 'pglite-prisma-adapter'
import { PrismaClient } from './generated/prisma/client.js'

export type Database = PrismaClient

// Run the same SQL as Prisma Migrate in a local, single-process database.
async function migrateLocal(db: PGlite) {
  const dir = new URL('../prisma/migrations/', import.meta.url)
  await db.exec('CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY)')
  const entries = await readdir(dir, { withFileTypes: true })
  for (const name of entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()) {
    const applied = await db.query('SELECT 1 FROM local_migrations WHERE name = $1', [name])
    if (applied.rows.length) continue
    const sql = await readFile(new URL(name + '/migration.sql', dir), 'utf8')
    await db.transaction(async (tx) => {
      await tx.exec(sql)
      await tx.query('INSERT INTO local_migrations VALUES ($1)', [name])
    })
  }
}

export async function connectDatabase(url?: string, localPath?: string) {
  let embedded: PGlite | undefined
  if (!url) {
    if (localPath) await mkdir(resolve(localPath), { recursive: true })
    embedded = new PGlite(localPath)
    await migrateLocal(embedded)
  }
  const adapter = embedded
    ? new PrismaPGlite(embedded)
    : new PrismaPg({
        connectionString: url,
        max: 4,
        connectionTimeoutMillis: 15000,
        idleTimeoutMillis: 10000,
      })
  const db = new PrismaClient({ adapter })
  await db.room.count()
  return {
    db,
    async close() {
      await db.$disconnect()
      await embedded?.close()
    },
  }
}
