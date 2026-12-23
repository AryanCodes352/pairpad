import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { origin } from './env.js'
import type { Request, RequestHandler, Response } from 'express'
import type { Database } from './database.js'

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

// Single-process ordering prevents a stale authorization lookup from racing a role change.
export function serialQueue() {
  let tail = Promise.resolve()
  return function run<T>(fn: () => Promise<T>) {
    const next = tail.then(fn)
    tail = next.then(
      () => {},
      () => {},
    )
    return next
  }
}
export type Queue = ReturnType<typeof serialQueue>

export function secureRequest(request: IncomingMessage) {
  return (
    !origin ||
    (request.headers['x-forwarded-proto'] === 'https' &&
      'https://' + request.headers.host === origin)
  )
}

export function sameOrigin(request: IncomingMessage) {
  if (origin) return secureRequest(request) && request.headers.origin === origin
  const host = request.headers.host
  return (
    !!host &&
    /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host) &&
    request.headers.origin === 'http://' + host
  )
}

export function requestBudget(max: number, windowMs: number) {
  const entries = new Map<string, { count: number; until: number }>()
  let sweep = 0
  return (req: Request, res: Response) => {
    const key = req.ip ?? 'local'
    const now = Date.now()
    if (now >= sweep) {
      for (const [ip, value] of entries) if (value.until <= now) entries.delete(ip)
      sweep = now + windowMs
    }
    let entry = entries.get(key)
    if (!entry || entry.until <= now) {
      entry = { count: 0, until: now + windowMs }
      entries.set(key, entry)
    }
    if (++entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.until - now) / 1000)))
      throw new HttpError(429, 'Too many requests. Try again in a moment.')
    }
  }
}

export function limit(max: number, windowMs: number): RequestHandler {
  const charge = requestBudget(max, windowMs)
  return (req, res, next) => {
    charge(req, res)
    next()
  }
}

const cookie = origin ? '__Host-pairpad_session' : 'pairpad_session'
const cookiePattern = new RegExp('(?:^|;\\s*)' + cookie + '=([a-f0-9]{64})(?:;|$)')
const lifetime = 7 * 24 * 60 * 60 * 1000
const options = { secure: !!origin, httpOnly: true, sameSite: 'strict', path: '/' } as const
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
export function tokenDigest(req: IncomingMessage) {
  const token = req.headers.cookie?.match(cookiePattern)?.[1]
  return token ? digest(token) : null
}
export async function sessionFor(db: Database, req: IncomingMessage) {
  const key = tokenDigest(req)
  if (!key) return null
  const session = await db.session.findUnique({
    where: { digest: key },
    include: { user: { select: { name: true, passwordHash: true } } },
  })
  return session && session.expiresAt.getTime() > Date.now() ? session : null
}
export async function requireSession(db: Database, req: IncomingMessage) {
  const session = await sessionFor(db, req)
  if (!session) throw new HttpError(401, 'Your session expired. Please sign in again.')
  return session
}
export async function issue(db: Database, res: Response, userId: string, previous: string | null) {
  const token = randomBytes(32).toString('hex')
  await db.$transaction([
    db.session.deleteMany({
      where: { OR: [{ digest: previous ?? '' }, { expiresAt: { lte: new Date() } }] },
    }),
    db.session.create({
      data: { digest: digest(token), userId, expiresAt: new Date(Date.now() + lifetime) },
    }),
  ])
  res.cookie(cookie, token, { ...options, maxAge: lifetime })
}
export function clear(res: Response) {
  res.clearCookie(cookie, options)
}

export function credentials(body: unknown) {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'Please enter your details.')
  const { name, password } = body as Record<string, unknown>
  if (typeof name !== 'string' || !/^[a-z][a-z0-9_]{2,23}$/i.test(name))
    throw new HttpError(400, 'Use 3–24 letters, numbers or underscores, starting with a letter.')
  if (typeof password !== 'string' || Array.from(password).length < 15 || password.length > 256)
    throw new HttpError(400, 'Use a password with 15–256 characters.')
  return { name: name.toLowerCase(), password }
}
function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 65536, r: 8, p: 2, maxmem: 96 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    )
  })
}
export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  const key = await derive(password, salt)
  return salt.toString('hex') + ':' + key.toString('hex')
}
export async function matches(password: string, stored?: string | null) {
  const [salt, expected] = stored?.split(':') ?? []
  const key = await derive(password, salt ? Buffer.from(salt, 'hex') : randomBytes(16))
  return !!expected && timingSafeEqual(key, Buffer.from(expected, 'hex'))
}
