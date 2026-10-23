/**
 * Read-only run report — WB-REPORT-07R.
 *
 * Builds a single source-of-truth report structure for a run the caller owns:
 * the fixed run row, its approved plan revision, the persisted event stream and
 * the validated artifact references. JSON serializes the structure directly and
 * the self-contained HTML renders from the very same structure, so the two
 * representations can never drift.
 *
 * Safety invariants enforced here:
 *  - owner/project/run are checked through the store/ownership API
 *    (`getOwnedRun`); no field is trusted from the client. Artifacts are read
 *    back with the same owner/project scoping so a bounded query never widens
 *    access.
 *  - artifact `origin` is *re-projected*, never passed through by type
 *    assertion: the raw metadata object is decomposed per `ArtifactOrigin`
 *    kind and a fresh whitelisted object is rebuilt, so extra fields such as
 *    `sourceUri`, `debugSecret`, `rawArgs`, `token` are discarded instead of
 *    leaking into JSON/HTML.
 *  - event payloads and artifact metadata are stripped of host paths, source
 *    URIs, credentials, private reasoning and raw tool arguments.
 *  - BigInt sizes are serialized as strings; a size that is not a safe integer
 *    fails manifest validation instead of being rounded.
 *  - artifact bytes are only marked `verified` when the real bytes were read and
 *    re-hashed; anything else is `unverified` ("引用未核验") or
 *    `integrity-mismatch`. No numeric gene/FDR/token/accounting value is ever
 *    synthesized from a file name or a static example.
 *  - every read is bounded: event and artifact queries are paginated with a
 *    hard count cap, inline byte verification is capped by an aggregate byte
 *    budget (a 16MiB per-file cap does not bound the total) and by a bounded
 *    concurrency pool; the budget decision is made *before* any byte is read.
 *    Payload/metadata JSON is refused above a length budget instead of being
 *    parsed unbounded.
 *  - when a snapshot is truncated or omitted, the report exposes the real cutoff
 *    cursor (`includedEventSeq`), `capturedAt`, a `limited` flag and the exact
 *    unverified reason; it never silently drops items while claiming "complete".
 *  - a snapshot cursor (`lastEventSeq`) and `capturedAt` bound the read; a run
 *    that is still non-terminal, whose event stream advanced during the read, or
 *    whose event/artifact lists were truncated is explicitly marked `limited`
 *    ("有限快照").
 */
import { prisma } from "@/lib/db";
import {
  artifactRef,
  validateArtifactManifest,
  type ArtifactOrigin,
} from "@/lib/agent/runtime/artifact";
import { resolveRunArtifactBytes } from "@/lib/agent/runtime/artifact-storage";
import { getOwnedRun, RUN_TERMINAL } from "@/lib/agent/runtime/store";

/**
 * Budgets that bound the report read. Tests may pass a smaller `limits`
 * override to exercise the boundaries deterministically; production routes use
 * the defaults below. A per-file inline cap (`maxInlineVerifyBytes`) does *not*
 * bound the total, hence the separate aggregate byte budget.
 */
export type ReportLimits = {
  /** Maximum number of events included (query pagination cap). */
  maxEvents: number;
  /** Maximum number of artifacts included (query pagination cap). */
  maxArtifacts: number;
  /** Per-artifact inline verification cap; larger artifacts stay `unverified`. */
  maxInlineVerifyBytes: number;
  /** Aggregate byte budget for inline verification across all artifacts. */
  maxTotalVerifyBytes: number;
  /** Bound on concurrent byte reads during verification. */
  maxVerifyConcurrency: number;
  /** Maximum event `payloadJson` length parsed; longer payloads are refused. */
  maxEventPayloadChars: number;
  /** Maximum artifact `metadataJson` length parsed; longer metadata is refused. */
  maxMetadataChars: number;
  /** Maximum length of a projected origin string field (`runId`/`toolName`). */
  maxOriginFieldChars: number;
};

const DEFAULT_LIMITS: ReportLimits = {
  maxEvents: 1000,
  maxArtifacts: 500,
  maxInlineVerifyBytes: 16 * 1024 * 1024,
  maxTotalVerifyBytes: 64 * 1024 * 1024,
  maxVerifyConcurrency: 4,
  maxEventPayloadChars: 64 * 1024,
  maxMetadataChars: 16 * 1024,
  maxOriginFieldChars: 256,
};

