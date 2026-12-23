// Reject configuration mistakes without including the offending value in logs.
export function siteOrigin(env: NodeJS.ProcessEnv) {
  if (env.NODE_ENV !== 'production') return undefined
  const value = env.PUBLIC_ORIGIN || env.RENDER_EXTERNAL_URL
  if (value && URL.canParse(value)) {
    const url = new URL(value)
    if (url.protocol === 'https:' && (value === url.origin || value === url.origin + '/'))
      return url.origin
  }
  throw new Error('Set PUBLIC_ORIGIN or RENDER_EXTERNAL_URL to the exact HTTPS origin.')
}

export function postgresUrl(env: NodeJS.ProcessEnv, migrate = false) {
  const key = migrate ? 'DIRECT_URL' : 'DATABASE_URL'
  if (env.NODE_ENV !== 'production') return env[key] || env.DATABASE_URL
  const value = env[key]
  const invalid = new Error('Set ' + key + ' to a valid TLS PostgreSQL connection URL.')
  if (!value || !URL.canParse(value)) throw invalid
  const url = new URL(value)
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.username ||
    !url.password ||
    !url.hostname ||
    url.pathname.length < 2 ||
    url.hash ||
    (migrate && url.hostname.split('.')[0]?.endsWith('-pooler'))
  )
    throw invalid
  const params = url.searchParams
  if (
    params.getAll('sslmode').length !== 1 ||
    !['require', 'verify-full'].includes(params.get('sslmode')!) ||
    [...params.keys()].some(
      (key) => !['sslmode', 'channel_binding', 'connect_timeout'].includes(key),
    )
  )
    throw invalid
  // Prisma's schema engine uses require + strict. node-postgres uses verify-full.
  params.set('sslmode', migrate ? 'require' : 'verify-full')
  if (migrate) {
    params.set('sslaccept', 'strict')
    params.set('connect_timeout', '20')
    if (env.NODE_EXTRA_CA_CERTS) params.set('sslcert', env.NODE_EXTRA_CA_CERTS)
  }
  return url.href
}

// Refuse to apply a migration to a different branch or database by mistake.
export function checkDatabasePair(env: NodeJS.ProcessEnv) {
  const runtime = new URL(postgresUrl(env)!)
  const direct = new URL(postgresUrl(env, true)!)
  if (
    runtime.hostname.replace(/-pooler\./, '.') !== direct.hostname ||
    runtime.pathname !== direct.pathname ||
    (runtime.port || '5432') !== (direct.port || '5432')
  )
    throw new Error('Use the same database and endpoint for DATABASE_URL and DIRECT_URL.')
}
