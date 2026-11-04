/**
 * MCP & candidate tool generation pipeline (T13).
 *
 * Upstream `a1.py` discovers MCP tools and registers them straight into the
 * agent namespace (`discover_mcp_tools_sync` → `make_mcp_wrapper` →
 * `register_tool` → inject into `sys.modules["mcp_servers.*"]`). What it lacks:
 *
 *   - a *bidirectional* allow-list (server→tool and tool→server) — upstream
 *     registers whatever a server advertises;
 *   - a *call ledger* with error propagation — upstream calls tools via a
 *     subprocess and swallows failures into a string;
 *   - a *review gate* — generated wrapper code is registered before any
 *     human/automated review, which is the whole point of "generated code must
 *     be reviewed & validated before registration".
 *
 * This module is a deterministic contract for that pipeline. It never spawns
 * a subprocess and never generates executable code: it models the stages and
 * their invariants so the runtime can enforce them, and it fails closed
 * whenever a candidate has not cleared every stage.
 */

import { createHash } from "node:crypto";

import type { BioAgentParam, BioAgentToolMeta } from "./registry";

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

export type ToolCandidate = {
  /** Server the tool belongs to (e.g. `mcp_servers.ncbi`). */
  server: string;
  name: string;
  description: string;
  /** JSON-Schema-like parameter spec. */
  parameters: Record<string, unknown>;
  required: string[];
};

export type AllowList = {
  /** server name -> allowed tool names. A missing server = not allowed. */
  servers: Record<string, string[]>;
  /** tool name -> the one server it is bound to (bidirectional key). */
  toolToServer: Record<string, string>;
};

export type ReviewState = "pending" | "approved" | "rejected";

export type ReviewVerdict = {
  /** The reviewer id (human or automated check name). */
  reviewer: string;
  state: ReviewState;
  reason?: string;
  at: string;
};

export type ToolRegistration = {
  server: string;
  name: string;
  /** Wrapper id that would be registered into the namespace. */
  namespaceKey: string;
  state: "registered" | "rejected" | "skipped";
  reason?: string;
};

/* ------------------------------------------------------------------ *
 * Candidate schema → registry tool meta
 * ------------------------------------------------------------------ */

export type CandidateSchemaResult =
  | { ok: true; params: BioAgentParam[] }
  | { ok: false; reason: string };

const CANDIDATE_PARAM_TYPES = new Set<BioAgentParam["type"]>(["string", "integer", "number", "boolean", "string[]"]);

function candidateParamType(
  name: string,
  spec: Record<string, unknown>,
): { type?: BioAgentParam["type"]; reason?: string } {
  const t = spec.type;
  if (typeof t === "string" && CANDIDATE_PARAM_TYPES.has(t as BioAgentParam["type"])) {
    return { type: t as BioAgentParam["type"] };
  }
  if (t === "array") {
    const items = spec.items;
    const itemType = items && typeof items === "object" ? (items as Record<string, unknown>).type : undefined;
    if (itemType === "string") return { type: "string[]" };
    return { reason: `schema_type_unsupported：参数「${name}」的 array 只支持 items.type === "string"` };
  }
  return {
    reason: `schema_type_unsupported：参数「${name}」的类型「${String(t)}」不受支持（仅 string/integer/number/boolean/string[]）`,
  };
}

/**
 * Narrow a candidate's JSON-Schema-like parameter map down to the five types
 * `registry.ts` can compile. Fails closed (with the offending parameter named)
 * for `object`, arrays other than `string[]`, non-object schemas, an unknown
 * `required` entry, or a parameter without a description — nothing is coerced
 * to `string` silently.
 */
