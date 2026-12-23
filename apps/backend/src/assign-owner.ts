import { openConfiguredDatabase } from './config.js'
import { assignLegacyOwner } from './legacy.js'
const [, , roomId, username] = process.argv
if (!roomId || !username) throw new Error('Usage: npm run legacy:owner -- ROOM_CODE USERNAME')
const storage = await openConfiguredDatabase()
try {
  await assignLegacyOwner(storage.db, roomId, username)
  console.log('Legacy room owner assigned.')
} finally {
  await storage.close()
}
