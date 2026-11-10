import { createHash } from "node:crypto";
import { lstat, mkdir, writeFile } from "node:fs/promises";
import { dirname, extname } from "node:path";

import { prisma } from "@/lib/db";
import { mirrorProjectFileSafe } from "@/lib/biomni/entity-store";
import { blobPath } from "@/lib/files";
import { kernelA1Config } from "./a1-kernel-transport";

/**
 * Collect the upstream A1 kernel's per-turn output files.
 *
 * The kernel's execution sandbox writes results (matplotlib PNGs, tables, logs)
 * into its own work dir; nothing used to come back, so a finished turn showed
 * text only: zero images in chat, nothing in the results dock, and no file the
 * researcher could download. This module snapshots that work dir before a turn,
 * diffs it afterwards, downloads the new/changed files through the kernel's
 * bearer-authenticated `/v1/chat/a1/kernel/file` route and registers each one as
 * a project file (blob + `ProjectFile` row) so `/api/files` and the results dock
 * serve them like any other upload.
 *
 * Paths are stored as `<userId>/<projectId>/out/<conversationId>/<name>`: the
 * conversation segment is what scopes the results dock to the current task.
 */

/** Files bigger than this are left in the sandbox instead of copied into a blob. */
const MAX_ARTIFACT_BYTES = 25 * 1024 * 1024;
const MAX_ARTIFACTS_PER_TURN = 8;
const ARTIFACT_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".svg", ".webp", ".gif", ".pdf",
  ".csv", ".tsv", ".json", ".md", ".txt", ".html", ".xlsx", ".zip",
]);
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".svg", ".webp", ".gif"]);

export type KernelArtifactSnapshot = Map<string, { size: number; mtimeMs: number }>;

export type KernelArtifact = {
  fileId: string;
  name: string;
  relPath: string;
  mime: string;
  size: number;
  kind: "plot" | "output";
};

type KernelFileEntry = { path: string; size: number; mtimeMs: number };

function kernelUrl(path: string): URL | null {
  const config = kernelA1Config();
  if (!config) return null;
  return new URL(path, config.baseUrl);
}

function headers(): Record<string, string> | null {
  const config = kernelA1Config();
  if (!config) return null;
  return { authorization: `Bearer ${config.token}` };
}

/** One request against the kernel route; never throws (artifact capture is best effort). */
async function kernelFetch(path: string, init?: RequestInit): Promise<Response | null> {
  const url = kernelUrl(path);
  const auth = headers();
  if (!url || !auth) return null;
  try {
    return await fetch(url, {
      ...init,
      headers: { ...auth, ...(init?.headers || {}) },
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
  } catch {
    return null;
  }
}

export function kernelArtifactsEnabled(): boolean {
  return kernelA1Config() !== undefined;
}

/** Work-dir inventory `{path: {size, mtimeMs}}`; null when the kernel is unreachable. */
export async function snapshotKernelWorkdir(conversationId?: string): Promise<KernelArtifactSnapshot | null> {
  const query = conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : "";
  const response = await kernelFetch("/v1/chat/a1/kernel/files" + query);
  if (!response || !response.ok) return null;
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return null;
  }
  const files = (payload as { files?: unknown }).files;
  if (!Array.isArray(files)) return null;
  const snapshot: KernelArtifactSnapshot = new Map();
  for (const entry of files) {
    if (!entry || typeof entry !== "object") continue;
    const path = (entry as { path?: unknown }).path;
    const size = (entry as { size?: unknown }).size;
    const mtimeMs = (entry as { mtimeMs?: unknown }).mtimeMs;
    if (typeof path !== "string" || typeof size !== "number") continue;
    snapshot.set(path, {
      size,
      mtimeMs: typeof mtimeMs === "number" ? mtimeMs : 0,
    });
  }
  return snapshot;
}

async function downloadKernelFile(path: string, conversationId?: string): Promise<Buffer | null> {
  const query =
    `?path=${encodeURIComponent(path)}` +
    (conversationId ? `&conversationId=${encodeURIComponent(conversationId)}` : "");
  const response = await kernelFetch(`/v1/chat/a1/kernel/file${query}`);
  if (!response || !response.ok) return null;
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > MAX_ARTIFACT_BYTES) return null;
  try {
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.byteLength > 0 && bytes.byteLength <= MAX_ARTIFACT_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * A5-b: a conversation only collects its own subtree. Paths from the legacy
 * shared layout (no `conversations/` prefix) are still accepted so an in-flight
 * upgrade does not lose already-produced results.
 */
function conversationScoped(path: string, conversationId: string): boolean {
  if (!path.startsWith("conversations/")) return true;
  return path.startsWith(`conversations/${conversationId}/`);
}

function mimeFor(name: string): string {
  const ext = extname(name).toLowerCase();
  switch (ext) {
    case ".png": return "image/png";
    case ".jpg":
    case ".jpeg": return "image/jpeg";
    case ".svg": return "image/svg+xml";
    case ".webp": return "image/webp";
    case ".gif": return "image/gif";
    case ".pdf": return "application/pdf";
    case ".csv": return "text/csv";
    case ".tsv": return "text/tab-separated-values";
    case ".json": return "application/json";
    case ".md": return "text/plain";
    case ".txt": return "text/plain";
    case ".html": return "text/html";
    case ".xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case ".zip": return "application/zip";
    default: return "application/octet-stream";
  }
}

function artifactName(path: string): string {
  const base = path.split("/").filter(Boolean).pop() || "result";
  const safe = base.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[.]+/, "").slice(0, 120);
  return safe || "result";
}

function isCandidate(entry: KernelFileEntry, before: KernelArtifactSnapshot | null): boolean {
  const ext = extname(entry.path).toLowerCase();
  if (!ARTIFACT_EXTENSIONS.has(ext)) return false;
  if (entry.size <= 0 || entry.size > MAX_ARTIFACT_BYTES) return false;
  // Sandbox scratch: hidden temp files and pip/ipython caches are not results.
  if (entry.path.split("/").some((segment) => segment.startsWith(".") || segment === "__pycache__")) return false;
  if (!before) return false;
  const prior = before.get(entry.path);
  if (!prior) return true;
  // Touched (rewritten) during the turn, e.g. the same plot name regenerated.
  return prior.size !== entry.size || entry.mtimeMs > prior.mtimeMs;
}

function rank(entry: KernelFileEntry): number {
  return IMAGE_EXTENSIONS.has(extname(entry.path).toLowerCase()) ? 0 : 1;
}

/** True when the registered blob exists with exactly the bytes we just fetched. */
async function blobMatches(relPath: string, bytes: Buffer): Promise<boolean> {
  try {
    const info = await lstat(blobPath(relPath.split("/")));
    return info.isFile() && Number(info.size) === bytes.byteLength;
  } catch {
    return false;
  }
}

async function writeArtifactBlob(relPath: string, bytes: Buffer): Promise<void> {
  const full = blobPath(relPath.split("/"));
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, bytes);
}

