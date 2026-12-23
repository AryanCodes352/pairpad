import type { Database } from './database.js'
import { roomPattern } from '@pairpad/shared'

// Only the local database operator can assign an owner to migrated, ownerless data.
export async function assignLegacyOwner(db: Database, roomId: string, name: string) {
  if (!roomPattern.test(roomId) || !name)
    throw new Error('Expected a room code and registered username.')
  await db.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { name: name.toLowerCase() } })
    if (!user?.passwordHash) throw new Error('Registered user not found.')
    if (!(await tx.room.findUnique({ where: { id: roomId } }))) throw new Error('Room not found.')
    const owner = await tx.membership.findFirst({ where: { roomId, role: 'owner' } })
    if (owner) throw new Error('This room already has an owner.')
    const userId = user.id
    await tx.membership.upsert({
      where: { roomId_userId: { roomId, userId } },
      create: { roomId, userId, role: 'owner' },
      update: { role: 'owner' },
    })
  })
}
