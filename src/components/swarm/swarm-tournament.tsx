"use client";

/**
 * 互评（锦标赛）子视图 —— 集群面板里的「账本」那一面。
 *
 * 为什么它必须能发起一次 pass：`POST .../tournament` 是唯一会写 `SwarmIdea` /
 * `SwarmComparison` 的入口，而在这次改动之前它没有任何调用方。也就是说这条链在界面上
 * 是死的：没有任何一段代码能让账本从空变成非空，读侧做得再漂亮也只会永远显示空态。
 * 所以这里既渲染账本、也提供一个**用户点击才发**的「跑一遍」按钮 —— 批评与裁决都是
 * 真实模型花费，绝不自动触发（集群终态也不会自己跑）。
 *
 * 三条口径沿用 `tournament.ts`，界面不许重解释：
 *   1. 没有比较账本就没有排名 —— 这里只显示胜/平/负与场次，从不显示分数；
 *   2. 平局只加 `ties`，不加胜场；
 *   3. 排名来自智能体互评，未经实验验证（这一行必须出现在结论旁边）。
 *
 * 提案来源只有一处：**成员会话里的答案**（`members[].resultText`）。这正是「把成员
 * 交出的答案两两比较」的字面意思，不从散文里另猜提案；答案少于两份就没有可比较的对象。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, Scale } from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import type { SwarmMemberView } from "@/lib/agent/swarm/ui";
import {
  activeIdeaCount,
  freshProposals,
  ideaLabel,
  readTournament,
  swarmErrorKey,
  tournamentCost,
  type TournamentView,
} from "@/lib/agent/swarm/client";

export function SwarmTournament({
  parentRunId,
  swarmId,
  members,
  readOnly = false,
  runnable = true,
  className,
}: {
  parentRunId: string;
  swarmId: string;
  members: readonly SwarmMemberView[];
  /** 分享/回放：只读，连「跑一遍」都不渲染。 */
  readOnly?: boolean;
  /**
   * 集群是否已经收尾。没跑完就互评等于拿半截答案去比较，花钱买一个错误结论，所以
   * 运行中只让看已有账本，不给发起入口。
   */
  runnable?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const [data, setData] = useState<TournamentView | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [busy, setBusy] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  /** 账本默认展开（≤3 条时它就是全部内容），但用户手动收起后不许被下次渲染顶回来。 */
  const [ledgerOpen, setLedgerOpen] = useState<boolean | null>(null);
  /** 上一次 pass 的账：0 次调用却什么都不说，会让人以为按钮坏了。 */
  const [lastPass, setLastPass] = useState<{ calls: number; skipped: number } | null>(null);
  const mounted = useRef(true);

  const url = `/api/agent-runs/${encodeURIComponent(parentRunId)}/swarm/${encodeURIComponent(swarmId)}/tournament`;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const response = await fetch(url, { headers: authHeaders(), cache: "no-store" });
      const body = readTournament(await response.json().catch(() => null));
      if (!mounted.current) return;
      if (!response.ok || !body) {
        setState("error");
        return;
      }
      setData(body);
      setState("ready");
    } catch {
      if (mounted.current) setState("error");
    }
  }, [url]);

  // 首读与 `swarm-dock` 的报告 effect 同一写法：整段放进 async IIFE，effect 体本身不
  // 直接调 setState（`load` 在 await 之后才写状态）。
  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  /** 成员答案即提案：空答案不是提案（那是失败，不是沉默）。 */
  const proposals = useMemo(
    () =>
      members
        .filter((member) => typeof member.resultText === "string" && member.resultText.trim().length > 0)
        .map((member) => ({ text: member.resultText, proposerMemberId: member.id })),
    [members],
  );

  const active = data ? activeIdeaCount(data.ideas) : 0;
  // 已在账本里的正文不重发：服务端只对「比较」幂等，提案是照单再建一行的。
  const fresh = data ? freshProposals(proposals, data.ideas).length : proposals.length;
  const cost = tournamentCost({ existingActive: active, fresh });

  const run = async () => {
    if (readOnly || busy || !data) return;
    setBusy(true);
    setErrorCode(null);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { ...authHeaders(), "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ proposals: freshProposals(proposals, data.ideas) }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
        if (!mounted.current) return;
        setErrorCode(typeof body?.error === "string" ? body.error : `http_${response.status}`);
        return;
      }
      // pass 的响应里只有「这次花了多少、跳过了多少」，账本本身要重读（POST 不回 `ledger`）。
      // 跳过数是必须显示的：预算打满或解析失败时，点了按钮而账面不变并不是「没反应」。
      const pass = (await response.json().catch(() => null)) as {
        calls?: unknown;
        skippedCritiques?: unknown;
        skippedPairs?: unknown;
      } | null;
      if (mounted.current) {
        const calls = typeof pass?.calls === "number" ? pass.calls : 0;
        const skipped =
          (Array.isArray(pass?.skippedCritiques) ? pass.skippedCritiques.length : 0) +
          (Array.isArray(pass?.skippedPairs) ? pass.skippedPairs.length : 0);
        setLastPass({ calls, skipped });
      }
      await load();
    } catch {
      if (mounted.current) setErrorCode("network_error");
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  // `#n` 是提案在账本里的稳定编号（创建顺序，从 1 开始）。名次会随比较变化，编号不会，
  // 所以两个列表都用它互相引用。
  const indexOf = useMemo(() => {
    const map = new Map<string, number>();
    (data?.ideas ?? []).forEach((idea, position) => map.set(idea.id, position + 1));
    return map;
  }, [data]);
  const textOf = useMemo(() => {
    const map = new Map<string, string>();
    (data?.ideas ?? []).forEach((idea) => map.set(idea.id, idea.text));
    return map;
  }, [data]);
  const labelOf = (ideaId: string) => ideaLabel(textOf.get(ideaId) ?? "");
  const refOf = (ideaId: string) => `#${indexOf.get(ideaId) ?? "?"}`;

  const hasLedger = (data?.ledger.count ?? 0) > 0;
  const runLabel = t(hasLedger ? "swarm.tournament.rerun" : "swarm.tournament.run", {
    critiques: cost.critiques,
    pairs: cost.pairs,
  });

  return (
    <div
      data-testid="swarm-tournament"
      data-swarm-tournament-state={state}
      className={cn("space-y-2", className)}
    >
      {state === "loading" ? (
        <p className="text-[11px] text-muted-foreground">{t("swarm.tournament.loading")}</p>
      ) : state === "error" || !data ? (
        <div className="space-y-1.5">
          <p className="text-[11px] text-destructive">{t("swarm.tournament.failed")}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded border border-border px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent"
          >
            {t("swarm.tournament.retry")}
          </button>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-1.5">
            <span
              className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground"
              data-swarm-ledger-count={data.ledger.count}
            >
              {t("swarm.tournament.stats", {
                count: data.ledger.count,
                ideas: data.ledger.ideasCovered,
              })}
            </span>
            <button
              type="button"
              aria-label={t("swarm.tournament.refresh")}
              title={t("swarm.tournament.refresh")}
              onClick={() => void load()}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          </div>

          {data.tally.entries.length === 0 ? (
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {data.ideas.length === 0
                ? t("swarm.tournament.empty")
                : t("swarm.tournament.ideasOnly", { count: data.ideas.length })}
            </p>
          ) : (
            <>
              <p
                className="text-[10px] text-muted-foreground"
                data-swarm-ranked-by={data.tally.rankedBy}
              >
                {t("swarm.tournament.rankBy")}
              </p>
              <ol className="space-y-px">
                {data.tally.entries.map((entry, position) => (
                  <li
                    key={entry.ideaId}
                    data-swarm-tally-entry={entry.ideaId}
                    className="flex items-baseline gap-1.5 rounded px-1 py-0.5 text-[11px] hover:bg-accent/40"
                  >
                    <span className="w-3 shrink-0 text-right font-mono text-[10px] text-muted-foreground">
                      {position + 1}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {refOf(entry.ideaId)}
                    </span>
                    <span className="min-w-0 flex-1 truncate" title={textOf.get(entry.ideaId) ?? ""}>
                      {labelOf(entry.ideaId)}
                    </span>
                    <span
                      className="shrink-0 font-mono text-[10px] text-foreground/80"
                      data-swarm-tally-record={`${entry.wins}-${entry.ties}-${entry.losses}`}
                    >
                      {entry.wins}
                      {t("swarm.tournament.wins")} {entry.ties}
                      {t("swarm.tournament.ties")} {entry.losses}
                      {t("swarm.tournament.losses")}
                    </span>
                  </li>
                ))}
              </ol>
            </>
          )}

          <details
            className="rounded-md border border-border/70 bg-card"
            data-swarm-ledger="true"
            open={ledgerOpen ?? (data.ledger.count > 0 && data.ledger.count <= 3)}
            onToggle={(event) => setLedgerOpen(event.currentTarget.open)}
          >
            <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1.5 text-[11px] [&::-webkit-details-marker]:hidden">
              <Scale className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-medium">{t("swarm.tournament.ledger")}</span>
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                {data.ledger.count}
              </span>
            </summary>
            {data.comparisons.length === 0 ? (
              <p className="border-t border-border/60 px-2 py-1.5 text-[11px] text-muted-foreground">
                {t("swarm.tournament.ledgerEmpty")}
              </p>
            ) : (
              <ul className="divide-y divide-border/50 border-t border-border/60">
                {data.comparisons.map((comparison) => {
                  // 一律把胜者放前面：`(a,b)` 是字典序，不是「谁赢了」，直接照抄方向会让
                  // 读者以为左边那份赢了。
                  const winnerId = comparison.winner === "b" ? comparison.bId : comparison.aId;
                  const loserId = comparison.winner === "b" ? comparison.aId : comparison.bId;
                  return (
                    <li
                      key={comparison.id}
                      data-swarm-comparison={comparison.id}
                      className="px-2 py-1.5"
                    >
                      <div className="flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                        {comparison.winner === "tie" ? (
                          <>
                            <span>{refOf(comparison.aId)}</span>
                            <span>{t("swarm.tournament.tie")}</span>
                            <span>{refOf(comparison.bId)}</span>
                          </>
                        ) : (
                          <>
                            <span className="text-foreground/80">{refOf(winnerId)}</span>
                            <span>{t("swarm.tournament.beat")}</span>
                            <span>{refOf(loserId)}</span>
                          </>
                        )}
                      </div>
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-[10px] leading-relaxed text-muted-foreground">
                        {comparison.rationale}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </details>

          <p
            className="text-[10px] leading-relaxed text-muted-foreground"
            data-swarm-elo-sample={data.eloAvailable ? "true" : "false"}
          >
            {data.eloAvailable
              ? t("swarm.tournament.ledgerComplete")
              : t("swarm.tournament.ledgerIncomplete")}
          </p>
          <p className="border-t border-border/60 pt-1.5 text-[10px] text-muted-foreground" data-swarm-rank-note="true">
            {t("swarm.rank.notValidated")}
          </p>

          {readOnly ? null : !runnable ? (
            hasLedger ? null : (
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {t("swarm.tournament.waitRun")}
              </p>
            )
          ) : cost.ideas < 2 ? (
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {t("swarm.tournament.needTwo")}
            </p>
          ) : (
            <button
              type="button"
              data-testid="swarm-tournament-run"
              data-swarm-cost={`${cost.critiques}-${cost.pairs}`}
              disabled={busy}
              title={t("swarm.tournament.costHint")}
              onClick={() => void run()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-[11px] font-medium text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? t("swarm.tournament.running") : runLabel}
            </button>
          )}

          {errorCode ? (
            <p
              className="text-[11px] leading-relaxed text-destructive"
              data-swarm-tournament-error={errorCode}
            >
              {t(swarmErrorKey(errorCode))}
            </p>
          ) : null}

          {lastPass ? (
            <p
              className="text-[10px] leading-relaxed text-muted-foreground"
              data-swarm-last-pass={`${lastPass.calls}-${lastPass.skipped}`}
            >
              {t("swarm.tournament.lastPass", { calls: lastPass.calls, skipped: lastPass.skipped })}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
