import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatBudgetFen,
  formatIntervalMinutes,
  formatScheduledTime,
  parseScheduledTaskList,
  scheduleErrorCopy,
  scheduledTaskCopy,
  taskStatusCopy,
  taskTone,
  UI_MAX_BUDGET_FEN,
  UI_MAX_FAILURES,
  UI_MAX_INTERVAL_MINUTES,
  UI_MAX_PROMPT_CHARS,
  UI_MAX_TITLE_CHARS,
  UI_MIN_INTERVAL_MINUTES,
  validateScheduleDraft,
} from "../src/lib/workflow/scheduled-task-view";
import {
  MAX_BUDGET_FEN,
  MAX_FAILURES,
  MAX_INTERVAL_MINUTES,
  MAX_PROMPT_CHARS,
  MAX_TITLE_CHARS,
  MIN_INTERVAL_MINUTES,
} from "../src/lib/workflow/scheduled-task";

const ROW = {
  id: "task_1",
  title: "Weekly QC",
  prompt: "Run the QC report",
  intervalMinutes: 24 * 60,
  status: "active",
  nextRunAt: "2026-11-11T01:00:00.000Z",
  lastRunAt: "2026-11-10T01:00:00.000Z",
  failureCount: 0,
  budgetFen: 1200,
};

test("UI bounds stay in lockstep with the server contract", () => {
  assert.equal(UI_MIN_INTERVAL_MINUTES, MIN_INTERVAL_MINUTES);
  assert.equal(UI_MAX_INTERVAL_MINUTES, MAX_INTERVAL_MINUTES);
  assert.equal(UI_MAX_BUDGET_FEN, MAX_BUDGET_FEN);
  assert.equal(UI_MAX_FAILURES, MAX_FAILURES);
  assert.equal(UI_MAX_PROMPT_CHARS, MAX_PROMPT_CHARS);
  assert.equal(UI_MAX_TITLE_CHARS, MAX_TITLE_CHARS);
});

test("the list parser accepts the API envelope and drops malformed rows", () => {
  assert.deepEqual(parseScheduledTaskList({ tasks: [ROW] }), [
    { ...ROW, lastRunAt: ROW.lastRunAt },
  ]);
  const mixed = parseScheduledTaskList({
    tasks: [ROW, { id: "" }, "junk", { ...ROW, id: "task_2", nextRunAt: "not-a-date" }],
  });
  assert.equal(mixed?.length, 1);
  assert.equal(mixed?.[0].id, "task_1");
});

test("a malformed envelope returns null instead of an empty list", () => {
  assert.equal(parseScheduledTaskList(null), null);
  assert.equal(parseScheduledTaskList([]), null);
  assert.equal(parseScheduledTaskList({}), null);
  assert.equal(parseScheduledTaskList({ tasks: "nope" }), null);
});

test("interval formatting prefers the largest unit", () => {
  assert.equal(formatIntervalMinutes(5, "zh"), "每 5 分钟");
  assert.equal(formatIntervalMinutes(60, "zh"), "每 1 小时");
  assert.equal(formatIntervalMinutes(6 * 60, "en"), "Every 6 hours");
  assert.equal(formatIntervalMinutes(24 * 60, "zh"), "每 1 天");
  assert.equal(formatIntervalMinutes(7 * 24 * 60, "en"), "Every 7 days");
});

test("an out-of-range interval cannot render NaN or a negative label", () => {
  assert.equal(formatIntervalMinutes(-10, "zh"), "每 5 分钟");
  assert.equal(formatIntervalMinutes(Number.NaN, "en"), "Every 5 minutes");
});

test("budget 0 is the documented account default, not ¥0.00", () => {
  assert.equal(formatBudgetFen(0, "zh"), "账户默认");
  assert.equal(formatBudgetFen(0, "en"), "Account default");
  assert.equal(formatBudgetFen(1200, "zh"), "¥12.00");
  assert.equal(formatBudgetFen(50, "en"), "¥0.50");
});

test("scheduled times format only when parseable", () => {
  assert.equal(formatScheduledTime(null, "zh"), null);
  assert.equal(formatScheduledTime("not-a-date", "zh"), null);
  assert.ok((formatScheduledTime(ROW.nextRunAt, "zh") ?? "").length > 0);
  assert.ok((formatScheduledTime(ROW.nextRunAt, "en") ?? "").length > 0);
});

