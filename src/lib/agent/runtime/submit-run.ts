import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { AGENT_ENGINE_VERSION, appendRunEvent } from "./store";
import { hashRunSpec, specIdFromIdempotencyKey } from "./run-spec";
import { runtimeCostCeiling } from "./billing";
import { runMaxToolCalls } from "@/lib/agent/loop-budget";
import { freezeRuntimeSubmission, reviewRuntimePlan } from "./preflight";
import { insertNewRunProvenance } from "./runtime-execution-provenance";
import { resolveFundingContext } from "./runtime-funding-context";
import { insertNewFundingOrigin } from "./runtime-funding-origin";
import { closeGrantSql } from "./runtime-billing-close-guard";
import type { ResolvedPlanSpec } from "@/lib/hpc/jobs";

export type RunBudget = {
  cpuSeconds: number;
  memoryMb: number;
  maxToolCalls: number;
  maxCostFen: number;
};

export type SubmittedRun = {
  run: { id: string; status: string; inputHash: string; projectId: string; conversationId: string | null };
  revision: { id: string; revision: number; status: string; inputHash: string };
  inputHash: string;
  budget: RunBudget;
  scientificReview: ReturnType<typeof reviewRuntimePlan>;
  estimateFen: number;
};

/**
 * Create a run from a resolved spec — the one path into the runtime, shared by
 * `POST /api/runs` and the chat engine.
 *
 * The engine used to draft an AnalysisPlan row and let the browser lock and
 * confirm it. Every actor that matters (revision, execution grant, admission,
 * policy snapshot) reads the sealed revision, so the plan row was only ever
 * storage. This seals the same facts into revision 1 directly: the run *is* the
 * proposal the user reviews.
 *
 * Throws on everything the caller must map to a status: `funding_*` (503),
 * `plan_input_binding_invalid` (409, raised by run-spec.ts and store.ts when
 * the bound input files do not match the staged ids), `scientific_*` /
 * `nextflow_*` from preflight (409), and Prisma `P2002` on the idempotency key
 * (replay).
 *
 * Note: there is no `runtime_preflight_failed` code. An earlier revision of
 * this comment named one and it has no throw site anywhere in the repo, so do
 * not cite it as the code for a failed preflight — preflight throws the
 * `scientific_*` / `nextflow_*` families listed above.
 */
export async function submitRunSpec(input: {
  userId: string;
  projectId: string;
  conversationId?: string | null;
  spec: ResolvedPlanSpec;
  idempotencyKey: string;
  /**
   * The request that drafted the plan is the request that runs it, so the run
   * may be driven to `queued` without a second human click.
   *
   * Only the chat path sets this: there the turn itself is the approval
   * (BioMNI has no plan-approval step, and the chat routes already start a
   * drafted plan in the same turn). `POST /api/runs` leaves it off, so a direct
   * submission always needs an explicit approval call.
   */
  autoApprovable?: boolean;
  /**
   * Which funding record this run owns.
   *
   * `epoch` (default) keeps the wallet/frozen invariant: the run must be bound
   * to a server-owned funding epoch before it exists, which is what
   * `POST /api/runs` relies on to stay fail-closed in production.
   *
   * `usage` is the Biomni-parity path the chat engine uses when
   * `BIOMNI_A1_GATE=biomni`: upstream has no wallet and no pre-freeze, so the
   * run is funded as metered usage, owns no epoch/origin/decision, and every
   * reader that settles or authorizes it takes the usage branch instead. Asking
   * such a run for an epoch made every chat plan fail at creation with
   * `funding_epoch_unverified` before a single line of code ran.
   */
  fundingScope?: "epoch" | "usage";
  /** Sealed next to the spec, e.g. the human-readable step contract. */
  extra?: Record<string, unknown>;
}): Promise<SubmittedRun> {
  const { spec } = input;
  const specId = specIdFromIdempotencyKey(input.idempotencyKey);
  const runSpec = {
    specId,
    projectId: input.projectId,
    pipelineId: spec.pipelineId,
    params: spec.params,
    cpus: spec.cpus,
    memMb: spec.memMb,
    timeSec: spec.timeSec,
    sampleCount: spec.sampleCount,
  };
  const inputHash = await hashRunSpec(runSpec);
  const budget: RunBudget = {
    cpuSeconds: spec.cpus * spec.timeSec,
    memoryMb: spec.memMb,
    maxToolCalls: runMaxToolCalls(),
    maxCostFen: runtimeCostCeiling({
      pipelineId: spec.pipelineId,
      sampleCount: spec.sampleCount,
      cpus: spec.cpus,
      timeSec: spec.timeSec,
      paramsJson: JSON.stringify(spec.params),
    }),
  };
  // Preflight runs before any write: a submission that cannot be reviewed must
  // not leave a run behind that no card will ever approve.
  const submissionBundle = freezeRuntimeSubmission(spec.params);
  const scientificReview = reviewRuntimePlan(spec.params);

  const runId = randomUUID();
  const revisionId = randomUUID();
  const snapshot = {
    specId,
    pipelineId: spec.pipelineId,
    params: spec.params,
    cpus: spec.cpus,
    memMb: spec.memMb,
    timeSec: spec.timeSec,
    sampleCount: spec.sampleCount,
    estimateFen: spec.estimateFen,
    submissionBundle,
    scientificReview,
    ...(input.autoApprovable ? {} : { requiresExplicitApproval: true }),
    ...(input.extra ?? {}),
  };

  await prisma.$transaction(async (tx) => {
    const run = await tx.agentRun.create({ data: {
      id: runId, userId: input.userId, projectId: input.projectId,
      conversationId: input.conversationId ?? null,
      status: "waiting_for_approval", engineVersion: AGENT_ENGINE_VERSION,
      idempotencyKey: input.idempotencyKey, inputHash, budgetJson: JSON.stringify(budget),
    } });
    await insertNewRunProvenance(closeGrantSql(tx), run);
    // `usage` runs own no funding epoch (see `fundingScope` above). Anything
    // else keeps the exact fail-closed binding the frozen/wallet path needs.
    if (input.fundingScope !== "usage") {
      const funding = await resolveFundingContext({ runId: run.id, userId: run.userId, projectId: run.projectId }, closeGrantSql(tx).query);
      await insertNewFundingOrigin(closeGrantSql(tx), { runId: run.id, jobId: `ar_${run.id}`, userId: run.userId, projectId: run.projectId, epochId: funding.epochId }, funding.options);
    }
    await tx.agentPlanRevision.create({ data: {
      id: revisionId, runId, revision: 1, status: "awaiting_approval",
      planJson: JSON.stringify(snapshot),
      inputHash, budgetJson: JSON.stringify(budget),
    } });
  });
  await appendRunEvent(runId, "plan_review", { revision: 1, status: "awaiting_approval", inputHash, budget });

  return {
    run: { id: runId, status: "waiting_for_approval", inputHash, projectId: input.projectId, conversationId: input.conversationId ?? null },
    revision: { id: revisionId, revision: 1, status: "awaiting_approval", inputHash },
    inputHash,
    budget,
    scientificReview,
    estimateFen: spec.estimateFen,
  };
}
