import { NextResponse } from "next/server";
import { readFile } from "fs/promises";
import { join } from "path";
import { requireLinkedUser } from "@/lib/control/session-user";
import { ensureProject } from "@/lib/hpc/jobs";
import { projectDataReport, profileTableFile } from "@/lib/data/profile";
import { summarizeDataReport } from "@/lib/data/summarize";
import { pairFastqFiles, fastqPairSummary } from "@/lib/data/fastq";
import { isFastqFilename } from "@/lib/files";
import { listInspectionFiles } from "@/lib/uploads/project-files";
import { ProjectScopeError } from "@/lib/projects/access";
import { readRequestProjectId } from "@/lib/projects/request-scope";

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const body = (await req.json().catch(() => ({}))) as {
    llm?: boolean;
    projectId?: string;
    project_id?: string;
  };
  const projectId = readRequestProjectId(body.projectId, body.project_id);
  if (projectId === "invalid") return NextResponse.json({ error: "invalid_project_id" }, { status: 400 });
  let project;
  try {
    project = await ensureProject(userId, { projectId });
  } catch (e) {
    if (e instanceof ProjectScopeError) {
      return NextResponse.json({ code: e.code, error: e.message }, { status: e.status });
    }
    throw e;
  }
  const files = await listInspectionFiles(project.id);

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
      : await summarizeDataReport(report, req.signal);

  // Raw reads never reached this report before: a project holding only FASTQ
  // answered "nothing to inspect" and the assistant never proposed the FASTQ
  // pipeline. Report them alongside the tables.
  const fastqFiles = files
    .filter((f) => f.kind === "fastq" || isFastqFilename(f.name))
    .map((f) => ({ id: f.id, name: f.name, relPath: f.relPath, size: 0 }));
  const fastqPairs = pairFastqFiles(fastqFiles);

  return NextResponse.json({
    report: {
      headline: report.headline,
      readyFor: report.readyFor,
      crossIssues: report.crossIssues,
      profiles: report.profiles.map(({ canonicalText: _c, ...rest }) => rest),
    },
    fastq: {
      count: fastqFiles.length,
      sampleCount: fastqPairs.length,
      pairs: fastqPairs.map((p) => ({
        sample: p.sample,
        paired: p.paired,
        r1: p.r1?.name || null,
        r2: p.r2?.name || null,
      })),
      summary: fastqPairSummary(fastqPairs),
      /** Set when reads are present: the SKU that can actually consume them. */
      suggestedPipeline: fastqPairs.length ? "bulk-rnaseq-fastq-v1" : null,
    },
    assistant: llm.reply,
    tokenFen: llm.tokenFen,
  });
}
