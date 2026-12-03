import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_INITIAL_MESSAGES, validateCreateTaskInput } from "../src/lib/api-keys/task-input";

test("a minimal create request is accepted", () => {
  const result = validateCreateTaskInput({ project_id: "prj_1" });
  assert.deepEqual(result, {
    ok: true,
    value: {
      projectId: "prj_1",
      title: "",
      initialMessages: [],
      model: null,
      modelProfile: null,
      llm: null,
      disableFallbacks: false,
      planMode: false,
      autoMode: false,
      agentSwarm: false,
      sessionMode: "agent",
      agentRuntime: null,
      toolMode: null,
      creationContext: "conversation",
      submitInitialMessage: false,
      attachedFiles: [],
      attachedSkills: [],
      attachedResources: [],
      referencedTasks: [],
    },
  });
});

test("project id and title are validated", () => {
  assert.deepEqual(validateCreateTaskInput({}), { ok: false, error: "invalid_project_id" });
  assert.deepEqual(validateCreateTaskInput({ project_id: "not a project" }), { ok: false, error: "invalid_project_id" });
  assert.deepEqual(validateCreateTaskInput({ project_id: "p", title: "t".repeat(201) }), {
    ok: false,
    error: "invalid_title",
  });
  const ok = validateCreateTaskInput({ project_id: "p", title: "  BRCA1 工作流  " });
  assert.equal(ok.ok && ok.value.title, "BRCA1 工作流");
});

test("only user initial messages are accepted, capped at 20", () => {
  const ok = validateCreateTaskInput({
    project_id: "p",
    initial_messages: [{ role: "user", content: "first" }, { content: " second " }],
  });
  assert.equal(ok.ok && ok.value.initialMessages.length, 2);
  assert.deepEqual(ok.ok && ok.value.initialMessages, ["first", "second"]);
  assert.deepEqual(validateCreateTaskInput({ project_id: "p", initial_messages: [{ role: "assistant", content: "x" }] }), {
    ok: false,
    error: "invalid_initial_messages",
  });
  const many = Array.from({ length: MAX_INITIAL_MESSAGES + 1 }, () => ({ content: "x" }));
  assert.deepEqual(validateCreateTaskInput({ project_id: "p", initial_messages: many }), {
    ok: false,
    error: "invalid_initial_messages",
  });
});

test("model tiers and boolean flags follow the contract", () => {
  // `adaptive` was added to the published CreateTaskRequest.model enum on 2026-11-28;
  // accepting it is what keeps a legal upstream request from being answered 400.
  for (const model of ["standard", "fast", "max", "adaptive"]) {
    assert.equal(validateCreateTaskInput({ project_id: "p", model }).ok, true);
  }
  assert.deepEqual(validateCreateTaskInput({ project_id: "p", model: "turbo" }), { ok: false, error: "invalid_model" });
  assert.deepEqual(validateCreateTaskInput({ project_id: "p", plan_mode: "yes" }), { ok: false, error: "invalid_flags" });
  assert.deepEqual(validateCreateTaskInput({ project_id: "p", auto_mode: 1 }), { ok: false, error: "invalid_flags" });
});

test("unknown fields are rejected (additionalProperties: false)", () => {
  assert.deepEqual(validateCreateTaskInput({ project_id: "p", extra: true }), { ok: false, error: "unknown_field" });
  assert.deepEqual(validateCreateTaskInput(null), { ok: false, error: "invalid_project_id" });
});
