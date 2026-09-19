import { mkdir, writeFile } from "fs/promises";
import { createHash } from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { agentAuthorized, agentIdAllowed, agentTokenConfigured } from "@/lib/hpc/agent-auth";
import { jobWorkDir } from "@/lib/files";
import { join } from "path";

type UploadFile = {
  path: string;
  contentBase64: string;
  sha256?: string;
};

type UploadBody = {
  agentId?: string;
  leaseToken?: string;
  files?: UploadFile[];
};

function unauthorized() {
  return NextResponse.json({ error: "agent authentication failed" }, { status: 401 });
}

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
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
  if (files.length === 0) {
    return badRequest("files required");
  }

  const outDir = join(jobWorkDir(job.userId, job.projectId, id), "out");
  await mkdir(outDir, { recursive: true });

  const written: string[] = [];
  const failed: string[] = [];

  for (const file of files) {
    const relPath = String(file.path || "").replace(/^(\.\.\/|\/)+/, "").replace(/\\/g, "/");
    if (!relPath || relPath.includes("..")) {
      failed.push(file.path || "<missing>");
      continue;
    }
    const content = Buffer.from(String(file.contentBase64 || ""), "base64");
    if (file.sha256) {
      const actual = createHash("sha256").update(content).digest("hex");
      if (actual !== file.sha256) {
        failed.push(`${relPath} (sha256 mismatch)`);
        continue;
      }
    }
    const dest = join(outDir, relPath);
    await mkdir(join(dest, ".."), { recursive: true });
    await writeFile(dest, content);
    written.push(relPath);
  }

  return NextResponse.json({ jobId: id, written, failed, outDir });
}
