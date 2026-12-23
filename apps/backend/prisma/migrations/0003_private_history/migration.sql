CREATE TABLE "Invitation" (
 "id" TEXT PRIMARY KEY,
 "roomId" TEXT NOT NULL REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "digest" TEXT NOT NULL UNIQUE,
 "role" "Role" NOT NULL CHECK ("role" IN ('viewer','editor')),
 "recipient" TEXT,
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "Invitation_roomId_expiresAt_idx" ON "Invitation" ("roomId","expiresAt");
CREATE TABLE "Version" (
 "id" SERIAL PRIMARY KEY,
 "roomId" TEXT NOT NULL REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "label" TEXT NOT NULL,
 "author" TEXT,
 "files" JSONB NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "Version_roomId_id_idx" ON "Version" ("roomId","id");
