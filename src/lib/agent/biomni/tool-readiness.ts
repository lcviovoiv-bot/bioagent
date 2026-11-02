/**
 * Read-only tool readiness projection for the BioAgent bridge (WB6 / WB-TOOLS-08).
 *
 * The platform admin console asks one question: which BioAgent tools are
 * actually runnable today? The honest answer is never "all of them". A
 * directory count, a single same-name run, or a static version string cannot
 * prove that a tool runs in a particular environment, so each registered tool
 * is projected from only real, local sources:
 *
 *   1. the vendored registry (`BIOAGENT_TOOLS`) — what is *registered*;
 *   2. the native dispatch table — whether a `native` tool has a real, callable
 *      implementation (probed without ever touching the network);
 *   3. the routed SKU binding — whether a `routed` tool resolves to a pipeline
 *      in the catalogue (and therefore can be drafted into the confirm-gated
 *      analysis gateway); and
 *   4. the data-lake manifest source lock — whether a data-lake dependent tool
 *      has a mounted, hash-verified lake in *this* environment.
 *
 * Execution rows from `AgentToolInvocation` carry no version / environment /
 * source column, so they are never used to raise a tool to "verified": a
 * same-name success cannot be tied to a specific tool version or runtime. Any
 * tool without real environment evidence is reported as `unverified` (data-lake
 * tools) or as `routed_pending` (Tianhe-side tools, which this host can never
 * verify) rather than fabricating a "verified" claim.
 *
 * This module is pure and importable without a database. The HTTP route does
 * the database + authorisation work and hands the whitelisted projections in.
 */

import { BIOAGENT_TOOLS, runBiomniTool } from "@/lib/agent/biomni/registry";
import type { BioAgentToolMeta } from "@/lib/agent/biomni/registry";
import { biomniDataLakeStatus } from "@/lib/agent/biomni/data-lake";
import { DATA_LAKE_MANIFEST } from "@/lib/agent/biomni/data-lake-manifest";
import { getPipeline } from "@/lib/pipelines/catalog";

/* ------------------------------------------------------------------ *
 * Public types
 * ------------------------------------------------------------------ */

export const TOOL_READINESS_STATES = [
  "registered",
  "native",
  "routed_pending",
  "dependency_unknown",
  "unverified",
] as const;

export type ToolReadinessState = (typeof TOOL_READINESS_STATES)[number];

/** Dependency kinds a tool may declare. Mirrors `BioAgentToolMeta.needs`. */
export type ToolDependency = "network" | "python" | "gpu" | "large-data";

/**
 * Whitelisted, safe-to-expose projection of one registered tool.
 *
 * Deliberately excludes argsDigest / resultJson / errorCode / raw params /
 * secrets / paths / URIs / hashes. Only the public identity, classification,
 * summary and declared dependency surface are returned.
 */
export type ToolReadinessItem = {
  name: string;
  module: string;
  kind: "native" | "routed";
  status: ToolReadinessState;
  summary: string;
  needs: ToolDependency[];
  pipelineId: string | null;
};

export type ToolReadinessSummary = {
  /** Tools present in the registry (registration alone is not runnability). */
  total: number;
  native: number;
  routedPending: number;
  dependencyUnknown: number;
  unverified: number;
  /** Defensive: registered with no finer classification available. */
  registered: number;
  /** `AgentToolInvocation` rows whose toolName is absent from the registry. */
  unregisteredExecutions: number;
};

export type ToolReadinessReport = {
  items: ToolReadinessItem[];
  summary: ToolReadinessSummary;
  evidence: {
    registry: string;
    environment: string;
    execution: string;
  };
};

/** Data-lake source lock, exposed without any path / URL / hash / license. */
export type LakeEvidence = {
  mounted: boolean;
  catalogCount: number;
  /** The manifest declares at least one sha256 lock for its resources. */
  hashLocked: boolean;
  /** True only when mounted *and* the manifest has passed a hash re-check. */
  verified: boolean;
};

export type ToolReadinessInput = {
  tools?: readonly BioAgentToolMeta[];
  nativeImpl?: ReadonlySet<string>;
  lake?: LakeEvidence;
  unregisteredExecutions?: number;
};

/* ------------------------------------------------------------------ *
 * Source-lock evidence (data lake)
 * ------------------------------------------------------------------ */

/** Lake evidence without exposing the mount path, S3 URL, or any hash value. */
export function lakeEvidence(): LakeEvidence {
  const status = biomniDataLakeStatus();
  const resources = DATA_LAKE_MANIFEST.resources ?? [];
  const hashLocked = resources.some((r) => typeof r.sha256 === "string" && r.sha256.length > 0);
  return {
    mounted: status.mounted,
    catalogCount: status.catalogCount,
    hashLocked,
    verified: status.mounted && DATA_LAKE_MANIFEST.verified === true,
  };
}

/* ------------------------------------------------------------------ *
 * Native implementation probe
 * ------------------------------------------------------------------ */

/**
 * A native tool is "implemented" exactly when the registry can dispatch it.
 * `runBiomniTool` is the single source of truth: a missing implementation
 * returns the literal "标记为原生但尚未实现" message, everything else (a real
 * result, an argument-validation error, or a caught network error) means the
 * implementation exists. The probe passes a throwing `fetchImpl` so it can
 * never touch the network even if a future tool forgets to validate first.
 */
