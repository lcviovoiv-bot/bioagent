/**
 * Read-only run report — WB-REPORT-07.
 *
 * Builds a single source-of-truth report structure for a run the caller owns:
 * the fixed run row, its approved plan revision, the persisted event stream and
 * the validated artifact references. JSON serializes the structure directly and
 * the self-contained HTML renders from the very same structure, so the two
 * representations can never drift.
 *
 * Safety invariants enforced here:
 *  - owner/project/run are checked through the store/ownership API
 *    (`getOwnedRun` + `listRunArtifacts`); no field is trusted from the client.
 *  - event payloads and artifact metadata are stripped of host paths, source
 *    URIs, credentials, private reasoning and raw tool arguments.
 *  - BigInt sizes are serialized as strings; a size that is not a safe integer
 *    fails manifest validation instead of being rounded.
 *  - artifact bytes are only marked `verified` when the real bytes were read and
 *    re-hashed; anything else is `unverified` ("引用未核验") or
 *    `integrity-mismatch`. No numeric gene/FDR/token/accounting value is ever
 *    synthesized from a file name or a static example.
 *  - a snapshot cursor (`lastEventSeq`) and `capturedAt` bound the read; a run
 *    that is still non-terminal or whose event stream advanced during the read
 *    is explicitly marked `limited` ("有限快照").
 */
import { prisma } from "@/lib/db";
import {
  artifactRef,
  listRunArtifacts,
  validateArtifactManifest,
  type ArtifactOrigin,
} from "@/lib/agent/runtime/artifact";
import { resolveRunArtifactBytes } from "@/lib/agent/runtime/artifact-storage";
import { getOwnedRun, RUN_TERMINAL } from "@/lib/agent/runtime/store";

/** Inline byte verification is skipped above this size; such artifacts stay `unverified`. */
const MAX_INLINE_VERIFY_BYTES = 16 * 1024 * 1024;

/** A report-citable artifact reference, never exposing the storage uri. */
export type ReportArtifactRef = {
  id: string;
  ref: string;
  name: string;
  mediaType: string;
  /** Exact string form — BigInt never leaks into JSON serialization. */
  sizeBytes: string;
  sha256: string;
  origin: ArtifactOrigin | null;
  manifestValid: boolean;
  manifestReasons: string[];
  verification: "verified" | "unverified" | "integrity-mismatch";
  verificationNote: string | null;
  metadataParseError: boolean;
  createdAt: string;
};

/** A sanitized, snapshot-bounded event. */
export type ReportEvent = {
  seq: number;
  type: string;
  payload: unknown;
  payloadParseError: boolean;
};

export type ReportRevision = {
  revision: number;
  status: string;
  approvedAt: string | null;
  createdAt: string;
};

/**
 * Only present for a `completed` run. It reports factual state and evidence
 * counts — never a synthesized gene/FDR/token/accounting number.
 */
export type ScientificOutcome = {
  state: "completed";
  totalArtifactCount: number;
  verifiedArtifactCount: number;
  hasCompletedEvent: boolean;
  note: string;
};

export type RunReport = {
  runId: string;
  status: string;
  capturedAt: string;
  snapshot: {
    lastEventSeq: number;
    eventCount: number;
    limited: boolean;
  };
  evidenceScope: string[];
  missing: string[];
  revision: ReportRevision | null;
  artifacts: ReportArtifactRef[];
  events: ReportEvent[];
  scientificOutcome: ScientificOutcome | null;
};

