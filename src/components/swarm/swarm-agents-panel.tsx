"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Send } from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import type { SwarmPlan } from "@/lib/agent/swarm/plan";
import { groupMembersByNode, memberFailed, type SwarmMemberView } from "@/lib/agent/swarm/ui";

/**
 * Agents 面板（任务侧栏）。
 *
 * 按计划节点分组、按轮次过滤、显示成员状态与失败标记，底部一个 steer 输入框。
 * steer 只 POST 到后端并清空输入：**不在本地伪造一条“已生效”的记录**——什么时候
 * 生效由 `appliedRound` 决定（下一轮），前端没有资格提前宣布。
 */
export function SwarmAgentsPanel({
  plan,
  members,
  parentRunId,
  swarmId,
  onSteered,
  className,
}: {
  plan: SwarmPlan | null;
  members: readonly SwarmMemberView[];
  parentRunId: string;
  swarmId: string;
  onSteered?: (body: unknown) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const [round, setRound] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  /** 服务端返回的「第几轮生效」；不本地猜，只回显 appliedRound。 */
  const [steeredRound, setSteeredRound] = useState<number | null>(null);

  const rounds = useMemo(() => {
    const set = new Set<number>();
    for (const member of members) set.add(member.round);
    return [...set].sort((a, b) => a - b);
  }, [members]);

  const groups = useMemo(
    () => groupMembersByNode(plan, members, round ?? undefined),
    [plan, members, round],
  );

  const steer = async () => {
    const text = draft.trim();
    if (!text || pending) return;
    setPending(true);
    setErrorCode(null);
    try {
      const response = await fetch(
        `/api/agent-runs/${encodeURIComponent(parentRunId)}/swarm/${encodeURIComponent(swarmId)}/steer`,
        {
          method: "POST",
          headers: { ...authHeaders(), "content-type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ text }),
        },
      );
      const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
      if (!response.ok) {
        setErrorCode(typeof body?.error === "string" ? body.error : `http_${response.status}`);
        return;
      }
      // 成功只清空草稿；列表刷新交给调用方，避免本地插入一条未生效的消息。
      setDraft("");
      const appliedRound = (body as { steer?: { appliedRound?: unknown } } | null)?.steer?.appliedRound;
      setSteeredRound(typeof appliedRound === "number" ? appliedRound : null);
      onSteered?.(body);
    } catch {
      setErrorCode("network_error");
    } finally {
      setPending(false);
    }
  };

  return (
    <div
      data-testid="swarm-agents-panel"
      className={cn("flex min-h-0 flex-col gap-2", className)}
    >
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-1 text-xs font-medium text-foreground/90">{t("swarm.agents.title")}</span>
        {rounds.map((index) => (
          <button
            key={index}
            type="button"
            aria-pressed={round === index}
            onClick={() => setRound(round === index ? null : index)}
            className={cn(
              "rounded border px-1.5 py-0.5 text-[10px] transition-colors",
              round === index
                ? "border-primary/50 bg-accent text-foreground"
                : "border-border/70 bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            {t("swarm.round.label", { round: index })}
          </button>
        ))}
      </div>

      {groups.length === 0 ? (
        <p className="px-1 py-4 text-center text-xs text-muted-foreground">{t("swarm.agents.empty")}</p>
      ) : (
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
          {groups.map((group) => (
            <div key={group.nodeName} data-swarm-agent-group={group.nodeName}>
              <p className="mb-1 truncate text-[11px] font-medium text-muted-foreground">{group.nodeName}</p>
              <ul className="space-y-1">
                {group.members.map((member) => (
                  <li
                    key={member.id}
                    data-swarm-agent={member.id}
                    data-swarm-agent-status={member.status}
                    className={cn(
                      "flex min-w-0 items-center gap-1.5 rounded-md border border-border/70 bg-card px-2 py-1",
                      memberFailed(member) && "border-destructive/40",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-foreground">
                      {member.nodeName}
                      {member.suffix ? ` · ${member.suffix}` : ""}
                      <span className="text-muted-foreground">{` #${member.ordinal}`}</span>
                    </span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">{member.role}</span>
                    {memberFailed(member) ? (
                      <AlertTriangle className="h-3 w-3 shrink-0 text-destructive" aria-hidden="true" />
                    ) : null}
                    <span
                      className={cn(
                        "shrink-0 rounded border border-border/70 px-1 py-0.5 text-[9px]",
                        memberFailed(member) ? "text-destructive" : "text-muted-foreground",
                      )}
                    >
                      {member.status}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      <div className="mt-auto border-t border-border/60 pt-2">
        <label className="mb-1 block text-[11px] font-medium text-muted-foreground" htmlFor="swarm-steer-input">
          {t("swarm.agents.steer")}
        </label>
        <div className="flex items-center gap-1">
          <input
            id="swarm-steer-input"
            data-testid="swarm-steer-input"
            value={draft}
            maxLength={2000}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void steer();
              }
            }}
            aria-label={t("swarm.agents.steer")}
            className="min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 text-xs text-foreground outline-none focus:border-foreground"
          />
          <button
            type="button"
            aria-label={t("swarm.agents.steer")}
            disabled={pending || !draft.trim()}
            onClick={() => void steer()}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-border text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        {errorCode ? (
          <p className="mt-1 font-mono text-[10px] text-destructive" data-swarm-steer-error={errorCode}>
            {errorCode}
          </p>
        ) : null}
        {steeredRound !== null ? (
          <p className="mt-1 text-[10px] text-muted-foreground" data-swarm-steer-applied={steeredRound}>
            {t("swarm.agents.steerApplied", { round: steeredRound })}
          </p>
        ) : null}
      </div>
    </div>
  );
}