export async function probeNativeImplementations(
  fetchImpl?: typeof fetch,
): Promise<Set<string>> {
  const noNetwork: typeof fetch = (async () => {
    throw new Error("tool-readiness probe must not touch the network");
  }) as unknown as typeof fetch;

  const impl = fetchImpl ?? noNetwork;
  const implemented = new Set<string>();
  for (const tool of BIOAGENT_TOOLS) {
    if (tool.kind !== "native") continue;
    const result = await runBiomniTool(tool.name, "{}", { fetchImpl: impl });
    if (!result.includes("标记为原生但尚未实现")) implemented.add(tool.name);
  }
  return implemented;
}

/* ------------------------------------------------------------------ *
 * Classification
 * ------------------------------------------------------------------ */

function usesDataLake(tool: BioAgentToolMeta): boolean {
  return tool.module === "data_lake" || Boolean(tool.needs?.includes("large-data"));
}

/** Resolve a routed SKU binding without throwing; false = unknown/missing. */
function pipelineResolves(pipelineId: string | undefined): boolean {
  if (!pipelineId) return false;
  try {
    getPipeline(pipelineId);
    return true;
  } catch {
    return false;
  }
}

function stateFor(
  tool: BioAgentToolMeta,
  nativeImpl: ReadonlySet<string>,
  lake: LakeEvidence,
): ToolReadinessState {
  if (tool.kind === "native") {
    // Native but no callable implementation: an internal inconsistency.
    if (!nativeImpl.has(tool.name)) return "dependency_unknown";
    // Implemented but the data-lake source lock is not mounted + hash-verified
    // in this environment: decline to claim it is runnable here.
    if (usesDataLake(tool) && !(lake.mounted && lake.verified)) return "unverified";
    return "native";
  }
  if (tool.kind === "routed") {
    // A routed tool is only "routed_pending" if its SKU actually resolves in
    // the catalogue; otherwise its dependency/route target is unknown.
    if (!pipelineResolves(tool.pipelineId)) return "dependency_unknown";
    return "routed_pending";
  }
  // Defensive: a registered tool we cannot classify further is only "registered".
  return "registered";
}

function itemFor(
  tool: BioAgentToolMeta,
  nativeImpl: ReadonlySet<string>,
  lake: LakeEvidence,
): ToolReadinessItem {
  return {
    name: tool.name,
    module: tool.module,
    kind: tool.kind,
    status: stateFor(tool, nativeImpl, lake),
    summary: tool.summary,
    needs: [...(tool.needs ?? [])],
    pipelineId: tool.pipelineId ?? null,
  };
}

/**
 * Pure projection over the registry, the native-implementation set, the routed
 * SKU catalogue and the data-lake source lock. No database access, no network,
 * and no filesystem paths / URIs / hashes / secrets leak into the output.
 */
export function computeToolReadiness(input: ToolReadinessInput = {}): ToolReadinessReport {
  const tools = input.tools ?? BIOAGENT_TOOLS;
  const nativeImpl = input.nativeImpl ?? new Set<string>();
  const lake = input.lake ?? lakeEvidence();

  const items = tools.map((tool) => itemFor(tool, nativeImpl, lake));
  const count = (state: ToolReadinessState) => items.filter((i) => i.status === state).length;

  const summary: ToolReadinessSummary = {
    total: items.length,
    native: count("native"),
    routedPending: count("routed_pending"),
    dependencyUnknown: count("dependency_unknown"),
    unverified: count("unverified"),
    registered: count("registered"),
    unregisteredExecutions: input.unregisteredExecutions ?? 0,
  };

  return {
    items,
    summary,
    evidence: {
      registry:
        "BIOAGENT_TOOLS（本仓库 vendored biomni 注册表）。登记数量不等于可运行数量。",
      environment:
        "环境验证仅来自数据湖 manifest 的 hash 源锁（本机挂载 + 锁定 hash 校验通过时为有限环境验证）；天河侧路由仅记录 SKU 绑定，不视为已在本机验证。",
      execution:
        "AgentToolInvocation 元数据无版本/环境/来源列，故同名运行不能证明生产可运行；只用于统计未登记工具的调用漂移，绝不上调任何工具的状态。",
    },
  };
}

/* ------------------------------------------------------------------ *
 * Filter + pagination (bounded, deterministic)
 * ------------------------------------------------------------------ */

export type ToolReadinessPageQuery = {
  q?: string;
  status?: string;
  limit: number;
  offset: number;
};

/**
 * Bounded filter + page over an in-memory list. Search is a literal
 * lowercase substring match over `name` and `module` (no regex, so a
 * caller-supplied query can never be interpreted as a pattern).
 */
export function filterAndPage(
  items: readonly ToolReadinessItem[],
  query: ToolReadinessPageQuery,
): { rows: ToolReadinessItem[]; total: number } {
  const q = (query.q ?? "").trim().toLowerCase();
  const status = (query.status ?? "").trim();

  const filtered = items.filter((item) => {
    if (status && item.status !== status) return false;
    if (q) {
      const hay = `${item.name} ${item.module}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return {
    rows: filtered.slice(query.offset, query.offset + query.limit),
    total: filtered.length,
  };
}
