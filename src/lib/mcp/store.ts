/**
 * Persistence contract for connector state, plus the in-memory implementation
 * the tests use.
 *
 * The Prisma implementation lives in `prisma-store.ts` so that importing this
 * module never pulls in the database client — otherwise every pure unit test
 * would need a `DATABASE_URL`.
 */
import type { McpStateRow } from "./state";
import { emptyState } from "./state";
import type { McpToolFlag } from "./types";

export type CustomConnectorRow = {
  id: string;
  name: string;
  serverUrl: string;
  authMode: string;
  description: string;
};

export type McpStateStore = {
  list(userId: string): Promise<McpStateRow[]>;
  get(userId: string, registryKey: string): Promise<McpStateRow | null>;
  patch(userId: string, registryKey: string, patch: Partial<McpStateRow>): Promise<McpStateRow>;
  remove(userId: string, registryKey: string): Promise<void>;
  listCustomConnectors(userId: string): Promise<CustomConnectorRow[]>;
};

export class MemoryMcpStateStore implements McpStateStore {
  private readonly rows = new Map<string, McpStateRow>();
  private readonly custom = new Map<string, CustomConnectorRow[]>();

  constructor(seed: { states?: Array<{ userId: string } & McpStateRow>; custom?: Record<string, CustomConnectorRow[]> } = {}) {
    for (const state of seed.states ?? []) {
      this.rows.set(`${state.userId}\u0000${state.registryKey}`, { ...state });
    }
    for (const [userId, rows] of Object.entries(seed.custom ?? {})) this.custom.set(userId, rows.map((row) => ({ ...row })));
  }

  private key(userId: string, registryKey: string): string {
    return `${userId}\u0000${registryKey}`;
  }

  async list(userId: string): Promise<McpStateRow[]> {
    return [...this.rows.entries()]
      .filter(([key]) => key.startsWith(`${userId}\u0000`))
      .map(([, value]) => ({ ...value, tools: [...value.tools] }));
  }

  async get(userId: string, registryKey: string): Promise<McpStateRow | null> {
    const row = this.rows.get(this.key(userId, registryKey));
    return row ? { ...row, tools: [...row.tools] } : null;
  }

  async patch(userId: string, registryKey: string, patch: Partial<McpStateRow>): Promise<McpStateRow> {
    const current = this.rows.get(this.key(userId, registryKey)) ?? emptyState(registryKey);
    const next: McpStateRow = { ...current, ...patch, registryKey };
    this.rows.set(this.key(userId, registryKey), next);
    return { ...next };
  }

  async remove(userId: string, registryKey: string): Promise<void> {
    this.rows.delete(this.key(userId, registryKey));
  }

  async listCustomConnectors(userId: string): Promise<CustomConnectorRow[]> {
    return [...(this.custom.get(userId) ?? [])].map((row) => ({ ...row }));
  }
}

/** Serialized form of the tool face; one column, so a migration adds exactly one. */
export type ToolsBlob = { refreshed_at: string | null; tools: McpToolFlag[] };

export function parseToolsBlob(raw: string | null | undefined): { tools: McpToolFlag[]; refreshedAt: Date | null } {
  if (!raw) return { tools: [], refreshedAt: null };
  try {
    const parsed = JSON.parse(raw) as Partial<ToolsBlob>;
    const tools = Array.isArray(parsed.tools)
      ? parsed.tools.filter(
          (tool): tool is McpToolFlag =>
            Boolean(tool) && typeof (tool as McpToolFlag).name === "string" && typeof (tool as McpToolFlag).enabled === "boolean",
        )
      : [];
    const refreshedAt = typeof parsed.refreshed_at === "string" ? new Date(parsed.refreshed_at) : null;
    return { tools, refreshedAt: refreshedAt && Number.isFinite(refreshedAt.getTime()) ? refreshedAt : null };
  } catch {
    return { tools: [], refreshedAt: null };
  }
}

export function serializeToolsBlob(tools: McpToolFlag[], refreshedAt: Date | null): ToolsBlob {
  return { refreshed_at: refreshedAt ? refreshedAt.toISOString() : null, tools };
}
