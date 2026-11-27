import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PUBLIC_MESSAGE_CHARS,
  appendReviewContext,
  messageList,
  messageView,
  normalizePublicRole,
  reviewRecordsFromContext,
  reviewsFromContext,
  runningReviewFromContext,
  scienceReviewText,
  sendMessageResult,
  settleReviewContext,
  taskCancelledFromContext,
  taskErrorFromContext,
  taskView,
  toolBlocksFromPayload,
  validateSendMessageInput,
} from "../src/lib/api-keys/public-view";

const AT = new Date("2026-11-09T12:00:00.000Z");

test("task view follows the contract and does not invent a run status", () => {
  assert.deepEqual(taskView({ id: "c1", title: "分析", createdAt: AT, projectId: "p1" }), {
    id: "c1",
    type: "task",
    created_at: "2026-11-09T12:00:00.000Z",
    status: "idle",
    error: null,
    project_id: "p1",
    title: "分析",
    platform: "api",
    reviews: [],
  });
  assert.equal(taskView({ id: "c1", title: null, createdAt: AT, projectId: null }).title, null);
});

test("a failed turn projects Task.error with a stable code", () => {
  const context = JSON.stringify({
    apiTurn: { status: "failed", startedAt: AT.toISOString(), error: "fallback_disabled" },
  });
  assert.deepEqual(taskErrorFromContext(context), {
    type: "invalid_request_error",
    code: "fallback_disabled",
    message: "fallback_disabled",
  });
  // A provider sentence is never echoed as the machine-readable code.
  const noisy = JSON.stringify({
    apiTurn: { status: "failed", startedAt: AT.toISOString(), error: "worker down: connection reset by peer" },
  });
  assert.deepEqual(taskErrorFromContext(noisy), {
    type: "invalid_request_error",
    code: "task_failed",
    message: "The task failed before it finished. Start a new task to retry.",
  });
  // The one documented code wins when the failure is about money.
  const credits = JSON.stringify({
    apiTurn: { status: "failed", startedAt: AT.toISOString(), error: "insufficient credits" },
  });
  assert.equal(taskErrorFromContext(credits)?.code, "payment_required");
  // Only a failed task has an error.
  assert.equal(taskErrorFromContext(JSON.stringify({ apiTurn: { status: "completed" } })), null);
  assert.equal(taskErrorFromContext(null), null);
});

test("the review ledger is read back, settled and projected without its internal id", () => {
  const started = appendReviewContext(null, {
    id: "rev_1",
    type: "scientific_review",
    status: "running",
    created_at: "2026-11-09T12:00:00.000Z",
    message_id: null,
    error_message: null,
  });
  assert.equal(runningReviewFromContext(started)?.id, "rev_1");
  assert.deepEqual(reviewsFromContext(started), [
    {
      type: "scientific_review",
      status: "running",
      created_at: "2026-11-09T12:00:00.000Z",
      message_id: null,
      error_message: null,
    },
  ]);
  assert.equal("id" in reviewsFromContext(started)[0], false);

  const done = settleReviewContext(started, { id: "rev_1", status: "done", messageId: "msg_9" });
  assert.deepEqual(reviewsFromContext(done), [
    {
      type: "scientific_review",
      status: "done",
      created_at: "2026-11-09T12:00:00.000Z",
      message_id: "msg_9",
      error_message: null,
    },
  ]);
  assert.equal(runningReviewFromContext(done), null);

  const failed = settleReviewContext(done, { id: "rev_1", status: "failed", errorMessage: "review_model_failed" });
  assert.equal(reviewsFromContext(failed)[0].error_message, "review_model_failed");

  // A new attempt replaces a stuck "running" one instead of leaving two.
  const stuck = appendReviewContext(started, {
    id: "rev_2",
    type: "scientific_review",
    status: "running",
    created_at: "2026-11-09T13:00:00.000Z",
    message_id: null,
    error_message: null,
  });
  const records = reviewRecordsFromContext(stuck);
  assert.deepEqual(records.map((row) => [row.id, row.status]), [
    ["rev_1", "failed"],
    ["rev_2", "running"],
  ]);
  // An unknown review id settles nothing rather than inventing an entry.
  assert.equal(reviewRecordsFromContext(settleReviewContext(stuck, { id: "rev_404", status: "done" })).length, 2);
});

