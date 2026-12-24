import { randomInt } from 'node:crypto'
import { Router, type RequestHandler, type Request, type Response } from 'express'
import { history, seed } from './versions.js'
import { invitations } from './invitations.js'
import {
  initialCode,
  roomPattern,
  validFilename,
  isLanguage,
  inferLanguage,
  starterCode,
  starterNames,
  canEdit,
  type Role,
} from '@pairpad/shared'
import type { Database } from './database.js'
import type { attachSync } from './sync.js'
import { HttpError, requireSession, limit, type Queue } from './security.js'

function createId() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  const group = () => Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('')
  return [group(), group(), group()].join('-')
}
const fileFields = { id: true, name: true, language: true } as const
type Access = { roomId: string; userId: string; role: Role; name: string }
type Action = (ctx: Access, req: Request, res: Response) => Promise<void>

export type Guard = (role: Role, action: Action) => RequestHandler
export type Hub = ReturnType<typeof attachSync>
export function rooms(db: Database, run: Queue, hub: ReturnType<typeof attachSync>) {
  const router = Router()
  const versions = history(db, hub)
  versions.routes(router, requireRole)
  invitations(router, db, run, requireRole, hub)
  router.param('id', (_req, _res, next, id) => {
    if (!roomPattern.test(id)) throw new HttpError(400, 'Invalid room code.')
    next()
  })
  router.post('/', limit(30, 60000), async (req, res) => {
    await run(async () => {
      const { userId } = await requireSession(db, req)
      const room = await db.room.create({
        data: {
          id: createId(),
          versions: {
            create: {
              label: 'Initial workspace',
              files: [{ name: 'index.ts', language: 'typescript', code: initialCode }],
            },
          },
          memberships: { create: { userId, role: 'owner' } },
          files: {
            create: { name: 'index.ts', language: 'typescript', snapshot: seed(initialCode) },
          },
        },
        select: { id: true },
      })
      res.status(201).json(room)
    })
  })
  router.get('/:id', async (req, res) => {
    const session = await requireSession(db, req)
    const roomId = req.params.id
    if (
      !(await db.membership.findUnique({
        where: { roomId_userId: { roomId, userId: session.userId } },
      }))
    )
      throw new HttpError(404, 'Room not found. Check your invitation.')
    res.json({ id: roomId })
  })
  function requireRole(required: Role, action: Action): RequestHandler {
    return async (req, res) => {
      await run(async () => {
        const { userId, user } = await requireSession(db, req)
        const roomId = String(req.params.id)
        const member = await db.membership.findUnique({
          where: { roomId_userId: { roomId, userId } },
        })
        if (
          !member ||
          (required === 'owner' && member.role !== 'owner') ||
          (required === 'editor' && !canEdit(member.role))
        )
          throw new HttpError(403, 'You do not have permission for this action.')
        await action({ ...member, name: user.name }, req, res)
        if (req.method !== 'GET') hub.notify(roomId)
      })
    }
  }
  router.get(
    '/:id/workspace',
    requireRole('viewer', async (member, _req, res) => {
      const { roomId, userId, role } = member
      await versions.ensureInitial(roomId)
      const files = await db.sourceFile.findMany({
        where: { roomId },
        select: fileFields,
        orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
      })
      const members = await db.membership.findMany({
        where: { roomId },
        select: { user: { select: { name: true } }, userId: true, role: true },
        orderBy: [{ role: 'asc' }, { userId: 'asc' }],
      })
      const messages = await db.message.findMany({
        where: { roomId },
        take: 100,
        orderBy: { id: 'desc' },
        include: { user: { select: { name: true } } },
      })
      res.json({
        id: roomId,
        userId,
        role,
        files,
        members: members.map((m) => ({ id: m.userId, name: m.user.name, role: m.role })),
        messages: messages.reverse().map(({ id, body, userId, createdAt, user }) => ({
          id,
          body,
          userId,
          createdAt,
          name: user.name,
        })),
      })
    }),
  )
  router.patch(
    '/:id/members/:target',
    requireRole('owner', async ({ roomId }, req, res) => {
      const userId = String(req.params.target)
      const role = req.body?.role
      if (role !== 'viewer' && role !== 'editor')
        throw new HttpError(400, 'Choose editor or viewer.')
      const where = { roomId_userId: { roomId, userId } }
      const current = await db.membership.findUnique({ where })
      if (!current || current.role === 'owner')
        throw new HttpError(403, 'Only an editor or viewer can change roles.')
      if (current.role !== role) {
        await db.membership.update({ where, data: { role } })
        hub.changeRole(roomId, userId)
      }
      res.sendStatus(204)
    }),
  )
  router.post(
    '/:id/messages',
    limit(60, 60000),
    requireRole('editor', async ({ roomId, userId }, req, res) => {
      const body = req.body?.body
      if (typeof body !== 'string' || !body.trim() || body.length > 1000 || body.includes('\0'))
        throw new HttpError(400, 'Message must be 1–1000 characters.')
      const message = await db.message.create({
        data: { body: body.trim(), roomId, userId },
        select: { id: true },
      })
      res.status(201).json(message)
    }),
  )
  const writeFile = (create: boolean) =>
    requireRole('editor', async ({ roomId }, req, res) => {
      const { name, language } = req.body ?? {}
      if (!validFilename(name) || !isLanguage(language))
        throw new HttpError(400, 'Choose a valid name (2–80 characters) and supported language.')
      const id = String(req.params.file)
      const files = await db.sourceFile.findMany({ where: { roomId }, select: fileFields })
      if (!create && !files.some((f) => f.id === id))
        throw new HttpError(404, 'File no longer exists.')
      if (files.some((f) => f.name.toLowerCase() === name.toLowerCase() && (create || f.id !== id)))
        throw new HttpError(409, 'A file with this name already exists.')
      if (create && files.length >= 40) throw new HttpError(409, 'A room can have up to 40 files.')
      const file = create
        ? await db.sourceFile.create({
            data: { roomId, name, language, snapshot: seed() },
            select: fileFields,
          })
        : await db.sourceFile.update({
            where: { id, roomId },
            data: { name, language },
            select: fileFields,
          })
      hub.schedule(roomId)
      res.status(create ? 201 : 200).json(file)
    })
  router.post('/:id/files', writeFile(true))
  router.put(
    '/:id/files/starter/:language',
    requireRole('editor', async ({ roomId }, req, res) => {
      const language = req.params.language
      if (!isLanguage(language)) throw new HttpError(400, 'Choose a supported language.')
      const files = await db.sourceFile.findMany({
        where: { roomId },
        orderBy: { createdAt: 'asc' },
        select: fileFields,
      })
      const desired = starterNames[language]
      const candidates = files.filter(
        (file) => file.language === language && inferLanguage(file.name) === language,
      )
      const existing = candidates.find((file) => file.name === desired) ?? candidates[0]
      if (existing) {
        res.json(existing)
        return
      }
      if (files.length >= 40) throw new HttpError(409, 'A room can have up to 40 files.')
      const names = new Set(files.map((file) => file.name.toLowerCase()))
      const dot = desired.lastIndexOf('.')
      let name = desired
      for (let index = 2; names.has(name.toLowerCase()); index++)
        name = desired.slice(0, dot) + index + desired.slice(dot)
      const file = await db.sourceFile.create({
        data: { roomId, language, name, snapshot: seed(starterCode(language, name)) },
        select: fileFields,
      })
      hub.schedule(roomId)
      res.status(201).json(file)
    }),
  )
  router.patch('/:id/files/:file', writeFile(false))
  router.delete(
    '/:id/files/:file',
    requireRole('editor', async ({ roomId }, req, res) => {
      const id = String(req.params.file)
      if ((await db.sourceFile.count({ where: { roomId } })) <= 1)
        throw new HttpError(409, 'Keep at least one file in the room.')
      if (!(await db.sourceFile.findUnique({ where: { roomId, id }, select: { id: true } })))
        throw new HttpError(404, 'File no longer exists.')
      await versions.save(roomId, 'Before deleting file')
      const result = await db.sourceFile.deleteMany({ where: { id, roomId } })
      if (!result.count) throw new HttpError(404, 'File no longer exists.')
      hub.removeFile(id)
      hub.schedule(roomId)
      res.sendStatus(204)
    }),
  )
  return router
}
