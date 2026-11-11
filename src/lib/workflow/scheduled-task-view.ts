/**
 * View helpers for the scheduled-task management UI (WP7-f, B6-2).
 *
 * Kept separate from the component so the copy, the bounds and the status
 * derivation can be unit-tested without a DOM — the same split as
 * `src/lib/runtime/maintenance-view.ts`. Nothing here touches the database or
 * `node:crypto`, so it is safe to import from a client component; the numeric
 * bounds mirror `src/lib/workflow/scheduled-task.ts` and a test asserts that
 * they keep matching.
 *
 * Upstream Biomni has no captured pixel reference for a cron management
 * surface, so the copy is product-defined (zh/en) rather than copied.
 */

import type { BannerLocale } from "@/lib/runtime/maintenance-view";

export type ScheduledTaskLocale = BannerLocale;

/** Mirrors MIN_INTERVAL_MINUTES in scheduled-task.ts (5 minutes). */
export const UI_MIN_INTERVAL_MINUTES = 5;
/** Mirrors MAX_INTERVAL_MINUTES in scheduled-task.ts (31 days). */
export const UI_MAX_INTERVAL_MINUTES = 60 * 24 * 31;
/** Mirrors MAX_BUDGET_FEN in scheduled-task.ts (¥500 per run). */
export const UI_MAX_BUDGET_FEN = 50_000;
/** Mirrors MAX_FAILURES in scheduled-task.ts (5 consecutive failures). */
export const UI_MAX_FAILURES = 5;
/** Mirrors MAX_PROMPT_CHARS in scheduled-task.ts. */
export const UI_MAX_PROMPT_CHARS = 4000;
/** Mirrors MAX_TITLE_CHARS in scheduled-task.ts. */
export const UI_MAX_TITLE_CHARS = 80;

/** Coarse presentation state; the persisted status is still shown verbatim. */
export type ScheduledTaskTone = "active" | "paused" | "disabled";

/** One row as returned by `GET /api/scheduled-tasks`. */
export type ScheduledTaskView = {
  id: string;
  title: string;
  prompt: string;
  intervalMinutes: number;
  status: string;
  nextRunAt: string;
  lastRunAt: string | null;
  failureCount: number;
  budgetFen: number;
};

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function safeInteger(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : fallback;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  return Number.isNaN(Date.parse(value)) ? null : value;
}

function parseTask(item: unknown): ScheduledTaskView | null {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const row = item as Record<string, unknown>;
  const id = text(row.id).trim();
  if (!id) return null;
  const nextRunAt = isoOrNull(row.nextRunAt);
  if (!nextRunAt) return null;
  return {
    id,
    title: text(row.title),
    prompt: text(row.prompt),
    intervalMinutes: safeInteger(row.intervalMinutes, UI_MIN_INTERVAL_MINUTES),
    status: text(row.status) || "active",
    nextRunAt,
    lastRunAt: isoOrNull(row.lastRunAt),
    failureCount: Math.max(0, safeInteger(row.failureCount, 0)),
    budgetFen: Math.max(0, safeInteger(row.budgetFen, 0)),
  };
}

/**
 * Defensive parse of the list endpoint. A malformed row is dropped instead of
 * breaking the whole list; a malformed envelope returns null so the caller can
 * show its error state.
 */
export function parseScheduledTaskList(body: unknown): ScheduledTaskView[] | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const tasks = (body as { tasks?: unknown }).tasks;
  if (!Array.isArray(tasks)) return null;
  return tasks.flatMap((item) => {
    const parsed = parseTask(item);
    return parsed ? [parsed] : [];
  });
}

/** Status tone; `disabled` is the consecutive-failure auto-disable state. */
export function taskTone(status: string): ScheduledTaskTone {
  if (status === "disabled") return "disabled";
  if (status === "paused") return "paused";
  return "active";
}

/** `每 N 分钟/小时/天` / `Every N minutes/hours/days`, preferring the largest unit. */
export function formatIntervalMinutes(minutes: number, locale: ScheduledTaskLocale): string {
  const safe =
    Number.isSafeInteger(minutes) && minutes >= UI_MIN_INTERVAL_MINUTES && minutes <= UI_MAX_INTERVAL_MINUTES
      ? minutes
      : UI_MIN_INTERVAL_MINUTES;
  const days = safe % (24 * 60) === 0 ? safe / (24 * 60) : 0;
  if (days >= 1) return locale === "en" ? `Every ${days} day${days === 1 ? "" : "s"}` : `每 ${days} 天`;
  const hours = safe % 60 === 0 ? safe / 60 : 0;
  if (hours >= 1) return locale === "en" ? `Every ${hours} hour${hours === 1 ? "" : "s"}` : `每 ${hours} 小时`;
  return locale === "en" ? `Every ${safe} minutes` : `每 ${safe} 分钟`;
}

