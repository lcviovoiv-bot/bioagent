import { NextResponse } from "next/server";
import { readFile } from "fs/promises";
import { join } from "path";
import { resolveUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ensureProject } from "@/lib/hpc/jobs";
import { projectDataReport, profileTableFile } from "@/lib/data/profile";
import { summarizeDataReport } from "@/lib/data/summarize";

export async function POST(req: Request) {
  const userId = await resolveUserId(req, { fallbackDemo: false });
  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const project = await ensureProject(userId);
  const body = (await req.json().catch(() => ({}))) as { llm?: boolean };
  const files = await prisma.projectFile.findMany({
    where: { projectId: project.id, kind: { in: ["input", "counts", "metadata", "table"] } },
    orderBy: { createdAt: "desc" },
    take: 20,
  });

  const profiles = [];
  for (const f of files) {
    if (!/\.(tsv|csv|txt)$/i.test(f.name)) continue;
    try {
      const text = await readFile(join(process.cwd(), "blobs", f.relPath), "utf8");
      profiles.push(profileTableFile({ name: f.name, text, declaredKind: f.kind as "counts" | "metadata" | "table" | "input" }));
    } catch {
      /* skip unreadable */
    }
  }

  const report = projectDataReport(profiles);
  const llm =
    body.llm === false
      ? { reply: report.headline, tokenFen: 0 }
      : await summarizeDataReport(report);

  return NextResponse.json({
    report: {
      headline: report.headline,
      readyFor: report.readyFor,
      crossIssues: report.crossIssues,
      profiles: report.profiles.map(({ cleanedText: _c, ...rest }) => rest),
    },
    assistant: llm.reply,
    tokenFen: llm.tokenFen,
  });
}
