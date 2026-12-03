import { randomUUID } from "node:crypto";
import { requireLinkedUser } from "../../src/lib/control/session-user";
import { ensureProject, resolvePlanSpec } from "../../src/lib/hpc/jobs";
import { submitRunSpec } from "../../src/lib/agent/runtime/submit-run";
import { a1GateMode } from "../../src/lib/agent/a1/gate-mode";
import { reviewRuntimePlan } from "../../src/lib/agent/runtime/preflight";
import { readAcknowledgedWarnings, reviewedToolEnvelope } from "../../src/lib/agent/runtime/submit-and-dispatch";

/**
 * FIXTURE ONLY — create a run and stop before dispatching it.
 *
 * `POST /api/agent-runs` seals a spec and dispatches it in the same request, so
 * there is no longer an HTTP way to hold a run in `waiting_for_approval`. Several
 * suites are about what happens *inside* the dispatch transaction when funding,
 * the close fence, the model policy or the adapter refuses: they need that
 * window, and they need it without weakening the product surface to get it.
 *
 * This mirrors what the route does up to (not including) `dispatchSealedRun`, so
 * a test that then calls `approveAndDispatchRun` exercises the real transaction
 * against a real sealed revision. It deliberately skips the route's request
 * validation — a test that wants a 400 or a 410 must call the route itself — but
 * it does apply the reviewed-tool envelope and the scientific-review gate through
 * the same helpers the route uses. Duplicating those numbers here would let the
 * fixture seal a snapshot no real request can produce.
 */
export async function createParkedRun(req: Request): Promise<Response> {
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;
  const body = (await req.json()) as {
    pipelineId?: unknown;
    params?: unknown;
    cpus?: unknown;
    memMb?: unknown;
    timeSec?: unknown;
    sampleCount?: unknown;
    conversationId?: unknown;
    idempotencyKey?: unknown;
    message?: unknown;
    acknowledgedWarnings?: unknown;
  };
  if (typeof body.pipelineId !== "string" || !body.pipelineId) {
    return Response.json({ error: "pipelineId required" }, { status: 400 });
  }
  const params = (body.params && typeof body.params === "object" && !Array.isArray(body.params) ? body.params : {}) as Record<string, unknown>;
  const envelope = reviewedToolEnvelope(params);
  const acknowledgedWarnings = readAcknowledgedWarnings(body.acknowledgedWarnings);
  const project = await ensureProject(userId);
  // Same replay rule as the route: the same key names the same submission.
  if (typeof body.idempotencyKey === "string") {
    const { prisma } = await import("../../src/lib/db");
    const prior = await prisma.agentRun.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey: body.idempotencyKey } } });
    if (prior) return Response.json({ run: prior, conversationId: prior.conversationId, idempotentReplay: true });
  }
  const spec = await resolvePlanSpec({
    userId,
    projectId: project.id,
    pipelineId: body.pipelineId,
    params,
    cpus: envelope.cpus ?? (typeof body.cpus === "number" ? body.cpus : undefined),
    memMb: envelope.memMb ?? (typeof body.memMb === "number" ? body.memMb : undefined),
    timeSec: envelope.timeSec ?? (typeof body.timeSec === "number" ? body.timeSec : undefined),
    sampleCount: envelope.sampleCount ?? (typeof body.sampleCount === "number" ? body.sampleCount : undefined),
    ...envelope,
    ...(typeof body.message === "string" ? { message: body.message } : {}),
  });
  // Same refusal the route makes before any write, so a suite can assert that an
  // unacknowledged design leaves no run behind.
  let scientificReview: ReturnType<typeof reviewRuntimePlan>;
  try {
    scientificReview = reviewRuntimePlan(spec.params, acknowledgedWarnings ?? []);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "scientific_design_invalid" }, { status: 409 });
  }
  if (!scientificReview.submittable) {
    return Response.json({ error: "scientific_review_required", scientificReview }, { status: 409 });
  }
  const submitted = await submitRunSpec({
    userId,
    projectId: project.id,
    conversationId: typeof body.conversationId === "string" ? body.conversationId : null,
    spec,
    idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey : `parked:${randomUUID()}`,
    fundingScope: a1GateMode() === "biomni" ? "usage" : "epoch",
    ...(acknowledgedWarnings ? { acknowledgedWarnings } : {}),
  });
  return Response.json(
    {
      run: submitted.run,
      conversationId: submitted.run.conversationId,
      planRevision: {
        revision: submitted.revision.revision,
        status: submitted.revision.status,
        inputHash: submitted.inputHash,
        budget: submitted.budget,
        scientificReview: submitted.scientificReview,
      },
    },
    { status: 201 },
  );
}