/**
 * Register one downloaded result. Re-running the same task rewrites the same
 * relPath instead of piling up duplicate rows for the dock.
 *
 * A row whose blob disappeared (deploy moved the data dir, manual cleanup,
 * partial restore) is repaired from the kernel bytes instead of being skipped
 * just because metadata matched: otherwise preview/download keep 404ing for a
 * file the dock still lists.
 */
async function registerArtifact(input: {
  userId: string;
  projectId: string;
  conversationId: string;
  name: string;
  bytes: Buffer;
}): Promise<KernelArtifact> {
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const ext = extname(input.name).toLowerCase();
  const relPath = [input.userId, input.projectId, "out", input.conversationId, input.name].join("/");
  const kind = IMAGE_EXTENSIONS.has(ext) ? "plot" : "output";
  const mime = mimeFor(input.name);
  const size = BigInt(input.bytes.byteLength);

  const existing = await prisma.projectFile.findFirst({ where: { projectId: input.projectId, relPath } });
  if (existing) {
    const metadataChanged = existing.sha256 !== sha256 || existing.size !== size;
    // Repair the bytes when metadata changed OR the blob is gone.
    if (metadataChanged || !(await blobMatches(relPath, input.bytes))) {
      await writeArtifactBlob(relPath, input.bytes);
    }
    if (metadataChanged) {
      await prisma.projectFile.update({
        where: { id: existing.id },
        data: { size, sha256, mime, kind, name: input.name },
      });
    }
    await rememberKernelFile({
      id: existing.id,
      projectId: input.projectId,
      userId: input.userId,
      name: input.name,
      mime,
      size,
      sha256,
      relPath,
      createdAt: existing.createdAt,
    });
    return { fileId: existing.id, name: input.name, relPath, mime, size: input.bytes.byteLength, kind };
  }

  await writeArtifactBlob(relPath, input.bytes);
  const row = await prisma.projectFile.create({
    data: {
      projectId: input.projectId,
      kind,
      name: input.name,
      relPath,
      mime,
      size,
      sha256,
      uploadMethod: "kernel",
    },
  });
  await rememberKernelFile({
    id: row.id,
    projectId: input.projectId,
    userId: input.userId,
    name: input.name,
    mime,
    size,
    sha256,
    relPath,
    createdAt: row.createdAt,
  });
  return { fileId: row.id, name: input.name, relPath, mime, size: input.bytes.byteLength, kind };
}

async function rememberKernelFile(file: {
  id: string;
  projectId: string;
  userId: string;
  name: string;
  mime: string;
  size: bigint;
  sha256: string;
  relPath: string;
  createdAt: Date;
}): Promise<void> {
  const project = await prisma.project.findUnique({
    where: { id: file.projectId },
    select: { id: true, userId: true, name: true, description: true, createdAt: true },
  });
  if (!project) return;
  await mirrorProjectFileSafe(
    { ...file, uploadMethod: "kernel" },
    { userId: file.userId, project },
  );
}

