"use client";

/**
 * Scheduled-task management surface (WP7-f / B6-2).
 *
 * Lists the caller's own recurring tasks from `GET /api/scheduled-tasks`, lets
 * them create one (`POST`), pause/resume (`PATCH ?status=`) and delete
 * (`DELETE`). The consecutive-failure auto-disable state is derived from the
 * persisted `status`/`failureCount` by `scheduled-task-view.ts` so the rule is
 * testable without a DOM.
 *
 * No captured Biomni pixel reference exists for this surface, so the layout
 * reuses the existing settings primitives (`SettingsCard`, the shared input and
 * button classes) and the semantic tokens only — green stays the sole accent,
 * red is reserved for the destructive auto-disabled state.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, Pause, Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { SettingsCard } from "@/components/workbench/biomni/SettingsLayout";
import { inputCls, labelCls, outlineBtnCls, primaryBtnCls } from "@/components/workbench/biomni/settings-ui";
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
  validateScheduleDraft,
  type ScheduledTaskLocale,
  type ScheduledTaskTone,
  type ScheduledTaskView,
  type ScheduleDraft,
} from "@/lib/workflow/scheduled-task-view";

/** Interval presets offered by the form; any of them is a legal server value. */
const INTERVAL_PRESETS = [60, 6 * 60, 24 * 60, 7 * 24 * 60, 30 * 24 * 60];

const TONE_CLASS: Record<ScheduledTaskTone, string> = {
  active: "border-primary/40 bg-primary/15 text-foreground",
  paused: "border-border bg-muted text-muted-foreground",
  disabled: "border-destructive/40 bg-destructive/10 text-destructive",
};

const EMPTY_DRAFT: ScheduleDraft = { prompt: "", title: "", intervalMinutes: 24 * 60, budgetYuan: "0" };

function errorCodeOf(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const code = (body as { error?: unknown }).error;
  return typeof code === "string" && code ? code : null;
}

export type ScheduledTasksPanelProps = {
  /** `ENABLE_CRON_JOBS` from the server-side capability registry. */
  enabled: boolean;
  /** Injected rows for tests/SSR; when omitted the panel fetches on mount. */
  initialTasks?: ScheduledTaskView[];
  /** Forces the copy language; defaults to the app locale context. */
  locale?: ScheduledTaskLocale;
};

