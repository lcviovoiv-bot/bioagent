/**
 * Prisma-backed connector state.
 *
 * Two columns are new (`requires_reauthorization`, `tools_json`) and land through
 * `prisma/migrations-draft/A07.prisma.snippet`. Until that migration is applied,
 * the generated Prisma client does not know them — so this module talks to the
 * `connectorState` delegate through a narrow, explicitly-typed bridge instead of
 * the generated types. Reads and writes degrade to the legacy columns rather than
 * throwing, and `extendedColumnsAvailable()` reports which mode is live so the
 * health surface can say so out loud.
 *
 * When the migration lands, delete the bridge and use `prisma.connectorState`
 * directly; a test compares {@link EXTENDED_COLUMNS} with the draft snippet so
 * the two cannot drift while both exist.
 */
import { prisma } from "@/lib/db";
import type { McpStateRow } from "./state";
import { parseToolsBlob, serializeToolsBlob, type CustomConnectorRow, type McpStateStore } from "./store";

/** Column names the bridge writes. Must match `prisma/migrations-draft/A07.prisma.snippet`. */
export const EXTENDED_COLUMNS = ["requiresReauthorization", "toolsJson"] as const;

type UnknownRow = Record<string, unknown>;

type ConnectorStateDelegate = {
  findMany(args: unknown): Promise<UnknownRow[]>;
  findUnique(args: unknown): Promise<UnknownRow | null>;
  upsert(args: unknown): Promise<UnknownRow>;
  deleteMany(args: unknown): Promise<{ count: number }>;
};

const LEGACY_SELECT = { connectorKey: true, enabled: true, connected: true, accountLabel: true } as const;
const EXTENDED_SELECT = { ...LEGACY_SELECT, requiresReauthorization: true, toolsJson: true } as const;

let extendedEnabled: boolean | null = null;

/** Whether the two extended columns exist. Probed once per process. */
export function extendedColumnsAvailable(): boolean | null {
  return extendedEnabled;
}

/** Test seam: force the bridge into legacy or extended mode. */
export function __setExtendedColumnsForTest(value: boolean | null): void {
  extendedEnabled = value;
}

function isMissingColumnError(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  if (code === "P2022" || code === "P2021") return true;
  // Prisma also rejects unknown `select` keys at validation time.
  const message = error instanceof Error ? error.message : "";
  return /Unknown (field|argument)|does not exist in the current database/i.test(message);
}

function toRow(row: UnknownRow): McpStateRow {
  const tools = parseToolsBlob(typeof row.toolsJson === "string" ? row.toolsJson : "");
  return {
    registryKey: typeof row.connectorKey === "string" ? row.connectorKey : "",
    enabled: row.enabled === true,
    connected: row.connected === true,
    accountLabel: typeof row.accountLabel === "string" ? row.accountLabel : "",
    requiresReauthorization: row.requiresReauthorization === true,
    tools: tools.tools,
    toolsRefreshedAt: tools.refreshedAt,
  };
}

function legacyData(patch: Partial<McpStateRow>): UnknownRow {
  const data: UnknownRow = {};
  if (patch.enabled !== undefined) data.enabled = patch.enabled;
  if (patch.connected !== undefined) data.connected = patch.connected;
  if (patch.accountLabel !== undefined) data.accountLabel = patch.accountLabel;
  return data;
}

function extendedData(patch: Partial<McpStateRow>): UnknownRow {
  const data = legacyData(patch);
  if (patch.requiresReauthorization !== undefined) data.requiresReauthorization = patch.requiresReauthorization;
  if (patch.tools !== undefined) data.toolsJson = JSON.stringify(serializeToolsBlob(patch.tools, patch.toolsRefreshedAt ?? null));
  else if (patch.toolsRefreshedAt !== undefined) data.toolsJson = JSON.stringify(serializeToolsBlob([], patch.toolsRefreshedAt));
  return data;
}

export function createPrismaMcpStateStore(): McpStateStore {
  const delegate = () => prisma.connectorState as unknown as ConnectorStateDelegate;

  async function readMany(userId: string): Promise<UnknownRow[]> {
    if (extendedEnabled === false) {
      return delegate().findMany({ where: { userId }, select: LEGACY_SELECT });
    }
    try {
      const rows = await delegate().findMany({ where: { userId }, select: EXTENDED_SELECT });
      extendedEnabled = true;
      return rows;
    } catch (error) {
      if (!isMissingColumnError(error)) throw error;
      extendedEnabled = false;
      return delegate().findMany({ where: { userId }, select: LEGACY_SELECT });
    }
  }

  return {
    async list(userId) {
      return (await readMany(userId)).map(toRow);
    },

    async get(userId, registryKey) {
      const rows = await readMany(userId);
      return rows.map(toRow).find((row) => row.registryKey === registryKey) ?? null;
    },

    async patch(userId, registryKey, patch) {
      const where = { userId_connectorKey: { userId, connectorKey: registryKey } };
      const createBase = {
        userId,
        connectorKey: registryKey,
        enabled: patch.enabled ?? false,
        connected: patch.connected ?? false,
        accountLabel: patch.accountLabel ?? "",
      };

      if (extendedEnabled !== false) {
        try {
          const row = await delegate().upsert({
            where,
            create: { ...createBase, ...extendedData(patch) },
            update: extendedData(patch),
            select: EXTENDED_SELECT,
          });
          extendedEnabled = true;
          return toRow(row);
        } catch (error) {
          if (!isMissingColumnError(error)) throw error;
          extendedEnabled = false;
        }
      }

      const row = await delegate().upsert({ where, create: createBase, update: legacyData(patch), select: LEGACY_SELECT });
      const mapped = toRow(row);
      // Keep the caller's view consistent even though the columns are absent.
      return {
        ...mapped,
        requiresReauthorization: patch.requiresReauthorization ?? mapped.requiresReauthorization,
        tools: patch.tools ?? mapped.tools,
        toolsRefreshedAt: patch.toolsRefreshedAt ?? mapped.toolsRefreshedAt,
      };
    },

    async remove(userId, registryKey) {
      await delegate().deleteMany({ where: { userId, connectorKey: registryKey } });
    },

    async listCustomConnectors(userId): Promise<CustomConnectorRow[]> {
      const rows = await prisma.customConnector.findMany({
        where: { userId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, name: true, serverUrl: true, authMode: true, description: true },
      });
      return rows;
    },
  };
}