/**
 * Diff the kernel work dir against `before`, download this turn's results and
 * register them as project files. Returns an empty list when the kernel is not
 * configured, is unreachable, or produced nothing new — a turn must never fail
 * because artifact capture did.
 *
 * `inputNames` are the staged inputs for this turn (they were written before the
 * snapshot and are not results of it).
 */
export async function collectKernelTurnArtifacts(input: {
  userId: string;
  projectId: string;
  conversationId: string;
  before: KernelArtifactSnapshot | null;
  inputNames?: string[];
}): Promise<KernelArtifact[]> {
  if (!input.before || !kernelArtifactsEnabled()) return [];
  const after = await snapshotKernelWorkdir(input.conversationId);
  if (!after) return [];
  const skip = new Set((input.inputNames || []).filter(Boolean));
  const entries: KernelFileEntry[] = [];
  for (const [path, meta] of after) {
    if (!conversationScoped(path, input.conversationId)) continue;
    const base = path.split("/").filter(Boolean).pop() || "";
    if (skip.has(base) || skip.has(path)) continue;
    const entry = { path, size: meta.size, mtimeMs: meta.mtimeMs };
    if (isCandidate(entry, input.before)) entries.push(entry);
  }
  entries.sort((a, b) => rank(a) - rank(b) || b.mtimeMs - a.mtimeMs);
  const collected: KernelArtifact[] = [];
  for (const entry of entries.slice(0, MAX_ARTIFACTS_PER_TURN)) {
    const bytes = await downloadKernelFile(entry.path, input.conversationId);
    if (!bytes) continue;
    try {
      collected.push(await registerArtifact({
        userId: input.userId,
        projectId: input.projectId,
        conversationId: input.conversationId,
        name: artifactName(entry.path),
        bytes,
      }));
    } catch {
      /* A single unwritable result must not lose the rest of the turn's files. */
    }
  }
  return collected;
}

/** `/api/files/{userId}/{projectId}/...` download URL for one artifact. */
export function artifactHref(relPath: string): string {
  const encoded = relPath.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  return `/api/files/${encoded}`;
}

/** Header of the platform-authored result-file list appended to the answer. */
export const KERNEL_RESULT_SECTION_HEADER = "【本轮结果文件（平台实际收集）】";

/** A filename-looking mention inside the model answer, with a result extension. */
const MENTIONED_FILE_RE =
  /\b([A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.(?:png|jpe?g|svg|webp|gif|pdf|csv|tsv|json|md|txt|html|xlsx|zip))\b/gi;

/** Filenames mentioned in the answer text, first occurrence order, de-duplicated. */
export function mentionedFileNames(reply: string): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const match of reply.matchAll(MENTIONED_FILE_RE)) {
    const name = match[1];
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

/**
 * Q6: the answer's result-file list comes from the platform's actual
 * `collectKernelTurnArtifacts` output, not from model prose. Any filename the
 * model mentions that this turn did not produce is labelled 未生成 — but a
 * staged input file (or a known project input) is never called "未生成" just
 * because the model referred to it while analysing it.
 *
 * Returns "" when there is nothing to report (no artifacts and no invented
 * names); otherwise the section, ready to append to the answer.
 */
export function formatKernelResultSection(input: {
  reply: string;
  artifacts: Array<Pick<KernelArtifact, "name">>;
  /** Files staged into the kernel for this turn (they are inputs, not results). */
  inputNames?: string[];
  /** Known project inputs (all kinds except output/plot) — never labelled 未生成. */
  knownInputNames?: string[];
}): string {
  const actual = new Set(input.artifacts.map((artifact) => artifact.name.toLowerCase()));
  const excluded = new Set(
    [...(input.inputNames ?? []), ...(input.knownInputNames ?? [])].map((name) => name.toLowerCase()),
  );
  const missing = mentionedFileNames(input.reply).filter(
    (name) => !actual.has(name.toLowerCase()) && !excluded.has(name.toLowerCase()),
  );
  if (!input.artifacts.length && !missing.length) return "";
  const lines = [KERNEL_RESULT_SECTION_HEADER];
  for (const artifact of input.artifacts) lines.push(`- ${artifact.name}`);
  for (const name of missing) lines.push(`- ${name}（未生成）`);
  return lines.join("\n");
}

/** Append a platform section to the answer without trailing blank lines. */
export function appendKernelResultSection(reply: string, section: string): string {
  if (!section) return reply;
  const trimmed = reply.trimEnd();
  return trimmed ? `${trimmed}\n\n${section}` : section;
}

export function isImageArtifact(artifact: { mime: string; name: string }): boolean {
  return artifact.mime.startsWith("image/") || IMAGE_EXTENSIONS.has(extname(artifact.name).toLowerCase());
}