/** Strip host paths, source URIs, credentials, private reasoning, raw tool args. */
function tokenizeKey(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const LOCATION_TOKENS = new Set(["uri", "url", "source", "path", "filepath", "file", "dir", "host", "hostname"]);
const CREDENTIAL_TOKENS = new Set(["token", "secret", "password", "credential", "credentials", "apikey", "authorization", "session", "cookie"]);
const REASONING_TOKENS = new Set(["reasoning", "private", "scratchpad", "monologue", "thought"]);
const TOOL_ARG_TOKENS = new Set(["args", "arguments", "toolargs", "parameters", "input"]);
const ACCOUNTING_TOKENS = new Set(["budget", "consumed", "wallet", "fen", "amount", "billing"]);

function isSensitiveKey(key: string): boolean {
  const tokens = tokenizeKey(key);
  if (tokens.length === 0) return false;
  const joined = tokens.join("");
  if (/chainofthought|toolargs|apikey|userid/.test(joined)) return true;
  return tokens.some(
    (t) =>
      LOCATION_TOKENS.has(t) ||
      CREDENTIAL_TOKENS.has(t) ||
      REASONING_TOKENS.has(t) ||
      TOOL_ARG_TOKENS.has(t) ||
      ACCOUNTING_TOKENS.has(t),
  );
}

/** Redact strings that are URIs or absolute filesystem paths embedded in a payload value. */
function scrubString(value: string): string {
  const trimmed = value.trim();
  if (/^(?:file|https?|s3|gs|ftp|tcp|udp|biogenius-artifact):\/\//i.test(trimmed)) return "[redacted-uri]";
  if (/^(?:\/\/|[A-Za-z]:[\\/]|\/)/.test(trimmed)) return "[redacted-path]";
  return value;
}

function sanitizeValue(value: unknown): unknown {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") return scrubString(value);
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (isSensitiveKey(key)) continue;
      out[key] = sanitizeValue(child);
    }
    return out;
  }
  return null;
}

function parseEventPayload(payloadJson: string): { payload: unknown; parseError: boolean } {
  try {
    const parsed = JSON.parse(payloadJson || "{}") as unknown;
    return { payload: sanitizeValue(parsed), parseError: false };
  } catch {
    return { payload: {}, parseError: true };
  }
}

/** Extract a stored origin from artifact metadata without trusting malformed JSON. */
function parseMetadataOrigin(metadataJson: string): { origin: ArtifactOrigin | null; parseError: boolean } {
  try {
    const parsed = JSON.parse(metadataJson || "{}") as unknown;
    if (!parsed || typeof parsed !== "object") return { origin: null, parseError: false };
    const origin = (parsed as Record<string, unknown>).origin as ArtifactOrigin | undefined;
    return { origin: origin && typeof origin === "object" ? origin : null, parseError: false };
  } catch {
    return { origin: null, parseError: true };
  }
}

function storageErrorCode(error: unknown): string | null {
  if (error && typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string") {
    return (error as { code: string }).code;
  }
  return null;
}

async function maxEventSeq(runId: string): Promise<number> {
  const latest = await prisma.agentRunEvent.findFirst({
    where: { runId },
    orderBy: { seq: "desc" },
    select: { seq: true },
  });
  return latest?.seq ?? 0;
}

type ArtifactRow = {
  id: string;
  name: string;
  uri: string;
  mediaType: string;
  sizeBytes: bigint;
  sha256: string;
  metadataJson: string;
  createdAt: Date;
};

