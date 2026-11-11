import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { ScheduledTasksPanel } from "../src/components/settings/scheduled-tasks-panel";
import type { ScheduledTaskView } from "../src/lib/workflow/scheduled-task-view";

const ACTIVE: ScheduledTaskView = {
  id: "task_active",
  title: "Weekly QC",
  prompt: "Run the QC report over the latest uploads.",
  intervalMinutes: 24 * 60,
  status: "active",
  nextRunAt: "2026-11-11T01:00:00.000Z",
  lastRunAt: null,
  failureCount: 0,
  budgetFen: 1200,
};

const PAUSED: ScheduledTaskView = {
  ...ACTIVE,
  id: "task_paused",
  title: "Paused job",
  status: "paused",
};

const AUTO_DISABLED: ScheduledTaskView = {
  ...ACTIVE,
  id: "task_disabled",
  title: "Broken job",
  status: "disabled",
  failureCount: 5,
};

const WARNING: ScheduledTaskView = {
  ...ACTIVE,
  id: "task_warning",
  title: "Flaky job",
  failureCount: 3,
};

function render(ui: React.ReactElement): string {
  return renderToStaticMarkup(ui);
}

test("with ENABLE_CRON_JOBS off the panel is an explanation, not a form", () => {
  const html = render(<ScheduledTasksPanel enabled={false} locale="zh" />);
  assert.ok(html.includes('data-testid="scheduled-tasks-disabled"'));
  assert.ok(html.includes("定时任务未启用"));
  assert.ok(html.includes("ENABLE_CRON_JOBS"));
  assert.ok(!html.includes('data-testid="scheduled-task-create"'));
});

test("the enabled panel renders the create form and the empty state", () => {
  const html = render(<ScheduledTasksPanel enabled initialTasks={[]} locale="zh" />);
  assert.ok(html.includes('data-testid="scheduled-task-create"'));
  assert.ok(html.includes('data-testid="scheduled-tasks-empty"'));
  assert.ok(html.includes("还没有定时任务"));
});

test("an active task shows its schedule, budget and pause action", () => {
  const html = render(<ScheduledTasksPanel enabled initialTasks={[ACTIVE]} locale="zh" />);
  assert.ok(html.includes('data-testid="scheduled-task-task_active"'));
  assert.ok(html.includes('data-status="active"'));
  assert.ok(html.includes("Weekly QC"));
  assert.ok(html.includes("运行中"));
  assert.ok(html.includes("每 1 天"));
  assert.ok(html.includes("¥12.00"));
  assert.ok(html.includes("0/5"));
  assert.ok(html.includes("暂停"));
  assert.ok(!html.includes("已自动停用"));
});

test("a task without a title falls back to its prompt", () => {
  const html = render(
    <ScheduledTasksPanel enabled initialTasks={[{ ...ACTIVE, title: "" }]} locale="zh" />,
  );
  assert.ok(html.includes("Run the QC report over the latest uploads."));
});

test("a paused task offers resume instead of pause", () => {
  const html = render(<ScheduledTasksPanel enabled initialTasks={[PAUSED]} locale="zh" />);
  assert.ok(html.includes('data-status="paused"'));
  assert.ok(html.includes("已暂停"));
  assert.ok(html.includes("恢复"));
  assert.ok(html.includes("暂停期间不会运行"));
});

test("the auto-disabled state names consecutive failures and offers no resume", () => {
  const html = render(<ScheduledTasksPanel enabled initialTasks={[AUTO_DISABLED]} locale="zh" />);
  assert.ok(html.includes('data-status="disabled"'));
  assert.ok(html.includes("已自动停用"));
  assert.ok(html.includes("连续失败 5 次后自动停用"));
  assert.ok(html.includes("5/5"));
  assert.ok(!html.includes("暂停"));
  assert.ok(!html.includes(">恢复<"));
  assert.ok(html.includes("text-destructive"));
});

test("an active task with failures warns how many remain", () => {
  const html = render(<ScheduledTasksPanel enabled initialTasks={[WARNING]} locale="zh" />);
  assert.ok(html.includes("已连续失败 3 次，再失败 2 次将自动停用"));
  assert.ok(html.includes("3/5"));
});

test("English copy renders when the locale is en", () => {
  const html = render(<ScheduledTasksPanel enabled initialTasks={[AUTO_DISABLED]} locale="en" />);
  assert.ok(html.includes("Scheduled tasks"));
  assert.ok(html.includes("Auto-disabled"));
  assert.ok(html.includes("5 consecutive failures"));
  assert.ok(html.includes("Delete"));
});
