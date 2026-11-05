import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createConversationTaskStarter,
  type ConversationTaskPlan,
} from "../src/lib/agent/runtime/conversation-task-start";

const request = new Request("http://local.test/internal/start", { method: "POST" });
const basePlan: ConversationTaskPlan = {
  id: "plan-1",
  userId: "user-1",
  projectId: "project-1",
  conversationId: "conversation-1",
  pipelineId: "biomni-a1",
  paramsJson: JSON.stringify({ execution: "a1", goal: "Analyze sample data" }),
  cpus: 4,
  memMb: 8192,
  timeSec: 1800,
  estimateFen: 300,
  sampleCount: 1,
  status: "draft",
};

function fixture(overrides: {
  authUserId?: string | null;
  plan?: ConversationTaskPlan | null;
  projectExists?: boolean;
  conversationExists?: boolean;
  lockedPlan?: ConversationTaskPlan;
  existing?: { planId: string; projectId: string; conversationId: string | null; run: { id: string; status: string; errorCode: string | null }; job?: { id: string; status: string; logTail: string } | null } | null;
  legacyRun?: boolean;
  confirm?: (idempotencyKey: string, acknowledgedWarnings: unknown) => Promise<{ ok: boolean; status: number; body: Record<string, unknown> }>;
} = {}) {
  const calls = { markers: [] as boolean[], locks: 0, confirms: [] as { idempotencyKey: string; acknowledgedWarnings: unknown }[] };
  const starter = createConversationTaskStarter({
    authenticate: async () => overrides.authUserId === undefined ? "user-1" : overrides.authUserId,
    load: async () => ({
      projectExists: overrides.projectExists ?? true,
      conversationExists: overrides.conversationExists ?? true,
      plan: overrides.plan === undefined ? basePlan : overrides.plan,
    }),
    persistWorkflowMarker: async (plan, planMode) => {
      calls.markers.push(planMode);
      return { ...plan, paramsJson: JSON.stringify({ ...JSON.parse(plan.paramsJson), taskWorkflow: "biomni", planMode }) };
    },
    findExisting: async () => {
      if (overrides.legacyRun) throw new Error("biomni_task_already_started_with_legacy_key");
      return overrides.existing ?? null;
    },
    lock: async (planId, userId) => {
      calls.locks++;
      return overrides.lockedPlan ?? { ...basePlan, id: planId, userId, status: "locked", paramsJson: JSON.stringify({ execution: "a1", goal: "Analyze sample data", taskWorkflow: "biomni", planMode: calls.markers.at(-1), planLocked: true }) };
    },
    confirm: async (_request, _plan, acknowledgedWarnings, idempotencyKey) => {
      calls.confirms.push({ idempotencyKey, acknowledgedWarnings });
      return overrides.confirm
        ? overrides.confirm(idempotencyKey, acknowledgedWarnings)
        : { ok: true, status: 200, body: { run: { id: "run-1", status: "queued" }, job: { id: "job-1", status: "queued", logTail: "planned" } } };
    },
  });
  return { starter, calls };
}

const input = (patch: Partial<Parameters<ReturnType<typeof createConversationTaskStarter>>[0]> = {}) => ({
  request,
  planId: "plan-1",
  userId: "user-1",
  projectId: "project-1",
  conversationId: "conversation-1",
  turnKey: "clarification-submission-1",
  planMode: false,
  ...patch,
});

