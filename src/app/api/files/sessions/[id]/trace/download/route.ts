import { NextResponse } from "next/server";
import JSZip from "jszip";

import { collectKernelTraceNotebooks } from "@/lib/agent/biomni/kernel-artifacts";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { contentDisposition, readOwnedBlob, safeBlobSegments } from "@/lib/file-download";
import { isHiddenRunArtifact } from "@/lib/files/hidden-artifacts";

/**
 * B4b: conversation-level execution notebook (trace) download.
 *
 * Upstream exposes `GET /v2/files/sessions/{session_id}/trace/download`:
 * one notebook is served as `.ipynb`, several workers' notebooks come back as
 * a `.zip`, and a session that never ran code answers 404 — the UI turns that
 * into "trace not available yet". `execution_trace*.ipynb` is deliberately
 * hidden from the results file list (`hidden-artifacts.ts`), but the bytes are
 * still downloadable here, which is the only entry point for them.
 *
 * The notebook is located in two places:
 *   a. `ProjectFile` rows under `<project>/out/<conversationId>/` (rows written
 *      by whichever channel published the notebook);
 *   b. the A1 kernel work dir, for notebooks a turn produced but the collector
 *      did not register (`.ipynb` is not in `ARTIFACT_EXTENSIONS`).
 * An unconfigured or unreachable kernel means "not found", never a 500.
 */

const NOTEBOOK_MIME = "application/x-ipynb+json";
const ZIP_MIME = "application/zip";
/** Fixed epoch so the same notebook set always produces the same zip bytes. */
const ZIP_ENTRY_DATE = new Date(Date.UTC(1980, 0, 2, 0, 0, 0));
const CONVERSATION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

type TraceNotebook = { name: string; bytes: Buffer };

function unavailable(): NextResponse {
  return NextResponse.json({ error: "trace_not_available" }, { status: 404 });
}

function uniqueEntryName(name: string, used: Set<string>): string {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let suffix = 2;
  let candidate = `${stem}-${suffix}${ext}`;
  while (used.has(candidate)) {
    suffix += 1;
    candidate = `${stem}-${suffix}${ext}`;
  }
  used.add(candidate);
  return candidate;
}

/** Notebooks already published into the task's results subtree. */
async function registeredNotebooks(
  userId: string,
  conversation: { id: string; projectId: string | null },
): Promise<TraceNotebook[]> {
  if (!conversation.projectId) return [];
  const rows = await prisma.projectFile.findMany({
    where: {
      projectId: conversation.projectId,
      relPath: { contains: `/out/${conversation.id}/` },
    },
    select: { name: true, relPath: true },
    orderBy: { createdAt: "asc" },
  });
  const notebooks: TraceNotebook[] = [];
  for (const row of rows) {
    // Same predicate as the results-list filter, applied to the basename only.
    if (!isHiddenRunArtifact(row.name || row.relPath)) continue;
    const segments = safeBlobSegments(row.relPath);
    // A shared project can hold rows owned by other members; this route only
    // serves the caller's own conversation, so never cross the blob boundary.
    if (!segments || segments[0] !== userId) continue;
    const bytes = await readOwnedBlob({ userId, segments });
    if (!bytes) continue;
    const fallback = segments[segments.length - 1] || "execution_trace.ipynb";
    const name = (row.name || fallback).replace(/[\\/]/g, "_");
    notebooks.push({ name, bytes });
  }
  return notebooks;
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  if (!CONVERSATION_ID_RE.test(id)) return unavailable();

  // Owner-only and existence-hiding: another user's session is 404, never 403.
  const conversation = await prisma.conversation.findFirst({
    where: { id, userId },
    select: { id: true, projectId: true },
  });
  if (!conversation) return unavailable();

  let notebooks = await registeredNotebooks(userId, conversation);
  if (notebooks.length === 0) {
    // Best effort: an unconfigured kernel returns [] rather than throwing.
    notebooks = await collectKernelTraceNotebooks(conversation.id);
  }
  if (notebooks.length === 0) return unavailable();

  const used = new Set<string>();
  if (notebooks.length === 1) {
    const name = uniqueEntryName(notebooks[0].name, used);
    return new NextResponse(new Uint8Array(notebooks[0].bytes), {
      headers: {
        "Content-Type": NOTEBOOK_MIME,
        "Content-Disposition": contentDisposition(name),
        "Content-Length": String(notebooks[0].bytes.byteLength),
        "Cache-Control": "no-store",
      },
    });
  }

  const zip = new JSZip();
  for (const notebook of notebooks) {
    zip.file(uniqueEntryName(notebook.name, used), notebook.bytes, {
      date: ZIP_ENTRY_DATE,
      createFolders: false,
    });
  }
  const zipBytes = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  return new NextResponse(new Uint8Array(zipBytes), {
    headers: {
      "Content-Type": ZIP_MIME,
      "Content-Disposition": contentDisposition(`execution_trace_${conversation.id}.zip`),
      "Content-Length": String(zipBytes.byteLength),
      "Cache-Control": "no-store",
    },
  });
}
