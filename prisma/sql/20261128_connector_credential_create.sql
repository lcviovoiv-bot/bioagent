-- Connector credentials: one sealed OAuth/token bundle per (user, connector key).
-- Additive only: no existing table is altered, so this is safe to apply to a
-- live database before the new build starts serving.
CREATE TABLE IF NOT EXISTS "ConnectorCredential" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "connectorKey" TEXT NOT NULL,
  "sealedJson" TEXT NOT NULL,
  "expiresAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ConnectorCredential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ConnectorCredential_userId_connectorKey_key" ON "ConnectorCredential"("userId", "connectorKey");

CREATE INDEX IF NOT EXISTS "ConnectorCredential_userId_idx" ON "ConnectorCredential"("userId");