describe("Biomni conversation task start", () => {
  it("plan mode locks the owned A1 plan and returns it for review without starting runtime", async () => {
    const { starter, calls } = fixture();
    const result = await starter(input({ planMode: true }));
    assert.equal(result.state, "needs_review");
    assert.equal(result.plan?.status, "locked");
    assert.deepEqual(calls.markers, [true]);
    assert.equal(calls.locks, 1);
    assert.equal(calls.confirms.length, 0);
  });

  it("starts through existing confirmation and uses stable server turn idempotency", async () => {
    const { starter, calls } = fixture();
    const first = await starter(input({ acknowledgedWarnings: ["reviewed warning"] }));
    const replay = await starter(input({ acknowledgedWarnings: ["reviewed warning"] }));
    assert.equal(first.state, "queued");
    assert.equal(replay.state, "queued");
    assert.equal(first.runId, "run-1");
    assert.equal(first.jobId, "job-1");
    assert.equal(first.jobStatus, "queued");
    assert.equal(first.logTail, "planned");
    assert.equal(calls.confirms.length, 2);
    assert.deepEqual(calls.markers, [false, false]);
    assert.equal(calls.confirms[0].idempotencyKey, "biomni-task:plan-1");
    assert.equal(calls.confirms[0].idempotencyKey, calls.confirms[1].idempotencyKey);
    assert.deepEqual(calls.confirms[0].acknowledgedWarnings, ["reviewed warning"]);
  });

  it("blocks unauthenticated, cross-owner, cross-project, and cross-conversation requests before locking", async () => {
    const missingRequest = fixture();
    assert.equal((await missingRequest.starter(input({ request: undefined }))).reason, "authenticated_request_required");
    assert.equal(missingRequest.calls.locks, 0);

    const unauth = fixture({ authUserId: "other-user" });
    assert.equal((await unauth.starter(input())).reason, "authentication_owner_mismatch");
    assert.equal(unauth.calls.locks, 0);

    const crossOwner = fixture({ plan: { ...basePlan, userId: "other-user" } });
    assert.equal((await crossOwner.starter(input())).reason, "conversation_task_owner_or_binding_invalid");
    assert.equal(crossOwner.calls.locks, 0);

    const crossProject = fixture({ projectExists: false });
    assert.equal((await crossProject.starter(input())).reason, "conversation_task_owner_or_binding_invalid");

    const crossConversation = fixture({ conversationExists: false });
    assert.equal((await crossConversation.starter(input())).reason, "conversation_task_owner_or_binding_invalid");
  });

  it("blocks non-A1 plans, unknown cost, and changed-input runtime gates with the real reason", async () => {
    const notA1 = fixture({ plan: { ...basePlan, paramsJson: JSON.stringify({ execution: "legacy" }) } });
    assert.equal((await notA1.starter(input())).reason, "a1_plan_required");
    assert.equal(notA1.calls.locks, 0);

    const unknownCost = fixture({ plan: { ...basePlan, estimateFen: 0 } });
    assert.equal((await unknownCost.starter(input())).reason, "plan_cost_or_resources_unknown");

    const changedInputs = fixture({ confirm: async () => ({ ok: false, status: 409, body: { error: "plan_inputs_changed" } }) });
    const blocked = await changedInputs.starter(input());
    assert.equal(blocked.state, "blocked");
    assert.equal(blocked.reason, "plan_inputs_changed");
  });

  it("blocks a lock that changes ownership, resources, budget, or scientific inputs before confirming", async () => {
    const changedLock = fixture({ lockedPlan: {
      ...basePlan,
      status: "locked",
      estimateFen: 999,
      paramsJson: JSON.stringify({ execution: "a1", goal: "Changed analysis", taskWorkflow: "biomni", planMode: false, planLocked: true }),
    } });
    const result = await changedLock.starter(input());
    assert.equal(result.state, "blocked");
    assert.equal(result.reason, "conversation_task_plan_changed_during_lock");
    assert.equal(changedLock.calls.confirms.length, 0);
  });

  it("preserves waiting-for-review and warning acknowledgements", async () => {
    const pendingReview = fixture({ confirm: async () => ({ ok: false, status: 409, body: { error: "a1_run_requires_review", runId: "run-review" } }) });
    const result = await pendingReview.starter(input());
    assert.equal(result.state, "needs_review");
    assert.equal(result.reason, "a1_run_requires_review");
    assert.deepEqual(pendingReview.calls.confirms[0].acknowledgedWarnings, []);
  });

  it("does not disguise failed runtime states as reviewable and requires a complete successful response", async () => {
    const failed = fixture({ confirm: async () => ({ ok: false, status: 409, body: { error: "runtime_funding_failed", run: { id: "run-failed", status: "failed" } } }) });
    const failure = await failed.starter(input());
    assert.equal(failure.state, "blocked");
    assert.equal(failure.reason, "runtime_funding_failed");
    assert.equal(failure.runId, "run-failed");

    const incomplete = fixture({ confirm: async () => ({ ok: true, status: 200, body: { run: { id: "run-unknown", status: "unknown" }, job: { id: "job-unknown", status: "unknown" } } }) });
    const incompleteResult = await incomplete.starter(input());
    assert.equal(incompleteResult.state, "blocked");
    assert.equal(incompleteResult.reason, "runtime_start_response_incomplete");
  });

  it("returns scientific review detail with a reviewable gate", async () => {
    const review = fixture({ confirm: async () => ({ ok: false, status: 409, body: { error: "scientific_review_required", scientificReview: { blockingIssues: ["needs_ack"] } } }) });
    const result = await review.starter(input());
    assert.equal(result.state, "needs_review");
    assert.deepEqual(result.scientificReview, { blockingIssues: ["needs_ack"] });
  });

  it("returns completed on a successful completed run replay", async () => {
    const completed = fixture({ confirm: async () => ({ ok: true, status: 200, body: { run: { id: "run-complete", status: "completed" }, job: { id: "job-complete", status: "completed", logTail: "done" } } }) });
    const first = await completed.starter(input());
    const replay = await completed.starter(input());
    assert.equal(first.state, "completed");
    assert.equal(replay.state, "completed");
    assert.equal(first.runId, "run-complete");
    assert.equal(replay.runId, "run-complete");
    assert.equal(completed.calls.confirms[0].idempotencyKey, completed.calls.confirms[1].idempotencyKey);
  });

  it("replays the matching completed canonical task without relocking or confirming", async () => {
    const replay = fixture({ existing: {
      planId: "plan-1",
      projectId: "project-1",
      conversationId: "conversation-1",
      run: { id: "existing-run", status: "completed", errorCode: null },
      job: { id: "existing-job", status: "completed", logTail: "finished" },
    } });
    const result = await replay.starter(input());
    assert.equal(result.state, "completed");
    assert.equal(result.runId, "existing-run");
    assert.equal(result.jobId, "existing-job");
    assert.equal(replay.calls.locks, 0);
    assert.equal(replay.calls.confirms.length, 0);
  });

  it("blocks an existing noncanonical run for this plan instead of funding another", async () => {
    const legacy = fixture({ legacyRun: true });
    const result = await legacy.starter(input());
    assert.equal(result.state, "blocked");
    assert.equal(result.reason, "biomni_task_already_started_with_legacy_key");
    assert.equal(legacy.calls.locks, 0);
    assert.equal(legacy.calls.confirms.length, 0);
  });
});
