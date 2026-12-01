-- A07 MCP ConnectorState additive columns (applied idempotently by ensure-sqlite-additive.sh)
-- column ConnectorState.requiresReauthorization
ALTER TABLE "ConnectorState" ADD COLUMN "requiresReauthorization" BOOLEAN NOT NULL DEFAULT 0;
-- column ConnectorState.toolsJson
ALTER TABLE "ConnectorState" ADD COLUMN "toolsJson" TEXT NOT NULL DEFAULT '[]';