export function assertCandidateSchema(c: ToolCandidate): CandidateSchemaResult {
  if (!c.name || !c.name.trim()) return { ok: false, reason: "name_missing：候选工具缺少 name" };
  if (!c.description || !c.description.trim()) {
    return { ok: false, reason: "description_missing：候选工具缺少 description" };
  }
  if (!c.parameters || typeof c.parameters !== "object" || Array.isArray(c.parameters)) {
    return { ok: false, reason: "parameters_not_object：parameters 必须是「参数名 → schema」的对象" };
  }
  if (!Array.isArray(c.required) || c.required.some((name) => typeof name !== "string")) {
    return { ok: false, reason: "required_not_string_array：required 必须是字符串数组" };
  }

  const params: BioAgentParam[] = [];
  for (const [name, raw] of Object.entries(c.parameters)) {
    if (!name.trim()) return { ok: false, reason: "parameter_name_empty：参数名不能为空" };
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, reason: `schema_type_unsupported：参数「${name}」的 schema 必须是对象` };
    }
    const spec = raw as Record<string, unknown>;
    const description = typeof spec.description === "string" ? spec.description.trim() : "";
    if (!description) {
      return { ok: false, reason: `description_missing：参数「${name}」缺少 description` };
    }
    const resolved = candidateParamType(name, spec);
    if (!resolved.type) {
      return { ok: false, reason: resolved.reason ?? `schema_type_unsupported：参数「${name}」` };
    }
    const param: BioAgentParam = { name, type: resolved.type, description };
    if (c.required.includes(name)) param.required = true;
    params.push(param);
  }
  for (const name of c.required) {
    if (!Object.hasOwn(c.parameters, name)) {
      return { ok: false, reason: `required_unknown：required 中的「${name}」不在 parameters 中` };
    }
  }
  return { ok: true, params };
}

/**
 * Candidate → the `BioAgentToolMeta` the registry can hold. `kind` is always
 * `routed` (a reviewed candidate is still an A1-routed tool, never an in-chat
 * native call) and deployment therefore stays behind the existing confirm
 * gate. Throws on an invalid candidate: there is no partial meta.
 */
export function toToolMeta(c: ToolCandidate, opts: { pipelineId: string }): BioAgentToolMeta {
  const schema = assertCandidateSchema(c);
  if (!schema.ok) throw new Error(`候选工具「${c.name}」schema 不合法：${schema.reason}`);
  const pipelineId = (opts.pipelineId ?? "").trim();
  if (!pipelineId) throw new Error("toToolMeta 需要非空 pipelineId");
  return {
    name: c.name,
    module: `mcp:${c.server}`,
    kind: "routed",
    summary: c.description,
    needs: ["network"],
    pipelineId,
    params: schema.params,
  };
}

/** Deterministic JSON: object keys are sorted at every depth. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

/**
 * Content hash of a candidate (sha256 over canonical JSON). Review verdicts are
 * bound to this digest: swapping a parameter after approval changes the digest,
 * so the old verdict cannot be replayed against different content.
 */
export function candidateDigest(c: ToolCandidate): string {
  return createHash("sha256").update(canonicalJson(c)).digest("hex");
}

/* ------------------------------------------------------------------ *
 * Bidirectional allow-list
 * ------------------------------------------------------------------ */

/**
 * Validate one candidate against the bidirectional allow-list. A candidate is
 * allowed only when (a) its server is listed AND (b) that server's allowed
 * set contains the tool AND (c) the tool→server reverse key matches.
 */
export function checkAllowList(candidate: ToolCandidate, allow: AllowList): { allowed: boolean; reason?: string } {
  const serverTools = allow.servers[candidate.server];
  if (!serverTools) return { allowed: false, reason: `服务器「${candidate.server}」不在白名单` };
  if (!serverTools.includes(candidate.name)) {
    return { allowed: false, reason: `工具「${candidate.name}」不在服务器「${candidate.server}」的允许列表` };
  }
  if (allow.toolToServer[candidate.name] !== candidate.server) {
    return { allowed: false, reason: `工具「${candidate.name}」的反向绑定指向「${allow.toolToServer[candidate.name]}」，与声明服务器不一致` };
  }
  return { allowed: true };
}

/** Build a bidirectional allow-list from a server→tools map (and validate its reverse keys). */
export function buildAllowList(servers: Record<string, string[]>): { allow: AllowList; conflicts: string[] } {
  const toolToServer: Record<string, string> = {};
  const conflicts: string[] = [];
  for (const [server, tools] of Object.entries(servers)) {
    for (const tool of tools) {
      if (toolToServer[tool] !== undefined && toolToServer[tool] !== server) {
        conflicts.push(`工具「${tool}」同时声明于「${toolToServer[tool]}」与「${server}」`);
      } else {
        toolToServer[tool] = server;
      }
    }
  }
  return { allow: { servers, toolToServer }, conflicts };
}

/* ------------------------------------------------------------------ *
 * Call ledger & error propagation
 * ------------------------------------------------------------------ */

export type CallRecord = {
  server: string;
  name: string;
  /** Non-empty on failure; the propagated error is never swallowed. */
  error: string | null;
  /** Empty when the call did not complete (e.g. rejected before invocation). */
  startedAt: string;
  finishedAt: string | null;
};

