"use client";

import { useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { SectionBar } from "@/components/workbench/biomni/shell";
import type { SwarmFlowApi } from "@/lib/hooks/use-swarm-flow";
import { SwarmAgentsPanel } from "./swarm-agents-panel";
import { SwarmResults } from "./swarm-results";

/**
 * 右侧「集群」分区。
 *
 * 只做投影：计划、成员、轮次、报告全部来自 `useSwarmFlow` 里的服务端视图，
 * 本组件不取数、不发请求（steering 由 `SwarmAgentsPanel` 自己的输入框负责）。
 * 面板标题/关闭按钮沿用任务栏 `SectionBar`，与其它分区同一套视觉。
 */
export function SwarmDockPanel({
  api,
  onClose,
  className,
}: {
  api: SwarmFlowApi;
  onClose?: () => void;
  className?: string;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<"agents" | "results">("agents");
  const [collapsed, setCollapsed] = useState(false);
  const swarm = api.swarm;
  const failed = api.members.filter((member) => member.status === "error");

  return (
    <div
      data-testid="swarm-dock-panel"
      className={cn("flex min-h-[80px] flex-1 flex-col overflow-hidden border-t border-border", className)}
    >
      <SectionBar
        title={t("panel.swarm")}
        collapsed={collapsed}
        onToggle={() => setCollapsed((value) => !value)}
        right={
          onClose ? (
            <button
              type="button"
              aria-label={t("common.close")}
              onClick={onClose}
              className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : undefined
        }
      />

      {collapsed ? null : (
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-2">
          {swarm ? (
            <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
              <span data-swarm-status={swarm.status}>{t("swarm.panel.status", { status: swarm.status })}</span>
              {api.pumpError ? (
                <span className="font-mono text-destructive" data-swarm-pump-error={api.pumpError}>
                  {api.pumpError}
                </span>
              ) : null}
            </div>
          ) : (
            <p className="px-1 py-2 text-[11px] text-muted-foreground">
              {api.blockedKey ? t(api.blockedKey) : !api.gate.ok ? t(api.gate.messageKey) : t("swarm.panel.empty")}
            </p>
          )}

          {swarm ? (
            <>
              <div className="flex items-center gap-1">
                {(
                  [
                    ["agents", "swarm.panel.tabAgents"],
                    ["results", "swarm.panel.tabResults"],
                  ] as const
                ).map(([value, key]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={tab === value}
                    onClick={() => setTab(value)}
                    className={cn(
                      "inline-flex h-6 items-center rounded px-2 text-[11px] transition-colors",
                      tab === value
                        ? "bg-primary/10 font-medium text-primary"
                        : "text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    {t(key)}
                  </button>
                ))}
              </div>

              {tab === "agents" ? (
                <SwarmAgentsPanel
                  className="min-h-0 flex-1"
                  plan={swarm.plan}
                  members={api.members}
                  parentRunId={api.runId ?? ""}
                  swarmId={swarm.id}
                  onSteered={() => void api.refresh()}
                />
              ) : (
                <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
                  {failed.length ? (
                    <ul className="space-y-1" data-swarm-failed-members="true">
                      {failed.map((member) => (
                        <li key={member.id} className="flex items-start gap-1 text-[11px] text-destructive">
                          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="min-w-0 flex-1 break-words">
                            {t("swarm.panel.failedMember", {
                              name: `${member.nodeName}${member.suffix ? ` · ${member.suffix}` : ""} #${member.ordinal}`,
                              reason: member.errorCode || member.status,
                            })}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  <SwarmResults members={api.members} rounds={api.rounds} />

                  <div className="border-t border-border/60 pt-2">
                    <p className="text-[11px] font-medium text-muted-foreground">{t("swarm.panel.report")}</p>
                    {api.report ? (
                      <>
                        {api.report.coverage ? (
                          <p className="mt-1 text-[11px] text-muted-foreground" data-swarm-coverage="true">
                            {t("swarm.panel.coverage", { coverage: api.report.coverage })}
                          </p>
                        ) : null}
                        <pre
                          data-testid="swarm-report-text"
                          className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-2 font-mono text-[11px] text-foreground"
                        >
                          {api.report.reportText}
                        </pre>
                      </>
                    ) : (
                      <p className="mt-1 text-[11px] text-muted-foreground" data-swarm-report-pending="true">
                        {t("swarm.panel.reportPending")}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
