CREATE TABLE "User" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT UNIQUE NOT NULL,
  "passwordHash" TEXT
);
CREATE TABLE "Session" (
  "digest" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");
CREATE TYPE "Role" AS ENUM ('owner','editor','viewer');
CREATE TABLE "Membership" (
  "roomId" TEXT NOT NULL REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "role" "Role" NOT NULL,
  PRIMARY KEY ("roomId","userId")
);
CREATE INDEX "Membership_userId_idx" ON "Membership"("userId");
CREATE UNIQUE INDEX "single_owner" ON "Membership"("roomId") WHERE "role"='owner';
CREATE TABLE "SourceFile" (
  "id" TEXT PRIMARY KEY,
  "roomId" TEXT NOT NULL REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "language" TEXT NOT NULL,
  "snapshot" BYTEA NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  UNIQUE ("roomId","name")
);
INSERT INTO "SourceFile" ("id","roomId","name","language","snapshot","createdAt","updatedAt")
 SELECT gen_random_uuid()::text,"id",'index.ts','typescript',"snapshot","createdAt","updatedAt" FROM "Room";
ALTER TABLE "Room" DROP COLUMN "snapshot";
CREATE TABLE "Message" (
  "id" SERIAL PRIMARY KEY,
  "roomId" TEXT NOT NULL REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "Message_roomId_id_idx" ON "Message"("roomId","id");
