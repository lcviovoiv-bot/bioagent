import { NextResponse } from "next/server";
import { requireOpsCliSuper } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { readLessons } from "@/lib/ops/lessons";

/** L1/L2/L3 inspection surface for the ops console: lessons + param tunes. */
export async function GET(req: Request) {
  const gate = await requireOpsCliSuper(req);
  if (gate instanceof NextResponse) return gate;

  const lessons = readLessons().map((l) => ({
    jobId: l.jobId,
    pipelineId: l.pipelineId,
    signature: l.signature,
    source: l.source,
    title: l.title,
    createdAt: l.createdAt,
    file: l.file,
  }));
  const tunes = await prisma.paramTune.findMany({ orderBy: [{ hits: "desc" }], take: 50 });
  return NextResponse.json({
    lessons,
    tunes: tunes.map((t) => ({
      id: t.id,
      pipelineId: t.pipelineId,
      signature: t.signature,
      patch: JSON.parse(t.patchJson || "{}") as Record<string, unknown>,
      hits: t.hits,
      lastJobId: t.lastJobId,
      updatedAt: t.updatedAt.toISOString(),
    })),
  });
}
