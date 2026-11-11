import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PUBLIC_MESSAGE_CHARS,
  messageList,
  messageView,
  normalizePublicRole,
  sendMessageResult,
  taskCancelledFromContext,
  taskView,
  validateSendMessageInput,
} from "../src/lib/api-keys/public-view";

const AT = new Date("2026-11-09T12:00:00.000Z");

test("task view follows the contract and does not invent a run status", () => {
  assert.deepEqual(taskView({ id: "c1", title: "分析", createdAt: AT, projectId: "p1" }), {
    id: "c1",
    type: "task",
    created_at: "2026-11-09T12:00:00.000Z",
    status: "idle",
    project_id: "p1",
    title: "分析",
    platform: "api",
  });
  assert.equal(taskView({ id: "c1", title: null, createdAt: AT, projectId: null }).title, null);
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
  });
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

test("send-message input accepts text and text blocks only", () => {
  assert.deepEqual(validateSendMessageInput({ content: "  你好  " }), { ok: true, content: "你好" });
  assert.deepEqual(validateSendMessageInput({ content: [{ type: "text", text: "a" }, { text: "b" }] }), {
    ok: true,
    content: "a\nb",
  });
  assert.deepEqual(validateSendMessageInput({ content: "" }), { ok: false, error: "invalid_content" });
  assert.deepEqual(validateSendMessageInput({ content: "x", file_ids: ["f1"] }), { ok: false, error: "unsupported_field" });
  assert.deepEqual(validateSendMessageInput({ content: "x", skill: "s" }), { ok: false, error: "unsupported_field" });
  assert.deepEqual(validateSendMessageInput({ content: "x", extra: 1 }), { ok: false, error: "invalid_content" });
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
