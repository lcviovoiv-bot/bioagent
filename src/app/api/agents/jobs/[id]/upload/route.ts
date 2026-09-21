import { mkdir, writeFile } from "fs/promises";
import { createHash } from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { agentAuthorized, agentIdAllowed, agentTokenConfigured } from "@/lib/hpc/agent-auth";
import { jobWorkDir } from "@/lib/files";
import { directUploadLimitBytes, logAgentEvent, tokenHash } from "@/lib/hpc/agent-channel";
import { join } from "path";

type UploadFile = {
  path: string;
  contentBase64?: string;
  sha256?: string;
  sizeBytes?: number;
};

type ArtifactReference = {
  path: string;
  sizeBytes?: number;
  sha256?: string;
  ref: string;
};

type ManifestEntry = {
  path: string;
  sizeBytes?: number;
  sha256?: string;
  ref?: string;
};

type UploadBody = {
  agentId?: string;
  leaseToken?: string;
  manifest?: ManifestEntry[];
  files?: UploadFile[];
  references?: ArtifactReference[];
};

const SHA256_RE = /^[a-f0-9]{64}$/i;
/** Large artifacts may arrive as shared-storage (share://) or HPC-path (hpc://) refs. */
const REF_SCHEME_RE = /^(share|hpc):\/\//;

function unauthorized() {
  return NextResponse.json({ error: "agent authentication failed" }, { status: 401 });
}

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

function sanitizePath(raw: string): string | null {
  const rel = String(raw || "").replace(/^(\.\.\/|\/)+/, "").replace(/\\/g, "/");
  if (!rel) return null;
  if (rel.split("/").some((segment) => segment === "..")) return null;
  return rel;
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!agentTokenConfigured()) {
    return NextResponse.json({ error: "agent channel is not configured" }, { status: 503 });
  }
  if (!agentAuthorized(req)) return unauthorized();

  const body = (await req.json().catch(() => ({}))) as UploadBody;
  const agentId = String(body.agentId || "");
  if (!agentIdAllowed(agentId) || !body.leaseToken) {
    return NextResponse.json({ error: "invalid agent claim" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const job = await prisma.job.findFirst({
    where: {
      id,
      adapter: "hpc-agent",
      agentId,
      agentLeaseToken: body.leaseToken,
      status: { in: ["queued", "running", "staging_out"] },
    },
    select: { userId: true, projectId: true },
  });
  if (!job) {
    return NextResponse.json({ error: "job claim expired or not found" }, { status: 409 });
  }

  const files = Array.isArray(body.files) ? body.files : [];
  const references = Array.isArray(body.references) ? body.references : [];
  const manifest = Array.isArray(body.manifest) ? body.manifest : [];
  const limit = directUploadLimitBytes();

  const outDir = join(jobWorkDir(job.userId, job.projectId, id), "out");
  await mkdir(outDir, { recursive: true });

  const written: string[] = [];
  const referenced: Array<{ path: string; sizeBytes: number; sha256: string; ref: string }> = [];
  const failed: Array<{ path: string; reason: string }> = [];
  const failedPaths = new Set<string>();
  const recordFailed = (path: string, reason: string) => {
    if (failedPaths.has(path)) return;
    failedPaths.add(path);
    failed.push({ path, reason });
  };

  // Direct uploads: only below a strict bounded size, and sha256 is mandatory
  // so the cloud verifies before persisting. Older agents always send sha256,
  // so this stays protocol-backward-safe.
  for (const file of files) {
    const relPath = sanitizePath(String(file.path || ""));
    if (!relPath) {
      recordFailed(file.path || "<missing>", "invalid path");
      continue;
    }
    const sha256 = String(file.sha256 || "").toLowerCase();
    if (!SHA256_RE.test(sha256)) {
      recordFailed(file.path, "sha256 required for direct upload");
      continue;
    }
    if (Number(file.sizeBytes) > limit) {
      recordFailed(file.path, "exceeds direct upload limit; use shared storage reference");
      continue;
    }
    const content = Buffer.from(String(file.contentBase64 || ""), "base64");
    if (content.length > limit) {
      recordFailed(file.path, "exceeds direct upload limit; use shared storage reference");
      continue;
    }
    const actual = createHash("sha256").update(content).digest("hex");
    if (actual !== sha256) {
      recordFailed(file.path, "sha256 mismatch");
      continue;
    }
    const dest = join(outDir, relPath);
    await mkdir(join(dest, ".."), { recursive: true });
    await writeFile(dest, content);
    written.push(relPath);
  }

  // Large artifacts arrive as shared/object storage references (share://,
  // hpc://), never as base64 through the control plane.
  for (const ref of references) {
    const relPath = sanitizePath(String(ref.path || ""));
    const refUri = String(ref.ref || "");
    const sha256 = String(ref.sha256 || "").toLowerCase();
    if (!relPath || !REF_SCHEME_RE.test(refUri) || !SHA256_RE.test(sha256)) {
      recordFailed(ref.path || "<missing>", "invalid reference (path/sha256/ref scheme)");
      continue;
    }
    referenced.push({
      path: relPath,
      sizeBytes: Math.max(0, Number(ref.sizeBytes || 0)),
      sha256,
      ref: refUri,
    });
  }

  // Manifest-first completeness: every manifest entry must be delivered either
  // as direct content or via a shared-storage reference covering the same path.
  // Anything missing means the job must not be reported completed.
  const writtenSet = new Set(written);
  const referencedSet = new Set(referenced.map((entry) => entry.path));
  const missingManifest = new Set<string>();
  for (const entry of manifest) {
    const relPath = sanitizePath(String(entry.path || ""));
    if (!relPath) {
      missingManifest.add(String(entry.path || ""));
      recordFailed(String(entry.path || ""), "invalid manifest path");
      continue;
    }
    const covered = writtenSet.has(relPath) || referencedSet.has(relPath);
    if (!covered) {
      missingManifest.add(relPath);
      recordFailed(relPath, "not delivered (neither direct content nor shared-storage reference)");
    }
  }
  const manifestComplete = missingManifest.size === 0;
  const verifiedManifest = manifest.map((entry) => ({
    path: sanitizePath(String(entry.path || "")),
    sizeBytes: Math.max(0, Number(entry.sizeBytes || 0)),
    sha256: String(entry.sha256 || "").toLowerCase(),
    ref: entry.ref ? String(entry.ref) : undefined,
  }));

  await prisma.job.update({
    where: { id },
    data: {
      agentArtifactsJson: JSON.stringify({
        manifestComplete: manifestComplete && failed.length === 0,
        manifest: verifiedManifest,
        written,
        referenced,
      }),
    },
  });

  await logAgentEvent({
    event: "upload",
    agentId,
    jobId: id,
    leaseTokenHash: tokenHash(String(body.leaseToken)),
    detail: {
      manifestCount: manifest.length,
      written,
      referencedPaths: referenced.map((entry) => entry.path),
      failed,
      manifestComplete,
    },
  });

  return NextResponse.json({
    jobId: id,
    written,
    referenced,
    failed,
    manifestComplete: manifestComplete && failed.length === 0,
    outDir,
  });
}