test("status tone maps paused/disabled before the active fallback", () => {
  assert.equal(taskTone("active"), "active");
  assert.equal(taskTone("paused"), "paused");
  assert.equal(taskTone("disabled"), "disabled");
  assert.equal(taskTone("something-else"), "active");
});

test("the auto-disabled state explains the consecutive-failure stop rule", () => {
  const copy = taskStatusCopy({ status: "disabled", failureCount: MAX_FAILURES }, "zh");
  assert.equal(copy.tone, "disabled");
  assert.equal(copy.label, "已自动停用");
  assert.match(copy.description, /连续失败 5 次/);
  const en = taskStatusCopy({ status: "disabled", failureCount: MAX_FAILURES }, "en");
  assert.equal(en.label, "Auto-disabled");
  assert.match(en.description, /5 consecutive failures/);
});

test("an active task with failures warns how many remain before auto-disable", () => {
  const copy = taskStatusCopy({ status: "active", failureCount: 3 }, "zh");
  assert.equal(copy.tone, "active");
  assert.match(copy.description, /再失败 2 次/);
  const en = taskStatusCopy({ status: "active", failureCount: 1 }, "en");
  assert.match(en.description, /1 consecutive failure;/);
});

test("paused and clean-active descriptions are distinct", () => {
  assert.equal(taskStatusCopy({ status: "paused", failureCount: 0 }, "zh").label, "已暂停");
  assert.equal(taskStatusCopy({ status: "active", failureCount: 0 }, "en").description, "Runs on schedule.");
});

test("the copy is complete in both languages", () => {
  const zh = scheduledTaskCopy("zh");
  const en = scheduledTaskCopy("en");
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  for (const value of Object.values(en)) assert.ok(value.length > 0);
});

test("unknown API error codes are echoed, never hidden", () => {
  assert.equal(scheduleErrorCopy("invalid_interval", "zh"), "运行间隔超出允许范围。");
  assert.equal(scheduleErrorCopy("not_found", "en"), "The task does not exist or was deleted.");
  assert.equal(scheduleErrorCopy("weird_code", "en"), "Request failed (weird_code).");
});

const DRAFT = { prompt: "Run QC", title: "", intervalMinutes: 60, budgetYuan: "12.5" };

test("draft validation converts yuan to fen and trims", () => {
  const result = validateScheduleDraft({ ...DRAFT, prompt: "  Run QC  ", budgetYuan: "12.5" });
  assert.deepEqual(result, {
    ok: true,
    value: { prompt: "Run QC", title: "", intervalMinutes: 60, budgetFen: 1250 },
  });
  assert.deepEqual(validateScheduleDraft({ ...DRAFT, budgetYuan: "0" }), {
    ok: true,
    value: { prompt: "Run QC", title: "", intervalMinutes: 60, budgetFen: 0 },
  });
});

test("draft validation mirrors the server rejections", () => {
  assert.deepEqual(validateScheduleDraft({ ...DRAFT, prompt: "   " }), { ok: false, error: "invalid_prompt" });
  assert.deepEqual(validateScheduleDraft({ ...DRAFT, intervalMinutes: 1 }), { ok: false, error: "invalid_interval" });
  assert.deepEqual(validateScheduleDraft({ ...DRAFT, budgetYuan: "-1" }), { ok: false, error: "invalid_budget" });
  assert.deepEqual(validateScheduleDraft({ ...DRAFT, budgetYuan: "500.01" }), { ok: false, error: "invalid_budget" });
  assert.deepEqual(validateScheduleDraft({ ...DRAFT, budgetYuan: "abc" }), { ok: false, error: "invalid_budget" });
  assert.deepEqual(
    validateScheduleDraft({ ...DRAFT, title: "x".repeat(MAX_TITLE_CHARS + 1) }),
    { ok: false, error: "invalid_title" },
  );
  assert.deepEqual(
    validateScheduleDraft({ ...DRAFT, prompt: "x".repeat(MAX_PROMPT_CHARS + 1) }),
    { ok: false, error: "invalid_prompt" },
  );
});