function resolveLimits(overrides?: Partial<ReportLimits>): ReportLimits {
  const merged: ReportLimits = { ...DEFAULT_LIMITS, ...(overrides ?? {}) };
  const positive = (n: number, fallback: number) => (Number.isSafeInteger(n) && n > 0 ? n : fallback);
  const nonNegative = (n: number, fallback: number) => (Number.isSafeInteger(n) && n >= 0 ? n : fallback);
  merged.maxEvents = positive(merged.maxEvents, DEFAULT_LIMITS.maxEvents);
  merged.maxArtifacts = positive(merged.maxArtifacts, DEFAULT_LIMITS.maxArtifacts);
  merged.maxInlineVerifyBytes = nonNegative(merged.maxInlineVerifyBytes, DEFAULT_LIMITS.maxInlineVerifyBytes);
  merged.maxTotalVerifyBytes = nonNegative(merged.maxTotalVerifyBytes, DEFAULT_LIMITS.maxTotalVerifyBytes);
  merged.maxVerifyConcurrency = positive(merged.maxVerifyConcurrency, DEFAULT_LIMITS.maxVerifyConcurrency);
  merged.maxEventPayloadChars = nonNegative(merged.maxEventPayloadChars, DEFAULT_LIMITS.maxEventPayloadChars);
  merged.maxMetadataChars = nonNegative(merged.maxMetadataChars, DEFAULT_LIMITS.maxMetadataChars);
  merged.maxOriginFieldChars = nonNegative(merged.maxOriginFieldChars, DEFAULT_LIMITS.maxOriginFieldChars);
  return merged;
}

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
  metadataOversize: boolean;
  createdAt: string;
};

/** A sanitized, snapshot-bounded event. */
export type ReportEvent = {
  seq: number;
  type: string;
  payload: unknown;
  payloadParseError: boolean;
  payloadOversize: boolean;
};

export type ReportRevision = {
  revision: number;
  status: string;
  approvedAt: string | null;
  createdAt: string;
};

/** Snapshot boundary and truncation metadata — never claims "complete" while omitting. */
export type ReportSnapshot = {
  /** Frozen max event seq observed at read start; appended events are excluded. */
  lastEventSeq: number;
  /** Number of events actually included in this report. */
  eventCount: number;
  /** True when non-terminal, stream advanced during the read, or lists were truncated. */
  limited: boolean;
  /** Event count cap was reached and older events were omitted. */
  eventsTruncated: boolean;
  /** Exact number of events omitted by the event cap. */
  omittedEventCount: number;
  /** Seq of the last event actually included (the real cutoff cursor). */
  includedEventSeq: number;
  /** Artifact count cap was reached and older artifacts were omitted. */
  artifactsTruncated: boolean;
  /** Exact number of artifacts omitted by the artifact cap. */
  omittedArtifactCount: number;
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
  snapshot: ReportSnapshot;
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

function parseEventPayload(
  payloadJson: string | null,
  limits: ReportLimits,
): { payload: unknown; parseError: boolean; oversize: boolean } {
  // A null payload means the DB layer already clipped it for exceeding the
  // budget — the row is oversize without the bytes ever reaching memory.
  if (payloadJson === null) {
    return { payload: {}, parseError: false, oversize: true };
  }
  if (payloadJson.length > limits.maxEventPayloadChars) {
    return { payload: {}, parseError: false, oversize: true };
  }
  try {
    const parsed = JSON.parse(payloadJson || "{}") as unknown;
    return { payload: sanitizeValue(parsed), parseError: false, oversize: false };
  } catch {
    return { payload: {}, parseError: true, oversize: false };
  }
}

/**
 * Project a stored `ArtifactOrigin` into a fresh whitelisted object. This is a
 * *validation + rebuild*, not a type assertion: unknown extra fields carried on
 * the raw metadata (sourceUri/debugSecret/rawArgs/token/…) are dropped, and each
 * field is checked for semantics and length. Returns `null` for anything that is
 * not a valid origin.
 */
function projectOrigin(raw: unknown, limits: ReportLimits): ArtifactOrigin | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const candidate = raw as Record<string, unknown>;
  const { kind } = candidate;
  if (kind !== "worker" && kind !== "native-tool" && kind !== "a1-output") return null;

  const runId = candidate.runId;
  if (typeof runId !== "string" || !runId.trim() || runId.length > limits.maxOriginFieldChars) return null;

  if (kind === "worker") return { kind, runId };

  if (kind === "native-tool") {
    const toolName = candidate.toolName;
    if (typeof toolName !== "string" || !toolName.trim() || toolName.length > limits.maxOriginFieldChars) return null;
    return { kind, runId, toolName };
  }

  const revision = candidate.revision;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) return null;
  return { kind, runId, revision };
}

