/**
 * One way to publish a produced file into the results dock (W2).
 *
 * Two channels produce files — the A1 kernel turn collector
 * (`biomni/kernel-artifacts.ts`) and the worker's run artifacts
 * (`agent/runtime/artifact-publish.ts`) — and before this each wrote its own
 * `ProjectFile` row. That is how a run could finish with artifacts that the
 * results dock never listed: only the kernel channel knew how to register one.
 *
 * The rule now: both channels call `registerPublishedFile`, and publication is
 * idempotent on `(projectId, relPath)`:
 *   - same bytes (same sha256)      → the existing row is reused, nothing added;
 *   - different bytes (new sha256)  → the same row is updated in place;
 *   - blob missing though the row says it exists → bytes are rewritten, because
 *     otherwise preview/download keep 404ing for a file the dock still lists.
 *
 * Paths are `<userId>/<projectId>/out/<conversationId>/<name>`: the conversation
 * segment is what scopes the results dock to one task (`/api/projects?conversationId=`).
 */

import { createHash } from "node:crypto";
import { lstat, mkdir, writeFile } from "node:fs/promises";
import { dirname, extname } from "node:path";

import { prisma } from "@/lib/db";
import { blobPath } from "@/lib/files";

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".svg", ".webp", ".gif"]);

/** `created` = new row, `updated` = row rewritten or blob repaired, `unchanged` = identical. */
export type PublishStatus = "created" | "updated" | "unchanged";

export type PublishedFile = {
  fileId: string;
  relPath: string;
  name: string;
  mime: string;
  kind: "plot" | "output";
  size: number;
  sha256: string;
  status: PublishStatus;
};

export type RegisterPublishedFileInput = {
  userId: string;
  projectId: string;
  /** `<userId>/<projectId>/out/<conversationId>/<name>` — see `publishedRelPath`. */
  relPath: string;
  name: string;
  mime: string;
  bytes: Buffer;
  /** Expected hash; the bytes are re-hashed and a mismatch is refused. */
  sha256?: string;
  /** Provenance for the results dock: `agent-artifact:<id>` | `kernel-turn:<cid>`. */
  sourceRef?: string;
  uploadMethod?: string;
};

/** The one path convention both publish channels share. */
export function publishedRelPath(input: {
  userId: string;
  projectId: string;
  conversationId: string;
  name: string;
}): string {
  return [input.userId, input.projectId, "out", input.conversationId, input.name].join("/");
}

/** True when the registered blob exists with exactly the bytes we are about to publish. */
async function blobMatches(relPath: string, bytes: Buffer): Promise<boolean> {
  try {
    const info = await lstat(blobPath(relPath.split("/")));
    return info.isFile() && Number(info.size) === bytes.byteLength;
  } catch {
    return false;
  }
}

async function writeBlob(relPath: string, bytes: Buffer): Promise<void> {
  const full = blobPath(relPath.split("/"));
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, bytes);
}

/**
 * Register a produced file idempotently. Throws only when the caller's claimed
 * sha256 does not describe the bytes it passed (an integrity boundary); a
 * rejected publish is the caller's to report, never silently accepted.
 */
export async function registerPublishedFile(input: RegisterPublishedFileInput): Promise<PublishedFile> {
  const computed = createHash("sha256").update(input.bytes).digest("hex");
  if (input.sha256 && input.sha256 !== computed) throw new Error("published_file_sha_mismatch");
  const sha256 = computed;
  const size = BigInt(input.bytes.byteLength);
  const ext = extname(input.name).toLowerCase();
  const kind: "plot" | "output" = IMAGE_EXTENSIONS.has(ext) ? "plot" : "output";
  const sourceRef = input.sourceRef ?? "";

  const existing = await prisma.projectFile.findFirst({
    where: { projectId: input.projectId, relPath: input.relPath },
  });

  if (existing) {
    const metadataChanged =
      existing.sha256 !== sha256 || existing.size !== size || existing.mime !== input.mime || existing.kind !== kind;
    // Repair the bytes when metadata changed OR the blob is gone.
    const repairedBlob = metadataChanged || !(await blobMatches(input.relPath, input.bytes));
    if (repairedBlob) await writeBlob(input.relPath, input.bytes);
    if (metadataChanged || (sourceRef && existing.sourceRef !== sourceRef)) {
      await prisma.projectFile.update({
        where: { id: existing.id },
        data: {
          size,
          sha256,
          mime: input.mime,
          kind,
          name: input.name,
          byteFidelity: "generated",
          ...(sourceRef ? { sourceRef } : {}),
        },
      });
    }
    return {
      fileId: existing.id,
      relPath: input.relPath,
      name: input.name,
      mime: input.mime,
      kind,
      size: input.bytes.byteLength,
      sha256,
      status: repairedBlob || metadataChanged ? "updated" : "unchanged",
    };
  }

  await writeBlob(input.relPath, input.bytes);
  const row = await prisma.projectFile.create({
    data: {
      projectId: input.projectId,
      kind,
      name: input.name,
      relPath: input.relPath,
      mime: input.mime,
      size,
      sha256,
      uploadMethod: input.uploadMethod ?? "agent",
      byteFidelity: "generated",
      sourceRef,
    },
  });
  return {
    fileId: row.id,
    relPath: input.relPath,
    name: input.name,
    mime: input.mime,
    kind,
    size: input.bytes.byteLength,
    sha256,
    status: "created",
  };
}
