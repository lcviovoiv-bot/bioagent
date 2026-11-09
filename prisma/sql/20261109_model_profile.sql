-- WP7-a: workspace model profiles (additive; no existing table touched).
-- Prisma `db push` creates the same table from prisma/schema.prisma; this file is
-- the reviewed artifact for SQL-only migrations and is safe to re-run.
CREATE TABLE IF NOT EXISTS "ModelProfile" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "baseUrl" TEXT NOT NULL DEFAULT '',
  "temperature" REAL,
  "maxTokens" INTEGER NOT NULL DEFAULT 0,
  "isDefault" BOOLEAN NOT NULL DEFAULT 0,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ModelProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ModelProfile_userId_name_key" ON "ModelProfile"("userId", "name");
CREATE INDEX IF NOT EXISTS "ModelProfile_userId_idx" ON "ModelProfile"("userId");
