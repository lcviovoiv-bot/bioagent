/**
 * Agent-run artifact manifest and scoped access — T16 (P8).
 *
 * The run already records `AgentArtifact` rows (id, runId, ownerUserId,
 * projectId, name, uri, mediaType, sizeBytes, sha256, metadataJson), but nothing
 * asserts that every field a report cites is actually present and well-formed,
 * and there is no dedicated scoped download path. This module closes both:
 *
 *   1. A manifest contract — name, media type, byte size, content hash and an
 *      origin (which worker / native tool / A1 revision produced it) must all
 *      be present and valid before an artifact is considered citable.
 *   2. Scoped access — artifact rows must match the owned run's owner and
 *      project; a stable `artifact:<id>` ref keeps storage details private.
 */
import { prisma } from "@/lib/db";
import { getOwnedRun } from "@/lib/agent/runtime/store";

/** Who/what produced an artifact. `runId` must match the run that recorded it. */
export type ArtifactOrigin =
  | { kind: "worker"; runId: string }
  | { kind: "native-tool"; runId: string; toolName: string }
  | { kind: "a1-output"; runId: string; revision: number };

/** The fields a report-citable artifact must carry, all present and valid. */
export type ArtifactManifest = {
  name: string;
  uri: string;
  mediaType: string;
  sizeBytes: number;
  sha256: string;
  origin: ArtifactOrigin;
};

export type ManifestVerdict = { valid: true } | { valid: false; reasons: string[] };

const SHA256_RE = /^[a-f0-9]{64}$/i;
const ORIGIN_KINDS = new Set(["worker", "native-tool", "a1-output"]);

/**
 * Assert the manifest is complete: hash, mime, bytes and origin all present and
 * well-formed. This is the A16 "hash/mime/bytes/来源齐全" gate — an artifact
 * with a missing or malformed field is not citable.
 */
export function validateArtifactManifest(input: unknown): ManifestVerdict {
  const reasons: string[] = [];
  if (!input || typeof input !== "object") return { valid: false, reasons: ["manifest 必须为对象"] };
  const m = input as Record<string, unknown>;

  if (typeof m.name !== "string" || !m.name.trim()) reasons.push("name 缺失或为空");
  if (typeof m.uri !== "string" || !/^biogenius-artifact:\/\/sha256\/[a-f0-9]{64}$/.test(m.uri)) reasons.push("uri 必须为本地内容哈希引用");
  if (typeof m.mediaType !== "string" || !m.mediaType.trim()) reasons.push("mediaType 缺失或为空");
  if (!Number.isSafeInteger(m.sizeBytes) || Number(m.sizeBytes) < 0) reasons.push("sizeBytes 必须为非负整数");
  if (typeof m.sha256 !== "string" || !SHA256_RE.test(m.sha256)) reasons.push("sha256 必须为 64 位十六进制");

  const origin = m.origin as ArtifactOrigin | undefined;
  if (!origin || typeof origin !== "object") {
    reasons.push("origin 来源缺失");
  } else {
    if (typeof origin.kind !== "string" || !ORIGIN_KINDS.has(origin.kind)) {
      reasons.push(`origin.kind 非法（应为 ${[...ORIGIN_KINDS].join("/")}）`);
    }
    if (typeof origin.runId !== "string" || !origin.runId) reasons.push("origin.runId 缺失");
    if (origin.kind === "native-tool" && (typeof origin.toolName !== "string" || !origin.toolName)) {
      reasons.push("native-tool 来源需 toolName");
    }
    if (origin.kind === "a1-output" && !Number.isSafeInteger(origin.revision)) {
      reasons.push("a1-output 来源需整数 revision");
    }
  }

  return reasons.length ? { valid: false, reasons } : { valid: true };
}

/** Stable, report-citable reference that does not leak the storage uri. */
export function artifactRef(artifactId: string): string {
  return `artifact:${artifactId}`;
}

function publicMetadata(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(publicMetadata);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !/(uri|path|filepath|storage)/i.test(key))
    .map(([key, child]) => [key, publicMetadata(child)]));
}

/** All artifacts of a run the caller owns, oldest first. */
export async function listRunArtifacts(userId: string, runId: string) {
  const run = await getOwnedRun(userId, runId);
  if (!run) return null;
  return prisma.agentArtifact.findMany({ where: { runId, ownerUserId: userId, projectId: run.projectId }, orderBy: { createdAt: "asc" } });
}

/** One artifact of a run the caller owns, by stable id. */
export async function getOwnedArtifact(userId: string, runId: string, artifactId: string) {
  const run = await getOwnedRun(userId, runId);
  if (!run) return null;
  return prisma.agentArtifact.findFirst({ where: { id: artifactId, runId, ownerUserId: userId, projectId: run.projectId } });
}

/** Serialize a Prisma artifact for an API response (BigInt → string). */
export function artifactToJson(artifact: {
  id: string;
  runId: string;
  name: string;
  uri: string;
  mediaType: string;
  sizeBytes: bigint;
  sha256: string;
  metadataJson: string;
  createdAt: Date;
}) {
  return {
    id: artifact.id,
    ref: artifactRef(artifact.id),
    runId: artifact.runId,
    name: artifact.name,
    mediaType: artifact.mediaType,
    sizeBytes: artifact.sizeBytes.toString(),
    sha256: artifact.sha256,
    metadata: (() => { try { return publicMetadata(JSON.parse(artifact.metadataJson || "{}") as unknown); } catch { return {}; } })(),
    createdAt: artifact.createdAt.toISOString(),
  };
}