test("assistant run events project onto typed content blocks", () => {
  const payload = JSON.stringify({
    traceEvents: [
      { type: "thinking", round: 1, text: "plan" },
      { type: "tool_call", round: 1, id: "toolu_1", name: "Skill", args: { action: "load", name: "x" } },
      { type: "tool_result", round: 1, id: "toolu_1", name: "Skill", text: "loaded" },
      { type: "execute", round: 2, code: "python3 a.py" },
      { type: "observation", round: 2, text: "ok" },
      { type: "answer", round: 2, text: "done" },
    ],
  });
  assert.deepEqual(toolBlocksFromPayload(payload), [
    { type: "tool_use", id: "toolu_1", name: "Skill", input: { action: "load", name: "x" } },
    { type: "tool_result", tool_use_id: "toolu_1", content: "loaded" },
    { type: "tool_use", id: "bash_2_3", name: "Bash", input: { code: "python3 a.py" } },
    { type: "tool_result", tool_use_id: "bash_2_3", content: "ok" },
  ]);
  assert.deepEqual(toolBlocksFromPayload(null), []);
  assert.deepEqual(toolBlocksFromPayload('{"traceEvents":"nope"}'), []);
});

test("unknown roles collapse to system", () => {
  assert.equal(normalizePublicRole("user"), "user");
  assert.equal(normalizePublicRole("assistant"), "assistant");
  assert.equal(normalizePublicRole("tool"), "system");
  assert.equal(normalizePublicRole(""), "system");
});

test("a plain message has text content and no disclosure", () => {
  assert.deepEqual(messageView({ id: "m1", role: "user", content: "你好", createdAt: AT }, "t1"), {
    id: "m1",
    type: "message",
    task_id: "t1",
    created_at: "2026-11-09T12:00:00.000Z",
    role: "user",
    content: [{ type: "text", text: "你好" }],
    ai_disclosure: null,
    status: null,
  });
});

test("an assistant message reports status, input and tool blocks from its payload", () => {
  const payload = JSON.stringify({
    traceEvents: [{ type: "tool_call", round: 1, id: "toolu_9", name: "Bash", args: { command: "ls" } }],
    publicInput: { user_message_id: "m1", file_ids: ["f1"] },
    publicTurn: {
      status: "completed",
      started_at: "2026-11-09T11:59:00.000Z",
      completed_at: "2026-11-09T12:00:00.000Z",
    },
  });
  const view = messageView({ id: "m2", role: "assistant", content: "done", createdAt: AT, payload }, "t1");
  assert.equal(view.status, "completed");
  assert.deepEqual(view.input, { user_message_id: "m1", file_ids: ["f1"] });
  assert.equal(view.started_at, "2026-11-09T11:59:00.000Z");
  assert.equal(view.completed_at, "2026-11-09T12:00:00.000Z");
  assert.deepEqual(view.content, [
    { type: "text", text: "done" },
    { type: "tool_use", id: "toolu_9", name: "Bash", input: { command: "ls" } },
  ]);
});

test("a stored scientific review is readable from the reviewed message", () => {
  const payload = JSON.stringify({
    scienceReview: { approach: ["分组合理"], materials: ["CSV 可追溯"], hallucinations: [], limitations: ["缺重复实验"] },
  });
  const text = scienceReviewText(payload);
  assert.match(text, /^Scientific review/);
  assert.match(text, /Approach:\n- 分组合理/);
  assert.match(text, /Limitations:\n- 缺重复实验/);
  assert.equal(text.includes("Hallucinations"), false);
  assert.equal(scienceReviewText(null), "");
  const view = messageView({ id: "m1", role: "assistant", content: "报告", createdAt: AT, payload }, "t1");
  assert.deepEqual(view.content, [
    { type: "text", text: "报告" },
    { type: "text", text },
  ]);
});