export function ScheduledTasksPanel({ enabled, initialTasks, locale: injectedLocale }: ScheduledTasksPanelProps) {
  const { locale: contextLocale } = useI18n();
  const locale: ScheduledTaskLocale = injectedLocale ?? (contextLocale === "en" ? "en" : "zh");
  const copy = useMemo(() => scheduledTaskCopy(locale), [locale]);

  const [tasks, setTasks] = useState<ScheduledTaskView[] | null>(initialTasks ?? null);
  const [loading, setLoading] = useState(initialTasks === undefined);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [draft, setDraft] = useState<ScheduleDraft>(EMPTY_DRAFT);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await fetch("/api/scheduled-tasks", { headers: authHeaders(), cache: "no-store" });
      const body = (await response.json().catch(() => null)) as unknown;
      if (!response.ok) {
        setError(scheduleErrorCopy(errorCodeOf(body) ?? `HTTP ${response.status}`, locale));
        setTasks(null);
        return;
      }
      const parsed = parseScheduledTaskList(body);
      if (!parsed) {
        setError(scheduleErrorCopy("scheduled_tasks_unavailable", locale));
        setTasks(null);
        return;
      }
      setTasks(parsed);
      setError("");
    } catch {
      setError(scheduleErrorCopy("scheduled_tasks_unavailable", locale));
      setTasks(null);
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, [locale]);

  useEffect(() => {
    if (!enabled || initialTasks !== undefined) return;
    void load();
  }, [enabled, initialTasks, load]);

  async function mutate(path: string, init: RequestInit): Promise<boolean> {
    try {
      const response = await fetch(path, {
        ...init,
        headers: { ...authHeaders(), "Content-Type": "application/json", ...(init.headers ?? {}) },
        cache: "no-store",
      });
      const body = (await response.json().catch(() => null)) as unknown;
      if (!response.ok) {
        setError(scheduleErrorCopy(errorCodeOf(body) ?? `HTTP ${response.status}`, locale));
        return false;
      }
      return true;
    } catch {
      setError(scheduleErrorCopy("scheduled_tasks_unavailable", locale));
      return false;
    }
  }

  async function onCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validated = validateScheduleDraft(draft);
    if (!validated.ok) {
      setError(scheduleErrorCopy(validated.error, locale));
      return;
    }
    setCreating(true);
    setError("");
    const ok = await mutate("/api/scheduled-tasks", {
      method: "POST",
      body: JSON.stringify({
        prompt: validated.value.prompt,
        title: validated.value.title,
        intervalMinutes: validated.value.intervalMinutes,
        budgetFen: validated.value.budgetFen,
      }),
    });
    setCreating(false);
    if (ok) {
      setDraft({ ...EMPTY_DRAFT, intervalMinutes: draft.intervalMinutes });
      await load();
    }
  }

  async function onToggle(task: ScheduledTaskView) {
    setBusyId(task.id);
    setError("");
    const next = taskTone(task.status) === "active" ? "paused" : "active";
    const ok = await mutate(`/api/scheduled-tasks/${encodeURIComponent(task.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ status: next }),
    });
    setBusyId("");
    if (ok) await load();
  }

  async function onDelete(task: ScheduledTaskView) {
    setBusyId(task.id);
    setError("");
    const ok = await mutate(`/api/scheduled-tasks/${encodeURIComponent(task.id)}`, { method: "DELETE" });
    setBusyId("");
    if (ok) await load();
  }

  return (
    <SettingsCard
      title={copy.title}
      description={copy.description}
      icon={<CalendarClock className="size-5 text-muted-foreground" aria-hidden="true" />}
    >
      {!enabled ? (
        <div
          data-testid="scheduled-tasks-disabled"
          role="status"
          className="rounded-lg border border-border bg-muted/60 px-4 py-3 text-sm"
        >
          <p className="font-medium text-foreground">{copy.disabledTitle}</p>
          <p className="mt-1 text-muted-foreground">{copy.disabledBody}</p>
        </div>
      ) : (
        <div className="space-y-5">
          {error ? (
            <p
              role="alert"
              data-testid="scheduled-tasks-error"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {error}
            </p>
          ) : null}

          <form data-testid="scheduled-task-create" className="space-y-3" onSubmit={onCreate}>
            <h3 className="text-sm font-semibold text-foreground">{copy.createHeading}</h3>
            <div className="space-y-1.5">
              <label className={labelCls} htmlFor="scheduled-task-prompt">
                {copy.promptLabel}
              </label>
              <textarea
                id="scheduled-task-prompt"
                className={cn(inputCls, "min-h-20 resize-y py-2")}
                placeholder={copy.promptPlaceholder}
                value={draft.prompt}
                maxLength={4000}
                onChange={(event) => setDraft((prev) => ({ ...prev, prompt: event.target.value }))}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className={labelCls} htmlFor="scheduled-task-title">
                  {copy.titleLabel}
                </label>
                <input
                  id="scheduled-task-title"
                  className={inputCls}
                  placeholder={copy.titlePlaceholder}
                  value={draft.title}
                  maxLength={80}
                  onChange={(event) => setDraft((prev) => ({ ...prev, title: event.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <label className={labelCls} htmlFor="scheduled-task-interval">
                  {copy.intervalLabel}
                </label>
                <select
                  id="scheduled-task-interval"
                  className={inputCls}
                  value={draft.intervalMinutes}
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, intervalMinutes: Number(event.target.value) }))
                  }
                >
                  {INTERVAL_PRESETS.map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {formatIntervalMinutes(minutes, locale)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="space-y-1.5">
              <label className={labelCls} htmlFor="scheduled-task-budget">
                {copy.budgetLabel}
              </label>
              <input
                id="scheduled-task-budget"
                className={cn(inputCls, "sm:max-w-40")}
                type="number"
                min={0}
                max={UI_MAX_BUDGET_FEN / 100}
                step="0.01"
                inputMode="decimal"
                value={draft.budgetYuan}
                onChange={(event) => setDraft((prev) => ({ ...prev, budgetYuan: event.target.value }))}
              />
              <p className="text-xs text-muted-foreground">{copy.budgetHint}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button type="submit" className={primaryBtnCls} disabled={creating}>
                <Plus className="size-4" aria-hidden="true" />
                {creating ? copy.creating : copy.create}
              </button>
              <span className="text-xs text-muted-foreground">{copy.createBoundHint}</span>
            </div>
          </form>

          <div className="space-y-3 border-t border-border pt-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-foreground">{copy.listHeading}</h3>
              <button
                type="button"
                className={outlineBtnCls}
                onClick={() => void load()}
                disabled={refreshing}
              >
                <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} aria-hidden="true" />
                {copy.refresh}
              </button>
            </div>
            {loading && tasks === null ? (
              <p className="text-sm text-muted-foreground" data-testid="scheduled-tasks-loading">
                {copy.loading}
              </p>
            ) : tasks && tasks.length === 0 ? (
              <p className="text-sm text-muted-foreground" data-testid="scheduled-tasks-empty">
                {copy.empty}
              </p>
            ) : tasks ? (
              <ul className="space-y-3" data-testid="scheduled-task-list">
                {tasks.map((task) => (
                  <ScheduledTaskRow
                    key={task.id}
                    task={task}
                    locale={locale}
                    busy={busyId === task.id}
                    onToggle={() => void onToggle(task)}
                    onDelete={() => void onDelete(task)}
                  />
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      )}
    </SettingsCard>
  );
}

function ScheduledTaskRow({
  task,
  locale,
  busy,
  onToggle,
  onDelete,
}: {
  task: ScheduledTaskView;
  locale: ScheduledTaskLocale;
  busy: boolean;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const copy = scheduledTaskCopy(locale);
  const status = taskStatusCopy(task, locale);
  const tone = status.tone;
  const nextRun = formatScheduledTime(task.nextRunAt, locale);
  const lastRun = formatScheduledTime(task.lastRunAt, locale);

  return (
    <li
      data-testid={`scheduled-task-${task.id}`}
      data-status={tone}
      className="rounded-lg border border-border bg-background p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-sm font-medium text-foreground" data-testid="scheduled-task-title">
              {task.title || task.prompt}
            </p>
            <span
              data-testid="scheduled-task-status"
              className={cn("rounded-full border px-2 py-0.5 text-[11px] font-medium", TONE_CLASS[tone])}
            >
              {status.label}
            </span>
          </div>
          <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{task.prompt}</p>
          <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <div>
              <dt className="inline font-medium text-foreground">{copy.interval}</dt>{" "}
              <dd className="inline">{formatIntervalMinutes(task.intervalMinutes, locale)}</dd>
            </div>
            <div>
              <dt className="inline font-medium text-foreground">{copy.budget}</dt>{" "}
              <dd className="inline">{formatBudgetFen(task.budgetFen, locale)}</dd>
            </div>
            <div>
              <dt className="inline font-medium text-foreground">{copy.nextRun}</dt>{" "}
              <dd className="inline">{nextRun ?? task.nextRunAt}</dd>
            </div>
            <div>
              <dt className="inline font-medium text-foreground">{copy.lastRun}</dt>{" "}
              <dd className="inline">{lastRun ?? copy.neverRun}</dd>
            </div>
            <div>
              <dt className="inline font-medium text-foreground">{copy.failures}</dt>{" "}
              <dd className="inline">
                {task.failureCount}/{UI_MAX_FAILURES}
              </dd>
            </div>
          </dl>
          <p
            data-testid="scheduled-task-status-description"
            className={cn("mt-2 text-xs", tone === "disabled" ? "text-destructive" : "text-muted-foreground")}
          >
            {status.description}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {tone === "active" ? (
            <button type="button" className={outlineBtnCls} onClick={onToggle} disabled={busy}>
              <Pause className="size-3.5" aria-hidden="true" />
              {copy.pause}
            </button>
          ) : tone === "paused" ? (
            <button type="button" className={outlineBtnCls} onClick={onToggle} disabled={busy}>
              <Play className="size-3.5" aria-hidden="true" />
              {copy.resume}
            </button>
          ) : null}
          <button
            type="button"
            className={cn(outlineBtnCls, "text-destructive hover:text-destructive")}
            onClick={onDelete}
            disabled={busy}
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
            {busy ? copy.removing : copy.remove}
          </button>
        </div>
      </div>
    </li>
  );
}