/** Extract a stored origin from artifact metadata without trusting malformed JSON. */
function parseMetadataOrigin(
  metadataJson: string | null,
  limits: ReportLimits,
): { origin: ArtifactOrigin | null; parseError: boolean; oversize: boolean } {
  // A null metadata means the DB layer clipped it for exceeding the budget.
  if (metadataJson === null) {
    return { origin: null, parseError: false, oversize: true };
  }
  if (metadataJson.length > limits.maxMetadataChars) {
    return { origin: null, parseError: false, oversize: true };
  }
  try {
    const parsed = JSON.parse(metadataJson || "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { origin: null, parseError: false, oversize: false };
    }
    const origin = projectOrigin((parsed as Record<string, unknown>).origin, limits);
    return { origin, parseError: false, oversize: false };
  } catch {
    return { origin: null, parseError: true, oversize: false };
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

/** Event row with the payload clipped at the DB layer before it reaches memory. */
type BoundedEventRow = {
  seq: number;
  type: string;
  /** `null` when the stored payload exceeded the length budget (never materialized). */
  payloadJson: string | null;
  /** Character length of the stored payload, reported by the DB (for the oversize flag). */
  payloadLen: number;
};

/** Artifact row with metadata clipped at the DB layer before it reaches memory. */
type BoundedArtifactRow = {
  id: string;
  name: string;
  uri: string;
  mediaType: string;
  sizeBytes: bigint;
  sha256: string;
  /** `null` when the stored metadata exceeded the length budget (never materialized). */
  metadataJson: string | null;
  createdAt: Date;
  /** Character length of the stored metadata, reported by the DB (for the oversize flag). */
  metadataLen: number;
};

/**
 * Read events with the payload length budget enforced *inside* the query, so an
 * 8MiB event is never fetched into memory only to be refused afterwards. SQLite
 * reports `length(payloadJson)` and the payload is projected as NULL when it
 * exceeds the budget; the reported length still marks the row as oversize.
 */
async function readEventsBounded(
  runId: string,
  lastEventSeq: number,
  maxEvents: number,
  maxPayloadChars: number,
): Promise<BoundedEventRow[]> {
  const rows = await prisma.$queryRaw<
    Array<{ seq: number; type: string; payloadJson: string | null; payloadLen: number }>
  >`
    SELECT seq, type,
      CASE WHEN length(payloadJson) <= ${maxPayloadChars} THEN payloadJson ELSE NULL END AS payloadJson,
      length(payloadJson) AS payloadLen
    FROM AgentRunEvent
    WHERE runId = ${runId} AND seq <= ${lastEventSeq}
    ORDER BY seq ASC
    LIMIT ${maxEvents + 1}
  `;
  return rows.map((row) => ({
    seq: Number(row.seq),
    type: String(row.type),
    payloadJson: row.payloadJson === null ? null : String(row.payloadJson),
    payloadLen: Number(row.payloadLen),
  }));
}

/**
 * Read artifacts with the metadata length budget enforced *inside* the query.
 * The metadata column is projected as NULL when it exceeds the budget so a huge
 * metadata blob is never fetched into memory only to be refused afterwards.
 */
async function readArtifactsBounded(
  runId: string,
  userId: string,
  projectId: string,
  maxArtifacts: number,
  maxMetadataChars: number,
): Promise<BoundedArtifactRow[]> {
  const rows = await prisma.$queryRaw<
    Array<{
      id: string;
      name: string;
      uri: string;
      mediaType: string;
      sizeBytes: bigint;
      sha256: string;
      metadataJson: string | null;
      createdAt: Date;
      metadataLen: number;
    }>
  >`
    SELECT id, name, uri, mediaType, sizeBytes, sha256,
      CASE WHEN length(metadataJson) <= ${maxMetadataChars} THEN metadataJson ELSE NULL END AS metadataJson,
      createdAt,
      length(metadataJson) AS metadataLen
    FROM AgentArtifact
    WHERE runId = ${runId} AND ownerUserId = ${userId} AND projectId = ${projectId}
    ORDER BY createdAt ASC
    LIMIT ${maxArtifacts + 1}
  `;
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    uri: String(row.uri),
    mediaType: String(row.mediaType),
    sizeBytes: BigInt(row.sizeBytes),
    sha256: String(row.sha256),
    metadataJson: row.metadataJson === null ? null : String(row.metadataJson),
    createdAt: new Date(row.createdAt),
    metadataLen: Number(row.metadataLen),
  }));
}

