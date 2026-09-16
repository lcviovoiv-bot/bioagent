import { execFile } from "child_process";
import { promisify } from "util";
import { join } from "path";
import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { jobWorkDir } from "@/lib/files";
import { readFile } from "fs/promises";

const exec = promisify(execFile);

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await ctx.params;
  const job = await prisma.job.findFirst({ where: { id, userId } });
  if (!job) return NextResponse.json({ error: "not found" }, { status: 404 });
  const dir = jobWorkDir(job.userId, job.projectId, job.id);
  const dest = join(dir, "delivery.tgz");
  try {
    await exec("tar", ["-czf", dest, "-C", dir, "out"]);
    const buf = await readFile(dest);
    return new NextResponse(buf, {
      headers: {
        "Content-Type": "application/gzip",
        "Content-Disposition": `attachment; filename="${id}-delivery.tgz"`,
      },
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "pack failed" }, { status: 400 });
  }
}
