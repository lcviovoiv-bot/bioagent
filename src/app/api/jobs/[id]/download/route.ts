import { spawn } from "child_process";
import { createHash } from "crypto";
import { createReadStream } from "fs";
import { access, constants, copyFile, mkdir } from "fs/promises";
import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { jobWorkDir } from "@/lib/files";
import { createGatewayClient } from "@/lib/hpc/gateway";
import { assertHisProvisioned } from "@/lib/hpc/his";
import { deliveryProcessStream } from "@/lib/hpc/delivery-stream";
import { readEuAiActControls } from "@/lib/runtime/eu-ai-act";
import { attachAiExportDeclaration } from "@/lib/runtime/eu-ai-act-export";
import { aiDeclarationHeaders } from "@/lib/runtime/eu-ai-act-view";
import { dirname, join } from "path";

type ReferencedArtifact = { path: string; sha256: string; ref: string };

async function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(path);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function safeRelSegments(raw: string): string[] {
  const segments = raw.replace(/\\/g, "/").split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error(`非法产物路径：${raw}`);
  }
  return segments;
}

/**
 * Large agent artifacts are delivered as shared-storage references
 * (share://agentId/jobId/relpath) instead of base64 through the control
 * plane. Materialize them into the local out/ (with SHA-256 verification) so
 * the streamed tarball is the complete verified delivery — never a package
 * that silently omits the big files.
 */
async function materializeSharedReferences(job: {
  userId: string;
  projectId: string;
  id: string;
  agentArtifactsJson: string;
}) {
  let envelope: { referenced?: ReferencedArtifact[] } = {};
  try {
    envelope = JSON.parse(job.agentArtifactsJson || "{}") as typeof envelope;
  } catch {
    envelope = {};
  }
  const references = Array.isArray(envelope.referenced) ? envelope.referenced : [];
  if (references.length === 0) return;
  const root = process.env.BIOGENIUS_SHARED_ARTIFACT_ROOT?.trim();
  if (!root) {
    throw new Error("BIOGENIUS_SHARED_ARTIFACT_ROOT 未配置：share:// 引用产物无法物化，拒绝不完整的交付包");
  }
  const dir = jobWorkDir(job.userId, job.projectId, job.id);
  for (const ref of references) {
    if (ref.ref.startsWith("hpc://")) {
      throw new Error(`hpc:// 引用仍留在超算侧，无法交付：${ref.path}（请先把该产物发布到共享存储）`);
    }
    if (!ref.ref.startsWith("share://")) {
      throw new Error(`未知的产物引用协议：${ref.ref}`);
    }
    const refSegments = safeRelSegments(ref.ref.slice("share://".length));
    if (refSegments.length < 3) {
      throw new Error(`非法共享存储引用：${ref.ref}`);
    }
    // POSIX path for the cluster side; never path.join — the ref may live on a
    // remote host and a Windows join would emit backslashes into the SSH call.
    const source = `${root.replace(/\/+$/, "")}/${refSegments.join("/")}`;
    const dest = join(dir, "out", ...safeRelSegments(ref.path));
    await mkdir(dirname(dest), { recursive: true });
    let fetched = false;
    try {
      await access(source, constants.R_OK);
      await copyFile(source, dest);
      fetched = true;
    } catch {
      // Not a local mount — the shared root lives cluster-side; pull it over
      // the SSH gateway. scp keeps the bytes binary-safe (exec would not).
    }
    if (!fetched) {
      let client: ReturnType<typeof createGatewayClient>;
      try {
        // assertHisProvisioned throws when the gateway env is missing; it also
        // narrows HisConfig | null to HisConfig for createGatewayClient.
        client = createGatewayClient(assertHisProvisioned());
      } catch {
        throw new Error("共享存储不可本地读取且 HPC 网关未配置，无法拉取 share:// 产物");
      }
      // download is optional on the client type (test fakes may omit it), but
      // the SSH gateway always implements it. Fail loudly rather than skip the
      // fetch and then report a misleading SHA-256 mismatch.
      if (!client.download) {
        throw new Error("HPC 网关不支持下载，无法拉取 share:// 产物");
      }
      const result = await client.download(source, dest);
      if (result.code !== 0) {
        throw new Error(`共享产物经 SSH 拉取失败：${ref.path} ${result.stderr.trim().slice(-300)}`);
      }
    }
    if ((await sha256File(dest)) !== ref.sha256.toLowerCase()) {
      throw new Error(`共享产物 SHA-256 校验失败：${ref.path}`);
    }
  }
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await ctx.params;
  const job = await prisma.job.findFirst({ where: { id, userId } });
  if (!job) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (job.status !== "completed") {
    return NextResponse.json({ error: "delivery is available only after verified completion" }, { status: 409 });
  }
  const dir = jobWorkDir(job.userId, job.projectId, job.id);
  try {
    await materializeSharedReferences(job);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "artifact staging failed" }, { status: 502 });
  }
  // B6-7: when the deployment enables EU AI Act transparency controls, the
  // delivery package carries a bilingual AI declaration. Written before the tar
  // so the file is part of the same verified package; `access()` below still
  // reports a missing out/ directory exactly as before.
  const euAiAct = readEuAiActControls();
  await attachAiExportDeclaration(join(dir, "out"), euAiAct.enabled);
  try {
    await access(`${dir}/out`);
    const tar = spawn("tar", ["-czf", "-", "-C", dir, "out"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stream = deliveryProcessStream(tar, req.signal);
    return new NextResponse(stream, {
      headers: {
        "Content-Type": "application/gzip",
        "Content-Disposition": `attachment; filename="${id}-delivery.tgz"`,
        "Cache-Control": "no-store",
        ...aiDeclarationHeaders(euAiAct.enabled),
      },
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "pack failed" }, { status: 400 });
  }
}
