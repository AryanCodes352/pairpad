import type { Router } from 'express'
import * as Y from 'yjs'
import { isLanguage, validFilename } from '@pairpad/shared'
import type { Database } from './database.js'
import type { Guard, Hub } from './rooms.js'
import { HttpError, limit } from './security.js'

export function seed(text = '') {
  const doc = new Y.Doc()
  doc.getText('code').insert(0, text)
  const snapshot = Buffer.from(Y.encodeStateAsUpdate(doc))
  doc.destroy()
  return snapshot
}
type SavedFile = { name: string; language: string; code: string }
function read(snapshot: Uint8Array) {
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, snapshot)
    return doc.getText('code').toString()
  } finally {
    doc.destroy()
  }
}
const fields = { id: true, label: true, author: true, createdAt: true } as const

export function history(db: Database, hub: Hub) {
  async function capture(roomId: string) {
    const rows = await db.sourceFile.findMany({
      where: { roomId },
      orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
    })
    return rows.map(({ name, language, id, snapshot }) => ({
      name,
      language,
      code: hub.text(id) ?? read(snapshot),
    }))
  }
  async function save(roomId: string, label: string, author: string | null = null) {
    const files = await capture(roomId)
    return db.version.create({ data: { roomId, files, label, author }, select: fields })
  }
  async function ensureInitial(roomId: string) {
    if (!(await db.version.findFirst({ where: { roomId }, select: { id: true } })))
      await save(roomId, 'Initial workspace')
  }
  function routes(router: Router, guard: Guard) {
    const base = '/:id/versions'
    router.get(
      base,
      guard('viewer', async ({ roomId }, req, res) => {
        const before = Number(req.query.before)
        res.json(
          await db.version.findMany({
            where: {
              roomId,
              ...(Number.isSafeInteger(before) && before > 0 ? { id: { lt: before } } : {}),
            },
            select: fields,
            orderBy: { id: 'desc' },
            take: 30,
          }),
        )
      }),
    )
    router.post(
      base,
      limit(30, 60000),
      guard('editor', async ({ roomId, name }, req, res) => {
        const label = req.body?.label
        if (typeof label !== 'string' || label.length > 80 || !label.trim() || label.includes('\0'))
          throw new HttpError(400, 'Provide a version name up to 80 characters.')
        res.status(201).json(await save(roomId, label.trim(), name))
      }),
    )
    async function find(roomId: string, value: unknown) {
      const id = Number(value)
      if (!Number.isSafeInteger(id) || id <= 0 || id > 2147483647)
        throw new HttpError(400, 'Invalid version.')
      const version = await db.version.findUnique({ where: { id, roomId } })
      if (!version) throw new HttpError(404, 'Version not found.')
      return version
    }
    router.get(
      base + '/:version',
      guard('viewer', async ({ roomId }, req, res) => {
        res.json(await find(roomId, req.params.version))
      }),
    )
    router.post(
      base + '/:version/restore',
      limit(15, 60000),
      guard('owner', async ({ roomId, name }, req, res) => {
        const version = await find(roomId, req.params.version)
        const files = version.files as SavedFile[]
        if (
          !Array.isArray(files) ||
          !files.length ||
          files.some(
            (f) => !validFilename(f.name) || !isLanguage(f.language) || typeof f.code !== 'string',
          )
        )
          throw new HttpError(409, 'Invalid version contents.')
        const data = files.map((f) => ({
          roomId,
          name: f.name,
          language: f.language,
          snapshot: seed(f.code),
        }))
        // Admission is serialized. Stop old streams before capturing the last accepted edits.
        hub.pauseFiles(roomId)
        const previous = await capture(roomId)
        const oldIds = await db.sourceFile.findMany({ where: { roomId }, select: { id: true } })
        await db.$transaction(async (tx) => {
          await tx.version.create({
            data: {
              roomId,
              author: name,
              label: 'Before restoring #' + version.id,
              files: previous,
            },
          })
          await tx.sourceFile.deleteMany({ where: { roomId } })
          await tx.sourceFile.createMany({ data })
          await tx.version.create({
            data: { roomId, author: name, label: 'Restored #' + version.id, files },
          })
        })
        for (const file of oldIds) hub.removeFile(file.id)
        hub.cancelCheckpoint(roomId)
        res.sendStatus(204)
      }),
    )
  }
  return { routes, save, ensureInitial }
}
