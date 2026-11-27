"use client";

import { AlertTriangle, FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { TraceTimeline, type TraceEvent } from "@/components/workbench/biomni/trace-timeline";
import { memberFailed, summariseSwarm, type SwarmMemberView } from "@/lib/agent/swarm/ui";
import { swarmErrorKey, type SwarmReport } from "@/lib/agent/swarm/client";

/**
 * 结果区。
 *
 * 汇总（覆盖 N/M、轮次、失败数）+ 每个成员可展开。展开体复用 `trace-timeline`：
 * 成员结果本来就是一段 answer，沿用它现有的卡片与轮次标签，不再造一套第二视觉。
 * `swarm.rank.notValidated` 固定出现在汇总下方——R3 要求结论区带未实验验证标记。
 */
export function SwarmResults({
  members,
  rounds,
  report = null,
  reportState = "idle",
  reportErrorCode,
  onRetryReport,
  className,
}: {
  members: readonly SwarmMemberView[];
  rounds?: readonly { index: number }[];
  /** 收轮后由 S4 生成的报告（`GET .../swarm/[swarmId]/report`）。 */
  report?: SwarmReport | null;
  reportState?: "idle" | "loading" | "pending" | "ready" | "failed";
  /** 运行自己的失败码：没有报告时用来区分「没写完」和「跑挂了」。 */
  reportErrorCode?: string;
  onRetryReport?: () => void;
  className?: string;
}) {
  const { t } = useI18n();
  const summary = summariseSwarm(members, rounds ?? []);

  return (
    <div data-testid="swarm-results" className={cn("space-y-2", className)}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-medium text-foreground/90">
          {t("swarm.results.summary", {
            covered: summary.covered,
            total: summary.total,
            rounds: summary.rounds.length,
          })}
        </span>
        {summary.failed > 0 ? (
          <span
            className="inline-flex items-center gap-1 rounded border border-destructive/40 px-1.5 py-0.5 text-[10px] text-destructive"
            data-swarm-failed={summary.failed}
          >
            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
            {t("swarm.results.failed", { count: summary.failed })}
          </span>
        ) : null}
      </div>

      <ul className="space-y-1">
        {members.map((member) => (
          <li key={member.id}>
            <SwarmMemberDetails member={member} />
          </li>
        ))}
      </ul>

      <SwarmReportBlock
        report={report}
        state={reportState}
        errorCode={reportErrorCode}
        onRetry={onRetryReport}
      />

      <p className="border-t border-border/60 pt-1.5 text-[10px] text-muted-foreground" data-swarm-rank-note="true">
        {t("swarm.rank.notValidated")}
      </p>
    </div>
  );
}

function SwarmReportBlock({
  report,
  state,
  errorCode,
  onRetry,
}: {
  report: SwarmReport | null;
  state: "idle" | "loading" | "pending" | "ready" | "failed";
  errorCode?: string;
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  if (state === "idle") return null;

  return (
    <section
      data-testid="swarm-report"
      data-swarm-report-state={state}
      className="rounded-md border border-border/70 bg-card"
    >
      <div className="flex items-center gap-1.5 border-b border-border/60 px-2 py-1.5">
        <FileText className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium">{t("swarm.report.title")}</span>
      </div>

      {state === "ready" && report ? (
        <div className="px-2 py-1.5">
          {report.coverage ? (
            <p className="mb-1 text-[10px] text-muted-foreground" data-swarm-report-coverage="true">
              {report.coverage}
            </p>
          ) : null}
          {/* 报告是 markdown 文本；这一版按原样显示，不引第二套渲染器（成员答案已用
              TraceTimeline，报告要的是可复制的一整段结论）。 */}
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words font-sans text-[11px] leading-relaxed text-foreground/90">
            {report.reportText}
          </pre>
        </div>
      ) : state === "loading" ? (
        <p className="px-2 py-1.5 text-[11px] text-muted-foreground">{t("swarm.report.loading")}</p>
      ) : state === "pending" ? (
        <div className="space-y-1 px-2 py-1.5">
          <p className="text-[11px] text-muted-foreground">{t("swarm.report.pending")}</p>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="rounded border border-border px-2 py-1 text-[10px] text-muted-foreground hover:bg-accent"
            >
              {t("swarm.report.retry")}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-1 px-2 py-1.5">
          <p className="text-[11px] text-destructive">{t("swarm.report.failed")}</p>
          {errorCode ? (
            <p className="text-[10px] leading-relaxed text-muted-foreground" data-swarm-report-error={errorCode}>
              {t(swarmErrorKey(errorCode))}
            </p>
          ) : null}
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="rounded border border-border px-2 py-1 text-[10px] text-muted-foreground hover:bg-accent"
            >
              {t("swarm.report.retry")}
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}

function SwarmMemberDetails({ member }: { member: SwarmMemberView }) {
  const failed = memberFailed(member);
  // 成员的 round 从 1 开始；TraceEvent 的 round 是 0 基（trace-timeline 会 +1 显示）。
  const events: TraceEvent[] = member.resultText
    ? [{ kind: "answer", round: Math.max(0, member.round - 1), text: member.resultText }]
    : [];

  return (
    <details
      data-testid="swarm-result-member"
      data-swarm-member={member.id}
      className={cn(
        "group rounded-md border border-border/70 bg-card",
        failed && "border-destructive/40",
      )}
    >
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1.5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-foreground">
          {member.nodeName}
          {member.suffix ? ` · ${member.suffix}` : ""}
        </span>
        <span className="shrink-0 text-[10px] text-muted-foreground">{member.role}</span>
        {failed ? <AlertTriangle className="h-3 w-3 shrink-0 text-destructive" aria-hidden="true" /> : null}
        <span
          className={cn(
            "shrink-0 rounded border border-border/70 px-1 py-0.5 text-[9px]",
            failed ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {failed && member.errorCode ? member.errorCode : member.status}
        </span>
      </summary>
      <div className="border-t border-border/60 px-2 pb-2">
        {events.length ? (
          <TraceTimeline events={events} className="mt-1" />
        ) : (
          <p className="py-1 font-mono text-[10px] text-muted-foreground">{member.status}</p>
        )}
      </div>
    </details>
  );
}
