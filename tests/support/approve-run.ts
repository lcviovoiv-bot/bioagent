import type { ProposedRun } from "../../src/lib/agent/runtime/a1-proposal";

/**
 * Approve revision 1 of a run a test just drafted.
 *
 * The plan path is gone: there is no lock step and no confirm route any more,
 * so every A1 test that used to lock a plan and confirm it approves the run's
 * sealed revision instead. The body echoes exactly what the server sealed —
 * the route re-verifies the hash and the budget — which is also what the
 * workbench does.
 */
export async function approveRun(
  proposed: Pick<ProposedRun, "runId" | "inputHash" | "budget">,
  token: string,
  extra: Record<string, unknown> = {},
): Promise<Response> {
  const { POST } = await import("../../src/app/api/agent-runs/[id]/plans/[revision]/approve/route");
  return POST(
    new Request(`http://localhost/api/agent-runs/${proposed.runId}/plans/1/approve`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        inputHash: proposed.inputHash,
        budget: proposed.budget,
        acknowledgedWarnings: [],
        ...extra,
      }),
    }),
    { params: Promise.resolve({ id: proposed.runId, revision: "1" }) },
  );
}
