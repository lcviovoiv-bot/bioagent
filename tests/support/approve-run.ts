import type { ProposedRun } from "../../src/lib/agent/runtime/a1-proposal";

/**
 * Drive the dispatch transaction for a run a test just created.
 *
 * NAME: this used to be `POST /api/agent-runs/:id/plans/:revision/approve`. That
 * endpoint is gone — submission dispatches — so the helper keeps its old name
 * because ~60 call sites still say "approve" and the meaning is unchanged: bring
 * revision 1 of this run to `queued`.
 *
 * For a run that is still `waiting_for_approval` (a submit that never completed)
 * it dispatches with the values the server sealed. For a run the submission
 * already dispatched it returns that run unchanged, which is what makes this
 * helper safe after the collapse.
 */
export async function approveRun(
  proposed: Pick<ProposedRun, "runId" | "inputHash" | "budget">,
  token: string,
  extra: Record<string, unknown> = {},
): Promise<Response> {
  // Submission dispatches. By the time a call site says "approve", the run is
  // normally already queued, and the honest answer is the run as it stands — not
  // a second dispatch (the transaction refuses those with 409 on purpose).
  const { prisma } = await import("../../src/lib/db");
  const current = await prisma.agentRun.findUnique({ where: { id: proposed.runId }, select: { status: true } });
  if (current && current.status !== "waiting_for_approval") {
    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: proposed.runId } });
    return Response.json({ run, revision: 1 });
  }
  const { dispatchSealedRun } = await import("../../src/lib/agent/runtime/approve-and-dispatch");
  const request = new Request(`http://localhost/api/agent-runs/${proposed.runId}/dispatch`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      inputHash: proposed.inputHash,
      budget: proposed.budget,
      acknowledgedWarnings: Array.isArray(extra.acknowledgedWarnings) ? extra.acknowledgedWarnings : [],
    }),
  });
  return dispatchSealedRun({
    runId: proposed.runId,
    inputHash: typeof extra.inputHash === "string" ? extra.inputHash : proposed.inputHash,
    budget: (extra.budget ?? proposed.budget) as ProposedRun["budget"],
    acknowledgedWarnings: Array.isArray(extra.acknowledgedWarnings) ? (extra.acknowledgedWarnings as string[]) : [],
    request,
  });
}
