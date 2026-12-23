import { randomBytes } from 'node:crypto'
import { Router } from 'express'
import type { Database } from './database.js'
import {
  clear,
  credentials,
  hashPassword,
  HttpError,
  issue,
  limit,
  matches,
  requestBudget,
  serialQueue,
  sessionFor,
  tokenDigest,
  type Queue,
} from './security.js'

export function accounts(db: Database, run: Queue, disconnect: (key: string) => void) {
  const router = Router()
  // Bound concurrent memory-intensive scrypt calls on small instances.
  const derive = serialQueue()
  router.get('/me', async (req, res) => {
    const session = await sessionFor(db, req)
    if (!session) {
      res.json(null)
      return
    }
    const memberships = await db.membership.findMany({
      where: { userId: session.userId },
      orderBy: { room: { createdAt: 'desc' } },
      take: 50,
    })
    res.json({
      id: session.userId,
      name: session.user.name,
      guest: !session.user.passwordHash,
      rooms: memberships.map(({ roomId, role }) => ({ id: roomId, role })),
    })
  })
  router.post('/logout', async (req, res) => {
    const key = tokenDigest(req)
    if (key)
      await run(async () => {
        await db.session.deleteMany({ where: { digest: key } })
        disconnect(key)
      })
    clear(res)
    res.sendStatus(204)
  })
  const chargeGuestCreation = requestBudget(35, 60000)
  router.post('/guest', async (req, res) => {
    await run(async () => {
      if (await sessionFor(db, req)) return
      chargeGuestCreation(req, res)
      const user = await db.user.create({
        data: { name: 'Guest-' + randomBytes(5).toString('hex') },
      })
      await issue(db, res, user.id, null)
    })
    res.sendStatus(204)
  })
  router.use(limit(16, 60000))
  router.post('/register', async (req, res) => {
    const { name, password } = credentials(req.body)
    const passwordHash = await derive(() => hashPassword(password))
    await run(async () => {
      const session = await sessionFor(db, req)
      if (session?.user.passwordHash)
        throw new HttpError(409, 'Sign out before creating another account.')
      if (await db.user.findUnique({ where: { name } }))
        throw new HttpError(409, 'That username is taken.')
      const data = { name, passwordHash }
      const user = session
        ? await db.user.update({ where: { id: session.userId }, data })
        : await db.user.create({ data })
      await issue(db, res, user.id, session?.digest ?? null)
      if (session) disconnect(session.digest)
    })
    res.sendStatus(201)
  })
  router.post('/login', async (req, res) => {
    const { name, password } = credentials(req.body)
    const user = await db.user.findUnique({ where: { name } })
    const valid = await derive(() => matches(password, user?.passwordHash))
    if (!user || !valid) throw new HttpError(401, 'Incorrect username or password.')
    await run(async () => {
      const prev = tokenDigest(req)
      await issue(db, res, user.id, prev)
      if (prev) disconnect(prev)
    })
    res.sendStatus(204)
  })
  return router
}