async function toReportArtifact(row: ArtifactRow, runId: string): Promise<ReportArtifactRef> {
  const { origin, parseError: metadataParseError } = parseMetadataOrigin(row.metadataJson);
  const sizeNumber = Number(row.sizeBytes);
  const manifest = {
    name: row.name,
    uri: row.uri,
    mediaType: row.mediaType,
    sizeBytes: sizeNumber,
    sha256: row.sha256,
    origin,
  };
  const verdict = validateArtifactManifest(manifest);
  const manifestValid = verdict.valid;
  const manifestReasons = verdict.valid ? [] : verdict.reasons;
  const originMatchesRun = origin !== null && origin.runId === runId;

  let verification: ReportArtifactRef["verification"] = "unverified";
  let verificationNote: string | null = null;

  if (!manifestValid) {
    verificationNote = "manifest_invalid";
  } else if (!originMatchesRun) {
    verificationNote = "origin_run_mismatch";
  } else if (!Number.isSafeInteger(sizeNumber) || sizeNumber > MAX_INLINE_VERIFY_BYTES) {
    // Oversized references stay honest: not byte-verified inline.
    verificationNote = Number.isSafeInteger(sizeNumber) ? "too_large_to_verify" : "size_not_safe_integer";
  } else {
    try {
      await resolveRunArtifactBytes({
        runId,
        uri: row.uri,
        sha256: row.sha256,
        sizeBytes: row.sizeBytes,
      });
      verification = "verified";
    } catch (error) {
      const code = storageErrorCode(error);
      verification = code === "integrity_mismatch" ? "integrity-mismatch" : "unverified";
      verificationNote = code ?? "bytes_not_verifiable";
    }
  }

  return {
    id: row.id,
    ref: artifactRef(row.id),
    name: row.name,
    mediaType: row.mediaType,
    sizeBytes: row.sizeBytes.toString(),
    sha256: row.sha256,
    origin,
    manifestValid,
    manifestReasons,
    verification,
    verificationNote,
    metadataParseError,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Build the report for a run the caller owns. Returns `null` when the run does
 * not exist or is not owned by `userId` (callers map that to 404).
 */
export async function buildReport(userId: string, runId: string): Promise<RunReport | null> {
  const run = await getOwnedRun(userId, runId);
  if (!run) return null;

  // Snapshot boundary: the max event seq observed at read start bounds the event
  // stream, so events appended after this read are not silently folded in.
  const lastEventSeq = await maxEventSeq(runId);
  const capturedAt = new Date();

  const [events, artifacts, revision] = await Promise.all([
    prisma.agentRunEvent.findMany({ where: { runId, seq: { lte: lastEventSeq } }, orderBy: { seq: "asc" } }),
    listRunArtifacts(userId, runId),
    run.approvedPlanRevisionId
      ? prisma.agentPlanRevision.findFirst({ where: { id: run.approvedPlanRevisionId, runId } })
      : Promise.resolve(null),
  ]);

  // Detect a run that changed during the read: still non-terminal, or the event
  // stream advanced past the boundary we froze above.
  const endEventSeq = await maxEventSeq(runId);
  const limited = !RUN_TERMINAL.has(run.status) || endEventSeq > lastEventSeq;

  const reportEvents: ReportEvent[] = events.map((event) => {
    const { payload, parseError } = parseEventPayload(event.payloadJson);
    return { seq: event.seq, type: event.type, payload, payloadParseError: parseError };
  });

  const reportArtifacts = (artifacts ?? []).map((artifact) =>
    toReportArtifact(
      {
        id: artifact.id,
        name: artifact.name,
        uri: artifact.uri,
        mediaType: artifact.mediaType,
        sizeBytes: artifact.sizeBytes,
        sha256: artifact.sha256,
        metadataJson: artifact.metadataJson,
        createdAt: artifact.createdAt,
      },
      runId,
    ),
  );
  const resolvedArtifacts = await Promise.all(reportArtifacts);

  const reportRevision: ReportRevision | null = revision
    ? {
        revision: revision.revision,
        status: revision.status,
        approvedAt: revision.approvedAt ? revision.approvedAt.toISOString() : null,
        createdAt: revision.createdAt.toISOString(),
      }
    : null;

  const evidenceScope = ["run"];
  if (reportEvents.length > 0) evidenceScope.push("events");
  if (resolvedArtifacts.length > 0) evidenceScope.push("artifacts");
  if (reportRevision) evidenceScope.push("revision");

  const missing: string[] = [];
  if (!reportRevision) missing.push("approved_revision");
  if (resolvedArtifacts.length === 0) missing.push("artifacts");
  if (reportEvents.length === 0) missing.push("events");

  const scientificOutcome: ScientificOutcome | null =
    run.status === "completed"
      ? {
          state: "completed",
          totalArtifactCount: resolvedArtifacts.length,
          verifiedArtifactCount: resolvedArtifacts.filter((a) => a.verification === "verified").length,
          hasCompletedEvent: reportEvents.some((e) => e.type === "completed"),
          note: "运行状态为 completed；结论仅以真实事件与已验证产物为准，不从文件名或示例合成基因/FDR/token/账务数字。",
        }
      : null;

  return {
    runId: run.id,
    status: run.status,
    capturedAt: capturedAt.toISOString(),
    snapshot: {
      lastEventSeq,
      eventCount: reportEvents.length,
      limited,
    },
    evidenceScope,
    missing,
    revision: reportRevision,
    artifacts: resolvedArtifacts,
    events: reportEvents,
    scientificOutcome,
  };
}

function escapeHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderArtifacts(report: RunReport): string {
  if (report.artifacts.length === 0) return "<p>无产物</p>";
  const rows = report.artifacts
    .map((a) => {
      const reasons = a.manifestReasons.length ? `（${a.manifestReasons.map(escapeHtml).join("；")}）` : "";
      return `<tr>
<td>${escapeHtml(a.ref)}</td>
<td>${escapeHtml(a.name)}</td>
<td>${escapeHtml(a.mediaType)}</td>
<td>${escapeHtml(a.sizeBytes)}</td>
<td><code>${escapeHtml(a.sha256)}</code></td>
<td>${escapeHtml(a.verification)}${reasons}</td>
</tr>`;
    })
    .join("\n");
  return `<table><thead><tr><th>引用</th><th>名称</th><th>类型</th><th>字节</th><th>sha256</th><th>校验</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderEvents(report: RunReport): string {
  if (report.events.length === 0) return "<p>无事件</p>";
  const rows = report.events
    .map(
      (e) =>
        `<tr><td>${escapeHtml(e.seq)}</td><td>${escapeHtml(e.type)}</td><td><pre>${escapeHtml(JSON.stringify(e.payload))}</pre></td><td>${e.payloadParseError ? "载荷 JSON 无法解析" : ""}</td></tr>`,
    )
    .join("\n");
  return `<table><thead><tr><th>seq</th><th>type</th><th>载荷（已脱敏）</th><th>备注</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * Render the report as self-contained HTML. Every interpolated value passes
 * through `escapeHtml`, so a malicious artifact name or event payload can never
 * break out of the markup.
 */
export function renderReportHtml(report: RunReport): string {
  const outcome = report.scientificOutcome
    ? `<h2>科学结论状态</h2><p>${escapeHtml(report.scientificOutcome.state)}（已验证产物 ${report.scientificOutcome.verifiedArtifactCount}/${report.scientificOutcome.totalArtifactCount}）</p>`
    : "<h2>科学结论状态</h2><p>无（运行未成功完成，不输出成功科学结论）</p>";

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>运行报告 ${escapeHtml(report.runId)}</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;margin:2rem;line-height:1.5;color:#18191c}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
table{border-collapse:collapse;width:100%;margin:0.5rem 0 1.5rem}
th,td{border:1px solid #d8dce0;padding:0.4rem 0.6rem;text-align:left;vertical-align:top;word-break:break-all}
th{background:#f3f5f7}
pre{margin:0;white-space:pre-wrap;word-break:break-all}
.snapshot-limited{color:#b45309;font-weight:600}
.missing{color:#b91c1c}
</style>
</head>
<body>
<h1>运行报告</h1>
<table>
<tr><th>runId</th><td>${escapeHtml(report.runId)}</td></tr>
<tr><th>status</th><td>${escapeHtml(report.status)}</td></tr>
<tr><th>capturedAt</th><td>${escapeHtml(report.capturedAt)}</td></tr>
<tr><th>事件截止游标 lastEventSeq</th><td>${escapeHtml(report.snapshot.lastEventSeq)}（共 ${escapeHtml(report.snapshot.eventCount)} 条）</td></tr>
<tr><th>快照</th><td>${report.snapshot.limited ? '<span class="snapshot-limited">有限快照</span>' : "完整快照"}</td></tr>
<tr><th>证据范围</th><td>${report.evidenceScope.map(escapeHtml).join("、")}</td></tr>
<tr><th>缺失项</th><td class="missing">${report.missing.length ? report.missing.map(escapeHtml).join("、") : "无"}</td></tr>
</table>

<h2>计划修订</h2>
${report.revision ? `<table><tr><th>revision</th><td>${escapeHtml(report.revision.revision)}</td></tr><tr><th>status</th><td>${escapeHtml(report.revision.status)}</td></tr><tr><th>approvedAt</th><td>${escapeHtml(report.revision.approvedAt ?? "—")}</td></tr></table>` : "<p>无已批准修订</p>"}

${outcome}

<h2>已验证产物</h2>
${renderArtifacts(report)}

<h2>事件流（已脱敏，截至快照游标）</h2>
${renderEvents(report)}

<h2>原始报告 JSON（同源结构）</h2>
<pre>${escapeHtml(JSON.stringify(report, null, 2))}</pre>
</body>
</html>`;
}
