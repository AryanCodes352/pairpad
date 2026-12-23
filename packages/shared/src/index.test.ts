import { describe, it, expect } from 'vitest'
import { parseRoom } from './index.js'
describe('room invites', () => {
  it('normalizes pasted codes', () => expect(parseRoom('  ABCD-1234-XyZw ')).toBe('abcd-1234-xyzw'))
  it('extracts only the code from a shared URL', () =>
    expect(parseRoom('http://localhost:5173/room/abcd-2345-efgh/?ref=invite#top')).toBe(
      'abcd-2345-efgh',
    ))
  it.each([
    '',
    'https://example.com/not-room/abcd-2345-efgh',
    'abcd-efgh-abcd/more',
    'XXXX-123',
    'https://',
    '../room/abcd-2345-efgh',
  ])('rejects %j', (input) => expect(parseRoom(input)).toBeNull())
})