/** `¥12.00`; 0 means the documented "use the account default" value. */
export function formatBudgetFen(fen: number, locale: ScheduledTaskLocale): string {
  if (!Number.isSafeInteger(fen) || fen <= 0) return locale === "en" ? "Account default" : "账户默认";
  return `¥${(fen / 100).toFixed(2)}`;
}

/** Localized absolute time, or null when the ISO string is not parseable. */
export function formatScheduledTime(iso: string | null, locale: ScheduledTaskLocale): string | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(at));
}

export type TaskStatusCopy = {
  label: string;
  description: string;
  tone: ScheduledTaskTone;
};

/**
 * Badge label plus the sentence under it. The auto-disable explanation is the
 * part the plan calls "consecutive-failure disabled state": the user has to
 * understand the task stopped itself and why.
 */
export function taskStatusCopy(
  task: Pick<ScheduledTaskView, "status" | "failureCount">,
  locale: ScheduledTaskLocale,
): TaskStatusCopy {
  const tone = taskTone(task.status);
  const failures = Math.max(0, task.failureCount);
  const remaining = Math.max(0, UI_MAX_FAILURES - failures);
  if (tone === "disabled" || failures >= UI_MAX_FAILURES) {
    return {
      tone: "disabled",
      label: locale === "en" ? "Auto-disabled" : "已自动停用",
      description:
        locale === "en"
          ? `Stopped itself after ${Math.max(failures, UI_MAX_FAILURES)} consecutive failures. Review the prompt, then create a new task.`
          : `连续失败 ${Math.max(failures, UI_MAX_FAILURES)} 次后自动停用。请检查提示词后重新创建任务。`,
    };
  }
  if (tone === "paused") {
    return {
      tone,
      label: locale === "en" ? "Paused" : "已暂停",
      description:
        locale === "en"
          ? "Paused tasks do not run; resuming restarts the interval from now."
          : "暂停期间不会运行；恢复后从当前时间重新计时。",
    };
  }
  return {
    tone,
    label: locale === "en" ? "Active" : "运行中",
    description:
      failures > 0
        ? locale === "en"
          ? `${failures} consecutive failure${failures === 1 ? "" : "s"}; ${remaining} more will auto-disable the task.`
          : `已连续失败 ${failures} 次，再失败 ${remaining} 次将自动停用。`
        : locale === "en"
          ? "Runs on schedule."
          : "按计划运行。",
  };
}

export type ScheduledTaskCopy = {
  title: string;
  description: string;
  disabledTitle: string;
  disabledBody: string;
  loading: string;
  empty: string;
  listHeading: string;
  createHeading: string;
  promptLabel: string;
  promptPlaceholder: string;
  titleLabel: string;
  titlePlaceholder: string;
  intervalLabel: string;
  budgetLabel: string;
  budgetHint: string;
  create: string;
  creating: string;
  pause: string;
  resume: string;
  remove: string;
  removing: string;
  nextRun: string;
  lastRun: string;
  neverRun: string;
  interval: string;
  budget: string;
  failures: string;
  status: string;
  refresh: string;
  errorPrefix: string;
  autoDisabledHint: string;
  createBoundHint: string;
};

export function scheduledTaskCopy(locale: ScheduledTaskLocale): ScheduledTaskCopy {
  if (locale === "en") {
    return {
      title: "Scheduled tasks",
      description:
        "Recurring tasks that the scheduler runs at a fixed interval. Each run is billed like a normal task, up to the per-run budget.",
      disabledTitle: "Scheduled tasks are not enabled",
      disabledBody:
        "This deployment has ENABLE_CRON_JOBS off, so the scheduled-task API and scheduler stay disabled for every account. Ask the operator to enable the flag.",
      loading: "Loading scheduled tasks…",
      empty: "No scheduled tasks yet. Create one below.",
      listHeading: "Your scheduled tasks",
      createHeading: "Create a scheduled task",
      promptLabel: "Prompt",
      promptPlaceholder: "What should run on every occurrence?",
      titleLabel: "Title (optional)",
      titlePlaceholder: "e.g. Weekly QC report",
      intervalLabel: "Interval",
      budgetLabel: "Per-run budget (CNY)",
      budgetHint: "0 uses the account default. At most ¥500 per run.",
      create: "Create task",
      creating: "Creating…",
      pause: "Pause",
      resume: "Resume",
      remove: "Delete",
      removing: "Deleting…",
      nextRun: "Next run",
      lastRun: "Last run",
      neverRun: "Not run yet",
      interval: "Interval",
      budget: "Budget",
      failures: "Failures",
      status: "Status",
      refresh: "Refresh",
      errorPrefix: "Request failed",
      autoDisabledHint: "This task stopped itself after repeated failures and only a new task can restart it.",
      createBoundHint: "5 minutes to 31 days; prompt up to 4000 characters; title up to 80.",
    };
  }
  return {
    title: "定时任务",
    description: "按固定间隔自动运行的重复任务。每次运行照常计费，并以单次预算为上限。",
    disabledTitle: "定时任务未启用",
    disabledBody:
      "当前部署关闭了 ENABLE_CRON_JOBS，定时任务接口与执行器对所有账户都不可用。请联系运维开启该开关。",
    loading: "正在加载定时任务…",
    empty: "还没有定时任务，可在下方创建。",
    listHeading: "我的定时任务",
    createHeading: "创建定时任务",
    promptLabel: "提示词",
    promptPlaceholder: "每次运行要执行什么？",
    titleLabel: "标题（可选）",
    titlePlaceholder: "例如：每周 QC 报告",
    intervalLabel: "运行间隔",
    budgetLabel: "单次预算（元）",
    budgetHint: "0 表示使用账户默认；单次最多 ¥500。",
    create: "创建任务",
    creating: "创建中…",
    pause: "暂停",
    resume: "恢复",
    remove: "删除",
    removing: "删除中…",
    nextRun: "下次运行",
    lastRun: "上次运行",
    neverRun: "尚未运行",
    interval: "间隔",
    budget: "预算",
    failures: "失败次数",
    status: "状态",
    refresh: "刷新",
    errorPrefix: "请求失败",
    autoDisabledHint: "连续失败后自动停用，只有重新创建任务才能恢复运行。",
    createBoundHint: "间隔 5 分钟至 31 天；提示词最多 4000 字；标题最多 80 字。",
  };
}