test("an AI-marked message carries the disclosure object", () => {
  const view = messageView({ id: "m2", role: "assistant", content: "done", createdAt: AT, aiDisclosure: "ai-generated" }, "t1");
  assert.deepEqual(view.ai_disclosure, {
    is_ai_generated: true,
    generator: "bioagent",
    model_ids: null,
    task_id: "t1",
    created_at: "2026-11-09T12:00:00.000Z",
  });
  // Blank markers are treated as absent.
  assert.equal(messageView({ id: "m3", role: "assistant", content: "x", createdAt: AT, aiDisclosure: "  " }, "t1").ai_disclosure, null);
});

test("message lists report cursors and has_more", () => {
  const rows = [
    messageView({ id: "m1", role: "user", content: "a", createdAt: AT }, "t1"),
    messageView({ id: "m2", role: "assistant", content: "b", createdAt: AT }, "t1"),
  ];
  assert.deepEqual(messageList(rows, true), {
    type: "list",
    data: rows,
    has_more: true,
    first_id: "m1",
    last_id: "m2",
  });
  assert.deepEqual(messageList([], false), { type: "list", data: [], has_more: false, first_id: null, last_id: null });
});
test("cancellation lives in the conversation context", () => {
  assert.equal(taskCancelledFromContext('{"cancelled":true}'), true);
  assert.equal(taskCancelledFromContext('{"cancelled":false}'), false);
  assert.equal(taskCancelledFromContext("{}"), false);
  assert.equal(taskCancelledFromContext(null), false);
  assert.equal(taskCancelledFromContext("not json"), false);
  assert.equal(taskCancelledFromContext("[1,2]"), false);
  assert.equal(taskView({ id: "c1", title: null, createdAt: AT, projectId: null, context: '{"cancelled":true}' }).status, "cancelled");
  assert.equal(taskView({ id: "c1", title: null, createdAt: AT, projectId: null }, { cancelled: true }).status, "cancelled");
  assert.equal(taskView({ id: "c1", title: null, createdAt: AT, projectId: null }).status, "idle");
});

test("send-message input carries content, file ids and skill", () => {
  assert.deepEqual(validateSendMessageInput({ content: "  你好  " }), {
    ok: true,
    content: "你好",
    fileIds: [],
    skill: null,
  });
  assert.deepEqual(validateSendMessageInput({ content: [{ type: "text", text: "a" }, { text: "b" }] }), {
    ok: true,
    content: "a\nb",
    fileIds: [],
    skill: null,
  });
  assert.deepEqual(validateSendMessageInput({ content: "看图", file_ids: ["f1", "f1", "f2"] }), {
    ok: true,
    content: "看图",
    fileIds: ["f1", "f2"],
    skill: null,
  });
  assert.deepEqual(validateSendMessageInput({ content: "跑技能", skill: "genetic-variant-annotation" }), {
    ok: true,
    content: "跑技能",
    fileIds: [],
    skill: "genetic-variant-annotation",
  });
  assert.deepEqual(validateSendMessageInput({ content: "" }), { ok: false, error: "invalid_content" });
  assert.deepEqual(validateSendMessageInput({ content: "x", file_ids: "f1" }), { ok: false, error: "invalid_file_ids" });
  assert.deepEqual(validateSendMessageInput({ content: "x", file_ids: ["f 1"] }), { ok: false, error: "invalid_file_ids" });
  assert.deepEqual(validateSendMessageInput({ content: "x", skill: "" }), { ok: false, error: "invalid_skill" });
  assert.deepEqual(validateSendMessageInput({ content: "x", extra: 1 }), { ok: false, error: "unsupported_field" });
  assert.deepEqual(validateSendMessageInput(null), { ok: false, error: "invalid_content" });
  assert.deepEqual(validateSendMessageInput({ content: "x".repeat(MAX_PUBLIC_MESSAGE_CHARS + 1) }), {
    ok: false,
    error: "invalid_content",
  });
});

test("send-message results carry the task and the user message", () => {
  const task = taskView({ id: "t1", title: "T", createdAt: AT, projectId: "p1" });
  const message = messageView({ id: "m1", role: "user", content: "hi", createdAt: AT }, "t1");
  assert.deepEqual(sendMessageResult(task, message), {
    type: "message_result",
    task,
    user_message: message,
    assistant_message: null,
    raw: null,
  });
});