/** Bound concurrent promise work so verification never fans out unbounded. */
async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      results[i] = await fn(items[i]);
    }
  };
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, worker);
  await Promise.all(workers);
  return results;
}
type ArtifactProjection = {
  ref: ReportArtifactRef;
  /** Eligible for inline byte verification (manifest valid, origin match, safe size, ≤ per-file cap). */
  verifiable: boolean;
  sizeBytes: number;
  row: BoundedArtifactRow;
};

/** Project one artifact row into a report ref, without reading any bytes yet. */
function projectArtifact(row: BoundedArtifactRow, runId: string, limits: ReportLimits): ArtifactProjection {
  const { origin, parseError: metadataParseError, oversize: metadataOversize } = parseMetadataOrigin(
    row.metadataJson,
    limits,
  );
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
  let verifiable = false;

  if (metadataOversize) {
    verificationNote = "metadata_oversize";
  } else if (metadataParseError) {
    verificationNote = "metadata_parse_error";
  } else if (!manifestValid) {
    verificationNote = "manifest_invalid";
  } else if (!originMatchesRun) {
    verificationNote = "origin_run_mismatch";
  } else if (!Number.isSafeInteger(sizeNumber) || sizeNumber < 0) {
    verificationNote = "size_not_safe_integer";
  } else if (sizeNumber > limits.maxInlineVerifyBytes) {
    verificationNote = "too_large_to_verify";
  } else {
    verifiable = true;
  }

  const ref: ReportArtifactRef = {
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
    metadataOversize,
    createdAt: row.createdAt.toISOString(),
  };
  return { ref, verifiable, sizeBytes: sizeNumber, row };
}

async function verifyArtifactBytes(
  row: BoundedArtifactRow,
  runId: string,
): Promise<{ verification: ReportArtifactRef["verification"]; verificationNote: string | null }> {
  try {
    await resolveRunArtifactBytes({
      runId,
      uri: row.uri,
      sha256: row.sha256,
      sizeBytes: row.sizeBytes,
    });
    return { verification: "verified", verificationNote: null };
  } catch (error) {
    const code = storageErrorCode(error);
    const verification = code === "integrity_mismatch" ? "integrity-mismatch" : "unverified";
    return { verification, verificationNote: code ?? "bytes_not_verifiable" };
  }
}

/**
 * Build the report for a run the caller owns. Returns `null` when the run does
 * not exist or is not owned by `userId` (callers map that to 404).
 */
