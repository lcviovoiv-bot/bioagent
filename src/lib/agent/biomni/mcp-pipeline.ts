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