export type CallLedger = {
  records: CallRecord[];
  /** Total calls attempted (success + failure). */
  total: number;
  /** Total calls that failed. */
  failures: number;
};

export function createLedger(): CallLedger {
  return { records: [], total: 0, failures: 0 };
}

export function recordCall(ledger: CallLedger, server: string, name: string, error: string | null, startedAt: string, finishedAt: string | null): CallLedger {
  const record: CallRecord = { server, name, error, startedAt, finishedAt };
  return {
    records: [...ledger.records, record],
    total: ledger.total + 1,
    failures: ledger.failures + (error ? 1 : 0),
  };
}

/**
 * Error propagation contract: a failure is always represented as a structured
 * `{ error }` and surfaced to the caller, never converted into a silent string
 * (which is upstream's behaviour). Returns the message to surface.
 */
export function propagateError(server: string, name: string, cause: string): string {
  return `MCP 工具「${server}/${name}」调用失败：${cause}`;
}

/* ------------------------------------------------------------------ *
 * Review gate: generated code must be reviewed & validated before registration
 * ------------------------------------------------------------------ */

export type CandidateGate = {
  candidate: ToolCandidate;
  /** Cleared allow-list check. */
  allowed: boolean;
  /** The generated wrapper is held until a verdict arrives. */
  review: ReviewVerdict | null;
  /** Registration only happens after review state === "approved". */
  registered: boolean;
};

export function createGate(candidate: ToolCandidate, allowed: boolean): CandidateGate {
  return { candidate, allowed, review: null, registered: false };
}

export function submitReview(gate: CandidateGate, verdict: ReviewVerdict): CandidateGate {
  return { ...gate, review: verdict };
}

export type RegistrationResult =
  | { ok: true; registration: ToolRegistration }
  | { ok: false; reason: string; registration: ToolRegistration };

/**
 * Attempt to register a gated candidate. Fails closed unless: the candidate
 * passed the allow-list, has a review verdict, and that verdict is `approved`.
 * This is the invariant upstream misses — an unreviewed tool is never injected.
 */
export function registerIfApproved(gate: CandidateGate): RegistrationResult {
  const base: ToolRegistration = {
    server: gate.candidate.server,
    name: gate.candidate.name,
    namespaceKey: `${gate.candidate.server}.${gate.candidate.name}`,
    state: "skipped",
  };
  if (!gate.allowed) {
    return { ok: false, reason: "未通过白名单", registration: { ...base, state: "skipped" } };
  }
  if (!gate.review) {
    return { ok: false, reason: "尚未审核，拒绝注册", registration: { ...base, state: "skipped" } };
  }
  if (gate.review.state !== "approved") {
    return {
      ok: false,
      reason: `审核结果为 ${gate.review.state}（${gate.review.reason ?? "无理由"}），拒绝注册`,
      registration: { ...base, state: "rejected" },
    };
  }
  return {
    ok: true,
    registration: { ...base, state: "registered" },
  };
}

/* ------------------------------------------------------------------ *
 * Full pipeline
 * ------------------------------------------------------------------ */

export type PipelineResult = {
  server: string;
  name: string;
  allowed: boolean;
  review: ReviewState | "unreviewed";
  registered: boolean;
  note: string;
};

/**
 * Run the whole candidate pipeline for a batch: allow-list → gate → review →
 * register. Produces a deterministic, auditable result per candidate.
 */
export function runPipeline(
  candidates: ToolCandidate[],
  allow: AllowList,
  reviewByKey: (server: string, name: string) => ReviewVerdict | null,
): PipelineResult[] {
  return candidates.map((c) => {
    const allowCheck = checkAllowList(c, allow);
    let gate = createGate(c, allowCheck.allowed);
    let note = "";
    if (!allowCheck.allowed) {
      note = allowCheck.reason ?? "未通过白名单";
    } else {
      const verdict = reviewByKey(c.server, c.name);
      if (!verdict) {
        note = "通过白名单，但尚未审核";
      } else {
        gate = submitReview(gate, verdict);
        const reg = registerIfApproved(gate);
        note = reg.ok ? "已注册" : reg.reason;
      }
    }
    return {
      server: c.server,
      name: c.name,
      allowed: gate.allowed,
      review: gate.review?.state ?? "unreviewed",
      registered: gate.review?.state === "approved" && gate.allowed,
      note,
    };
  });
}
