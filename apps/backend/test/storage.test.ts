import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { it, expect } from 'vitest'
import * as Y from 'yjs'
import { connectDatabase } from '../src/database.js'
import { assignLegacyOwner } from '../src/legacy.js'
import { hashPassword } from '../src/security.js'
import { randomBytes } from 'node:crypto'

it('retains the binary document when the local database is reopened', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pairpad-test-'))
  const id = 'test-room-save'
  try {
    const first = new PGlite(dir)
    const original = new Y.Doc()
    try {
      original.getText('code').insert(0, '// Hello दुनिया 👋')
      await first.exec(
        await readFile(
          new URL('../prisma/migrations/0001_rooms/migration.sql', import.meta.url),
          'utf8',
        ),
      )
      await first.exec(
        "CREATE TABLE local_migrations (name TEXT PRIMARY KEY); INSERT INTO local_migrations VALUES ('0001_rooms')",
      )
      await first.query('INSERT INTO "Room" ("id","snapshot","updatedAt") VALUES ($1,$2,now())', [
        id,
        Buffer.from(Y.encodeStateAsUpdate(original)),
      ])
    } finally {
      original.destroy()
      await first.close()
    }
    const second = await connectDatabase(undefined, dir)
    const restored = new Y.Doc()
    try {
      const row = await second.db.sourceFile.findFirstOrThrow({ where: { roomId: id } })
      expect(row.name).toBe('index.ts')
      Y.applyUpdate(restored, row.snapshot)
      expect(restored.getText('code').toString()).toBe('// Hello दुनिया 👋')
      const passwordHash = await hashPassword(randomBytes(32).toString('hex'))
      await second.db.user.create({ data: { name: 'legacy', passwordHash } })
      await assignLegacyOwner(second.db, id, 'legacy')
      expect(await second.db.membership.count({ where: { roomId: id, role: 'owner' } })).toBe(1)
      await expect(assignLegacyOwner(second.db, id, 'legacy')).rejects.toThrow(
        'already has an owner',
      )
    } finally {
      restored.destroy()
      await second.close()
    }
  } finally {
    if (dirname(dir) === tmpdir() && dir.startsWith(join(tmpdir(), 'pairpad-test-')))
      await rm(dir, { recursive: true, force: true })
  }
})