export async function buildReport(
  userId: string,
  runId: string,
  overrides?: Partial<ReportLimits>,
): Promise<RunReport | null> {
  const limits = resolveLimits(overrides);
  const run = await getOwnedRun(userId, runId);
  if (!run) return null;

  // Snapshot boundary: the max event seq observed at read start bounds the event
  // stream, so events appended after this read are not silently folded in.
  const lastEventSeq = await maxEventSeq(runId);
  const capturedAt = new Date();

  // Paginated queries with a +1 probe so truncation is detected exactly, and the
  // payload/metadata length budget is enforced *inside* the DB so a huge event
  // or metadata blob is never fetched into memory only to be refused after.
  const [eventsPage, artifactsPage, revision] = await Promise.all([
    readEventsBounded(runId, lastEventSeq, limits.maxEvents, limits.maxEventPayloadChars),
    readArtifactsBounded(runId, userId, run.projectId, limits.maxArtifacts, limits.maxMetadataChars),
    run.approvedPlanRevisionId
      ? prisma.agentPlanRevision.findFirst({ where: { id: run.approvedPlanRevisionId, runId } })
      : Promise.resolve(null),
  ]);

  const eventsTruncated = eventsPage.length > limits.maxEvents;
  const events = eventsPage.slice(0, limits.maxEvents);
  const artifactsTruncated = artifactsPage.length > limits.maxArtifacts;
  const artifacts = artifactsPage.slice(0, limits.maxArtifacts);

  let omittedEventCount = 0;
  let includedEventSeq = lastEventSeq;
  if (eventsTruncated) {
    const lastIncluded = events[events.length - 1];
    includedEventSeq = lastIncluded.seq;
    omittedEventCount = await prisma.agentRunEvent.count({
      where: { runId, seq: { lte: lastEventSeq, gt: lastIncluded.seq } },
    });
  }

  let omittedArtifactCount = 0;
  if (artifactsTruncated) {
    const total = await prisma.agentArtifact.count({
      where: { runId, ownerUserId: userId, projectId: run.projectId },
    });
    omittedArtifactCount = total - artifacts.length;
  }

  // Detect a run that changed during the read: still non-terminal, the event
  // stream advanced past the boundary we froze above, or lists were truncated.
  const endEventSeq = await maxEventSeq(runId);
  const limited =
    !RUN_TERMINAL.has(run.status) || endEventSeq > lastEventSeq || eventsTruncated || artifactsTruncated;

  const reportEvents: ReportEvent[] = events.map((event) => {
    const { payload, parseError, oversize } = parseEventPayload(event.payloadJson, limits);
    return { seq: event.seq, type: event.type, payload, payloadParseError: parseError, payloadOversize: oversize };
  });

  // Project every artifact first, then decide the aggregate verification budget
  // *before* reading any bytes. Only eligible, budget-fitting artifacts are read.
  const projections = artifacts.map((artifact) => projectArtifact(artifact, runId, limits));

  const verificationTasks: Array<{ index: number; row: BoundedArtifactRow }> = [];
  let remainingVerifyBytes = limits.maxTotalVerifyBytes;
  projections.forEach((projection, index) => {
    if (!projection.verifiable) return;
    if (projection.sizeBytes > remainingVerifyBytes) {
      projection.ref.verification = "unverified";
      projection.ref.verificationNote = "aggregate_budget_exceeded";
      return;
    }
    remainingVerifyBytes -= projection.sizeBytes;
    verificationTasks.push({ index, row: projection.row });
  });

  await mapWithConcurrency(verificationTasks, limits.maxVerifyConcurrency, async ({ index, row }) => {
    const result = await verifyArtifactBytes(row, runId);
    projections[index].ref.verification = result.verification;
    projections[index].ref.verificationNote = result.verificationNote;
  });

  const resolvedArtifacts = projections.map((projection) => projection.ref);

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
      eventsTruncated,
      omittedEventCount,
      includedEventSeq,
      artifactsTruncated,
      omittedArtifactCount,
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
      const note = a.verificationNote ? `（${escapeHtml(a.verificationNote)}）` : "";
      return `<tr>
<td>${escapeHtml(a.ref)}</td>
<td>${escapeHtml(a.name)}</td>
<td>${escapeHtml(a.mediaType)}</td>
<td>${escapeHtml(a.sizeBytes)}</td>
<td><code>${escapeHtml(a.sha256)}</code></td>
<td>${escapeHtml(a.verification)}${reasons}${note}</td>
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
        `<tr><td>${escapeHtml(e.seq)}</td><td>${escapeHtml(e.type)}</td><td><pre>${escapeHtml(JSON.stringify(e.payload))}</pre></td><td>${e.payloadParseError ? "载荷 JSON 无法解析" : ""}${e.payloadOversize ? "载荷超预算未解析" : ""}</td></tr>`,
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

  const truncationRows = [
    report.snapshot.eventsTruncated
      ? `<tr><th>事件截断</th><td class="missing">已省略 ${escapeHtml(report.snapshot.omittedEventCount)} 条，实际纳入截止 seq=${escapeHtml(report.snapshot.includedEventSeq)}</td></tr>`
      : "",
    report.snapshot.artifactsTruncated
      ? `<tr><th>产物截断</th><td class="missing">已省略 ${escapeHtml(report.snapshot.omittedArtifactCount)} 个</td></tr>`
      : "",
  ].join("\n");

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
${truncationRows}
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
