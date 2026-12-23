import { describe, expect, it } from 'vitest'
import { checkDatabasePair, postgresUrl, siteOrigin } from '../src/policy.js'

const prod = { NODE_ENV: 'production' }
const site = 'https://pairpad.example.com'
const direct = 'postgresql://USER:PASSWORD@db.example.com/pairpad?sslmode=require'
const pooled = direct.replace('@db.', '@db-pooler.')
describe('Production configuration', () => {
  it('uses the Render origin or a dedicated HTTPS override', () => {
    expect(siteOrigin({ ...prod, RENDER_EXTERNAL_URL: site + '/' })).toBe(site)
    expect(
      siteOrigin({ ...prod, RENDER_EXTERNAL_URL: site, PUBLIC_ORIGIN: 'https://example.org' }),
    ).toBe('https://example.org')
    expect(siteOrigin({})).toBeUndefined()
  })
  it('fails closed for invalid public origins', () => {
    for (const value of [
      undefined,
      'bad',
      'http://example.org',
      site + '/path',
      site + '?x=1',
      'https://user@example.org',
    ]) {
      expect(() => siteOrigin({ ...prod, PUBLIC_ORIGIN: value })).toThrow(/HTTPS/)
    }
  })
  it('separates runtime and migration URLs while requiring verified TLS', () => {
    const env = { ...prod, DATABASE_URL: pooled, DIRECT_URL: direct }
    expect(postgresUrl(env)).toBe(pooled.replace('require', 'verify-full'))
    expect(postgresUrl(env, true)).toContain('sslmode=require&sslaccept=strict')
    expect(() => postgresUrl({ ...env, DIRECT_URL: pooled }, true)).toThrow(/DIRECT_URL/)
    expect(postgresUrl({ DATABASE_URL: 'local' }, true)).toBe('local')
  })
  it('catches a different branch or database before migration', () => {
    const env = { ...prod, DATABASE_URL: pooled, DIRECT_URL: direct }
    expect(() => checkDatabasePair(env)).not.toThrow()
    for (const wrong of [
      direct.replace('pairpad', 'other'),
      direct.replace('db.example', 'other.example'),
    ]) {
      expect(() => checkDatabasePair({ ...env, DIRECT_URL: wrong })).toThrow(/same database/)
    }
  })
  it('blocks embedded storage and unsafe TLS settings without logging input', () => {
    for (const value of [
      undefined,
      'bad',
      direct.split('?')[0],
      direct.replace('require', 'disable'),
      direct + '&sslmode=no-verify',
      direct + '&sslaccept=accept_invalid_certs',
    ]) {
      expect(() => postgresUrl({ ...prod, DATABASE_URL: value })).toThrow(
        /^Set DATABASE_URL to a valid TLS PostgreSQL connection URL\.$/,
      )
    }
    expect(() => postgresUrl({ ...prod, DATABASE_URL: direct }, true)).toThrow(/DIRECT_URL/)
  })
})
