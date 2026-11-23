"use client";

import { cn } from "@/lib/utils";
import {
  describeError,
  FAILURE_STAGE_LABELS,
  isFailureStage,
  type FailureStage,
} from "@/lib/agent/error-registry";

/**
 * Run-level status notices (W3 + W4).
 *
 * `RunFailureNotice` is the ONLY way a failure code reaches the screen. It
 * answers three questions in order, because that is the order a user asks them:
 *   1. how far did the run get?          → stage label (unknown stage = no line)
 *   2. what actually happened?           → `describeError(code).copyZh`
 *   3. is retrying worth anything?       → retryable yes/no, stated either way
 * The raw code is still available, but folded into `<details>` so it never
 * leads. An unknown code shows `UNKNOWN_ERROR_COPY`, never the bare identifier.
 *
 * `EngineVersionBadge` / `VersionSensitiveNote` live here too: both are
 * run-level disclosures read from the same manifest (`manifestJson.engine`).
 */

type Locale = "zh" | "en";

const STAGE_LABELS_EN: Record<FailureStage, string> = {
  plan_validation: "Plan validation stage",
  plan_create_billing: "Billing & start stage",
  sandbox_execution: "Sandbox execution stage",
  artifact_publish: "Artifact publish stage",
};

export function RunFailureNotice({
  code,
  stage,
  locale,
  className,
  onRetry,
}: {
  code?: string | null;
  stage?: string | null;
  locale: Locale;
  className?: string;
  onRetry?: () => void;
}) {
  const en = locale === "en";
  const described = describeError(code);
  // A persisted stage wins; otherwise the registry's stage for the code. Unknown
  // stages are dropped rather than guessed — a wrong stage sends the user to the
  // wrong fix.
  const stageKey = isFailureStage(stage) ? stage : described.stage;
  const stageLabel = stageKey
    ? en
      ? STAGE_LABELS_EN[stageKey]
      : FAILURE_STAGE_LABELS[stageKey]
    : null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-run-failure="true"
      data-failure-known={described.known ? "true" : "false"}
      className={cn(
        "rounded-md border border-destructive/40 bg-destructive/5 p-3 text-left text-sm text-foreground",
        className,
      )}
    >
      <p className="font-medium text-destructive">
        {en ? "This run stopped" : "本次运行未完成"}
      </p>
      {stageLabel ? (
        <p className="mt-1 text-xs text-muted-foreground" data-failure-stage={stageKey}>
          {stageLabel}
        </p>
      ) : null}
      <p className="mt-1.5" data-failure-copy="true">
        {described.copyZh}
      </p>
      <p
        className={cn(
          "mt-1.5 text-xs",
          described.retryable ? "text-muted-foreground" : "text-amber-700 dark:text-amber-300",
        )}
        data-failure-retryable={described.retryable ? "true" : "false"}
      >
        {described.retryable
          ? en
            ? "Retrying the same request can succeed."
            : "可以重试：同样的请求再发一次有机会成功。"
          : en
            ? "Retrying will not help — follow the message above."
            : "重试无用，请按上面的提示处理。"}
      </p>
      {onRetry && described.retryable ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 rounded border border-border px-2 py-1 text-xs transition-colors hover:bg-muted/50"
        >
          {en ? "Retry" : "重试"}
        </button>
      ) : null}
      <details className="mt-2 text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none">
          {en ? "Raw error code" : "原始错误码"}
        </summary>
        <code className="mt-1 block break-all font-mono" data-failure-code="true">
          {described.code || "—"}
        </code>
      </details>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * W4 — engine version disclosure
 * ------------------------------------------------------------------ */

export type EngineBadgeValue = {
  name: string;
  version: string;
  /** True when the metric can move between patch versions of this engine. */
  versionSensitive: boolean;
};

/**
 * Read `engine{name,version}` out of a run manifest. Anything malformed,
 * empty or absent returns `null` — a missing badge is correct, an error toast
 * for a missing badge is not.
 */
export function parseManifestEngine(manifestJson: string | null | undefined): EngineBadgeValue | null {
  if (typeof manifestJson !== "string" || !manifestJson.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestJson);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const engine = (parsed as { engine?: unknown }).engine;
  if (!engine || typeof engine !== "object") return null;
  const row = engine as { name?: unknown; version?: unknown; versionSensitive?: unknown };
  const name = typeof row.name === "string" ? row.name.trim() : "";
  const version = typeof row.version === "string" ? row.version.trim() : "";
  if (!name || !version) return null;
  return { name, version, versionSensitive: row.versionSensitive === true };
}

export function EngineVersionBadge({
  manifestJson,
  locale,
  className,
}: {
  manifestJson: string | null | undefined;
  locale: Locale;
  className?: string;
}) {
  const engine = parseManifestEngine(manifestJson);
  if (!engine) return null;
  return (
    <span
      data-engine-badge="true"
      title={
        locale === "en"
          ? `Computed with ${engine.name} ${engine.version}`
          : `由 ${engine.name} ${engine.version} 计算`
      }
      className={cn(
        "inline-flex items-center gap-1 rounded border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground",
        className,
      )}
    >
      <span className="text-foreground/80">{engine.name}</span>
      <span className="tabular-nums">{engine.version}</span>
    </span>
  );
}

/** Shown next to version-sensitive metrics so a number is not read as a fact. */
export function VersionSensitiveNote({
  locale,
  className,
}: {
  locale: Locale;
  className?: string;
}) {
  return (
    <p data-version-sensitive-note="true" className={cn("text-[11px] text-muted-foreground", className)}>
      {locale === "en"
        ? "Changes with engine version — not a basis for conclusions."
        : "随版本变化，不作结论判据。"}
    </p>
  );
}