const ERROR_COPY: Record<string, { zh: string; en: string }> = {
  unauthenticated: { zh: "请先登录后再管理定时任务。", en: "Sign in to manage scheduled tasks." },
  scheduled_tasks_unavailable: {
    zh: "定时任务服务暂不可用，请稍后重试。",
    en: "The scheduled-task service is temporarily unavailable. Try again later.",
  },
  invalid_prompt: { zh: "提示词为空或格式无效。", en: "The prompt is empty or invalid." },
  invalid_interval: { zh: "运行间隔超出允许范围。", en: "The interval is outside the allowed range." },
  invalid_budget: { zh: "单次预算无效。", en: "The per-run budget is invalid." },
  invalid_title: { zh: "标题过长或包含控制字符。", en: "The title is too long or contains control characters." },
  invalid_conversation: { zh: "关联会话无效。", en: "The linked conversation is invalid." },
  invalid_status: { zh: "状态参数无效。", en: "The status value is invalid." },
  not_found: { zh: "任务不存在或已删除。", en: "The task does not exist or was deleted." },
  invalid_id: { zh: "任务编号无效。", en: "The task id is invalid." },
};

/** Human copy for an API error code; unknown codes are echoed, never hidden. */
export function scheduleErrorCopy(code: string, locale: ScheduledTaskLocale): string {
  const entry = ERROR_COPY[code];
  if (entry) return entry[locale];
  return locale === "en" ? `Request failed (${code}).` : `请求失败（${code}）。`;
}

export type ScheduleDraft = {
  prompt: string;
  title: string;
  intervalMinutes: number;
  budgetYuan: string;
};

export type DraftValidation =
  | { ok: true; value: { prompt: string; title: string; intervalMinutes: number; budgetFen: number } }
  | { ok: false; error: string };

const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * Client-side mirror of the server rules, so an obvious mistake is caught
 * before the round trip. The server remains the authority (`validateScheduleInput`
 * re-checks everything): this only trims the feedback loop.
 */
export function validateScheduleDraft(draft: ScheduleDraft): DraftValidation {
  const prompt = draft.prompt.trim();
  if (!prompt || prompt.length > UI_MAX_PROMPT_CHARS || CONTROL.test(prompt)) {
    return { ok: false, error: "invalid_prompt" };
  }
  const title = draft.title.trim();
  if (title.length > UI_MAX_TITLE_CHARS || CONTROL.test(title)) {
    return { ok: false, error: "invalid_title" };
  }
  const interval = Number(draft.intervalMinutes);
  if (!Number.isSafeInteger(interval) || interval < UI_MIN_INTERVAL_MINUTES || interval > UI_MAX_INTERVAL_MINUTES) {
    return { ok: false, error: "invalid_interval" };
  }
  const rawBudget = draft.budgetYuan.trim();
  const yuan = rawBudget === "" || rawBudget === "0" ? 0 : Number(rawBudget);
  if (!Number.isFinite(yuan) || yuan < 0) return { ok: false, error: "invalid_budget" };
  const budgetFen = Math.round(yuan * 100);
  if (!Number.isSafeInteger(budgetFen) || budgetFen < 0 || budgetFen > UI_MAX_BUDGET_FEN) {
    return { ok: false, error: "invalid_budget" };
  }
  return { ok: true, value: { prompt, title, intervalMinutes: interval, budgetFen } };
}
