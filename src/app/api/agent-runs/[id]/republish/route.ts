import { NextResponse } from "next/server";

import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { publishRunArtifacts } from "@/lib/agent/runtime/artifact-publish";
import { appendRunEvent } from "@/lib/agent/runtime/store";

export const dynamic = "force-dynamic";

/**
 * Re-publish a finished run's artifacts into the results dock.
 *
 * Why this exists: a run can finish with its compute already paid for while the
 * publish step failed (storage down, deploy in the middle of a write). Before
 * this the only fix was to pay for the run again. Publication is idempotent on
 * `projectId + relPath`, so calling this twice publishes nothing the second time
 * (`published: 0, skipped: N`) and never duplicates a `ProjectFile` row.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;
  const { id } = await ctx.params;

  const run = await prisma.agentRun.findFirst({
    where: { id, userId },
    select: { id: true, projectId: true, conversationId: true, status: true },
  });
  if (!run) return NextResponse.json({ error: "run_not_found" }, { status: 404 });

  const artifacts = await prisma.agentArtifact.findMany({
    where: { runId: run.id, ownerUserId: userId, projectId: run.projectId },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, uri: true, mediaType: true, sizeBytes: true, sha256: true },
  });

  const outcome = await publishRunArtifacts({
    runId: run.id,
    userId,
    projectId: run.projectId,
    conversationId: run.conversationId,
    artifacts,
  });

  if (outcome.failed.length) {
    await appendRunEvent(run.id, "artifact_publish_failed", {
      reason: "republish",
      failed: outcome.failed,
      published: outcome.published.length,
      skipped: outcome.skipped.length,
    }).catch(() => undefined);
  }

  return NextResponse.json({
    ok: outcome.failed.length === 0,
    published: outcome.published.length,
    skipped: outcome.skipped.length,
    failed: outcome.failed,
  });
}
