import { createHash, randomBytes } from 'node:crypto'
import type { Router } from 'express'
import type { Database } from './database.js'
import type { Guard, Hub } from './rooms.js'
import { HttpError, limit, requireSession, type Queue } from './security.js'

const fields = { id: true, role: true, recipient: true, expiresAt: true, createdAt: true } as const
const fingerprint = (token: string) => createHash('sha256').update(token).digest('hex')
const invalid = () =>
  new HttpError(404, 'Room not found or invitation unavailable. Ask the owner for a new link.')

export function invitations(router: Router, db: Database, run: Queue, guard: Guard, hub: Hub) {
  router.post('/:id/join', limit(80, 60000), async (req, res) => {
    await run(async () => {
      const { userId, user } = await requireSession(db, req)
      const roomId = String(req.params.id)
      const where = { roomId_userId: { roomId, userId } }
      if (!(await db.membership.findUnique({ where }))) {
        const token = req.body?.token
        if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(token)) throw invalid()
        await db.$transaction(async (tx) => {
          const invitation = await tx.invitation.findUnique({
            where: { digest: fingerprint(token) },
          })
          if (!invitation || invitation.roomId !== roomId || invitation.role === 'owner')
            throw invalid()
          if (invitation.recipient && (!user.passwordHash || user.name !== invitation.recipient))
            throw invalid()
          const used = await tx.invitation.deleteMany({
            where: { id: invitation.id, roomId, expiresAt: { gt: new Date() } },
          })
          if (used.count !== 1) throw invalid()
          await tx.membership.create({ data: { roomId, userId, role: invitation.role } })
        })
        hub.notify(roomId)
      }
      res.json({ id: roomId })
    })
  })
  router.get(
    '/:id/invites',
    guard('owner', async ({ roomId }, _req, res) => {
      res.json(
        await db.invitation.findMany({
          where: { roomId, expiresAt: { gt: new Date() } },
          select: fields,
          orderBy: { createdAt: 'desc' },
        }),
      )
    }),
  )
  router.post(
    '/:id/invites',
    limit(30, 60000),
    guard('owner', async ({ roomId }, req, res) => {
      const { role = 'viewer', hours = 24, recipient = '' } = req.body ?? {}
      if (
        !['editor', 'viewer'].includes(role) ||
        ![1, 24, 168].includes(hours) ||
        typeof recipient !== 'string'
      )
        throw new HttpError(400, 'Invalid role, lifetime or username.')
      const name = recipient.trim().toLowerCase()
      if (name && !/^[a-z][a-z0-9_]{2,23}$/.test(name))
        throw new HttpError(400, 'Check the username.')
      if (name) {
        const account = await db.user.findUnique({
          where: { name },
          select: { id: true, passwordHash: true },
        })
        if (!account?.passwordHash)
          throw new HttpError(400, 'Choose an existing registered username.')
        if (
          await db.membership.findUnique({
            where: { roomId_userId: { roomId, userId: account.id } },
          })
        )
          throw new HttpError(409, 'This person already belongs to the room.')
      }
      await db.invitation.deleteMany({ where: { roomId, expiresAt: { lte: new Date() } } })
      if ((await db.invitation.count({ where: { roomId } })) >= 30)
        throw new HttpError(409, 'Revoke an unused invitation first.')
      const token = randomBytes(32).toString('base64url')
      const invite = await db.invitation.create({
        data: {
          roomId,
          role,
          recipient: name || null,
          digest: fingerprint(token),
          expiresAt: new Date(Date.now() + hours * 3600000),
        },
        select: fields,
      })
      res.status(201).json({ ...invite, token })
    }),
  )
  router.delete(
    '/:id/invites/:invite',
    guard('owner', async ({ roomId }, req, res) => {
      await db.invitation.deleteMany({ where: { roomId, id: String(req.params.invite) } })
      res.sendStatus(204)
    }),
  )
  router.delete(
    '/:id/members/:target',
    guard('owner', async ({ roomId }, req, res) => {
      const userId = String(req.params.target)
      const removed = await db.membership.deleteMany({
        where: { roomId, userId, role: { not: 'owner' } },
      })
      if (!removed.count) throw new HttpError(403, 'Cannot remove that member.')
      hub.removeMember(roomId, userId)
      res.sendStatus(204)
    }),
  )
}
