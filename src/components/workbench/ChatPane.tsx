"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { authHeaders } from "@/lib/client-auth";
import { groupCatalogItemsByDomain, type BiomniDomain } from "@/lib/pipelines/catalog";
import {
  WORKBENCH_MODE_HINTS,
  WORKBENCH_MODE_LABELS,
  type WorkbenchMode,
} from "@/lib/workbench/mode";

type PipelineItem = {
  id: string;
  name: string;
  description: string;
  comingSoon?: boolean;
  priceCopy?: string;
  domain?: BiomniDomain;
  maturity?: string;
  formalUse?: string;
};

type DataQaItem = {
  name: string;
  detectedKind?: string;
  summary?: string;
  issues?: { level: string; message: string }[];
};

type Card = {
  kind: string;
  plan?: { id: string; name: string; estimateCredits: string; steps: string[] };
  headline?: string;
  readyFor?: string[];
  text?: string;
  items?: Array<PipelineItem | DataQaItem>;
  docs?: { id: string; title: string; snippet: string }[];
  pipelineId?: string;
  name?: string;
  reason?: string;
  sampleCount?: number;
  params?: Record<string, unknown>;
};

type Msg = { id: string; role: "user" | "assistant"; content: string; cards?: Card[] };

function isPipelineItem(item: PipelineItem | DataQaItem): item is PipelineItem {
  return "id" in item && typeof item.id === "string";
}

const MODE_CHIPS: Record<WorkbenchMode, string[]> = {
  explore: ["肺癌空间微环境有哪些常见分析假设？", "空间转录组与单细胞如何互补？", "人源 WGS 能否直接提交？"],
  orchestrate: ["帮我分析肺癌空间单细胞数据，找出免疫抑制微环境", "用 BioGenius 规划 ChIP-seq", "做单细胞 RNA-Seq 编排"],
  catalog: ["查看分析目录", "帮我做 bulk RNA-seq 差异分析", "画一张火山图"],
};

export function ChatPane({
  mode,
  reviseNonce,
  onPlan,
  onNeedLogin,
}: {
  mode: WorkbenchMode;
  reviseNonce?: number;
  onPlan: (id: string) => void;
  onNeedLogin: () => void;
}) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [cid, setCid] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!reviseNonce) return;
    void send("根据日志修订计划");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire once per nonce
  }, [reviseNonce]);

  async function pickPipeline(item: PipelineItem) {
    if (item.comingSoon) {
      toast.message("即将上线", { description: `${item.name} 暂不可提交` });
      return;
    }
    const res = await fetch("/api/plans", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ pipelineId: item.id }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "无法起草计划");
      return;
    }
    onPlan(data.plan.id);
    toast.success(`已起草「${item.name}」`);
  }

  async function upgradeDraft(card: Card) {
    if (!card.pipelineId) return;
    const res = await fetch("/api/plans", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({
        pipelineId: card.pipelineId,
        sampleCount: card.sampleCount,
        params: card.params,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "无法升级为草案");
      return;
    }
    onPlan(data.plan.id);
    toast.success(`已升级为草案「${card.name || card.pipelineId}」— 仍须确认才预冻结`);
  }

  async function send(text: string) {
    const query = text.trim();
    if (!query || loading) return;
    setInput("");
    setMessages((m) => [...m, { id: crypto.randomUUID(), role: "user", content: query }]);
    setLoading(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ query, conversationId: cid, mode }),
      });
      if (res.status === 401) return onNeedLogin();
      const data = await res.json();
      if (data.conversationId) setCid(data.conversationId);
      const cards = (data.cards || []) as Card[];
      const plan = cards.find((c) => c.kind === "plan")?.plan;
      if (plan?.id) onPlan(plan.id);
      setMessages((m) => [
        ...m,
        { id: crypto.randomUUID(), role: "assistant", content: data.reply, cards },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="flex min-h-0 flex-col border-r border-border bg-background text-foreground">
      <div className="border-b border-border px-3 py-2 text-xs text-muted-foreground">
        <span className="uppercase tracking-wider">智生对话</span>
        <span className="ml-2 text-sky-700 dark:text-sky-300">· {WORKBENCH_MODE_LABELS[mode]}</span>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {messages.length === 0 && (
          <div className="rounded-xl border border-border bg-card p-4 text-sm leading-relaxed text-muted-foreground">
            <p className="font-medium text-foreground">你好，我是智生。</p>
            <p className="mt-2">{WORKBENCH_MODE_HINTS[mode]}</p>
            <p className="mt-1 text-xs">任何跑算路径都须你确认后才会预冻结积分。</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {MODE_CHIPS[mode].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => send(q)}
                  className="rounded-md bg-sky-50 px-3 py-1 text-xs text-sky-700 hover:bg-sky-100 dark:bg-sky-500/10 dark:text-sky-300 dark:hover:bg-sky-500/20"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={m.role === "user" ? "flex justify-end" : ""}>
            <div
              className={
                m.role === "user"
                  ? "max-w-[90%] rounded-2xl bg-sky-600 px-3 py-2 text-sm text-white"
                  : "max-w-[95%] rounded-2xl bg-muted px-3 py-2 text-sm text-foreground"
              }
            >
              {m.content}
              {m.cards?.map((c, i) => {
                if (c.kind === "plan" && c.plan) {
                  return (
                    <button
                      key={i}
                      type="button"
                      className="mt-2 block w-full rounded-lg border border-sky-200 bg-sky-50 px-2 py-2 text-left text-xs text-sky-800 dark:border-sky-700/50 dark:bg-slate-950 dark:text-sky-200"
                      onClick={() => onPlan(c.plan!.id)}
                    >
                      计划 {c.plan.name} · 预估 {c.plan.estimateCredits} 积分
                    </button>
                  );
                }
                if (c.kind === "upgrade_draft" && c.pipelineId) {
                  return (
                    <button
                      key={i}
                      type="button"
                      className="mt-2 block w-full rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-2 text-left text-xs text-emerald-900 dark:border-emerald-700/50 dark:bg-emerald-950/40 dark:text-emerald-100"
                      onClick={() => void upgradeDraft(c)}
                    >
                      升级为草案 · {c.name || c.pipelineId}
                      <div className="mt-0.5 text-[11px] opacity-80">{c.reason}</div>
                    </button>
                  );
                }
                if (c.kind === "data_qa") {
                  return (
                    <div
                      key={i}
                      className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2 py-2 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-background dark:text-amber-100/90"
                    >
                      <div className="font-medium text-amber-800 dark:text-amber-200">{c.headline || "数据体检"}</div>
                      {c.readyFor?.length ? (
                        <div className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-300">
                          可继续：{c.readyFor.join("、")}
                        </div>
                      ) : null}
                      <ul className="mt-1 space-y-1 text-[11px] text-muted-foreground">
                        {(c.items || []).filter((it): it is DataQaItem => "name" in it).map((it) => (
                          <li key={it.name}>
                            <span className="text-foreground">
                              {it.name} · {it.detectedKind}
                            </span>
                            <div>{it.summary}</div>
                            {(it.issues || [])
                              .filter((issue) => issue.level !== "info")
                              .slice(0, 4)
                              .map((issue) => (
                                <div
                                  key={issue.message}
                                  className={
                                    issue.level === "error"
                                      ? "text-rose-600 dark:text-rose-300"
                                      : "text-amber-700 dark:text-amber-200/80"
                                  }
                                >
                                  [{issue.level}] {issue.message}
                                </div>
                              ))}
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                }
                if (c.kind === "notice" && c.text) {
                  return (
                    <div
                      key={i}
                      className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2 py-2 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-100"
                    >
                      {c.text}
                    </div>
                  );
                }
                if (c.kind === "citations" && c.docs?.length) {
                  return (
                    <div key={i} className="mt-2 flex flex-wrap gap-1">
                      {c.docs.map((d) => (
                        <span
                          key={d.id}
                          className="rounded-md border border-border bg-background px-2 py-0.5 text-[10px] text-muted-foreground"
                          title={d.snippet}
                        >
                          依据 · {d.title}
                        </span>
                      ))}
                    </div>
                  );
                }
                if (c.kind === "pipelines" && c.items?.length) {
                  const catalogItems = c.items.filter(isPipelineItem);
                  if (!catalogItems.length) return null;
                  return (
                    <div key={i} className="mt-2 space-y-2">
                      {groupCatalogItemsByDomain(catalogItems).map((g) => (
                        <div key={g.domain}>
                          <div className="mb-1 text-[11px] text-muted-foreground">
                            {g.label}
                            <span className="ml-1 font-mono text-[10px] text-muted-foreground/70">{g.domain}</span>
                          </div>
                          <div className="space-y-1">
                            {g.items.map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => void pickPipeline(item)}
                                className={
                                  item.comingSoon
                                    ? "block w-full cursor-not-allowed rounded-lg border border-border bg-muted/40 px-2 py-2 text-left text-xs text-muted-foreground"
                                    : "block w-full rounded-lg border border-border bg-background px-2 py-2 text-left text-xs text-foreground hover:border-sky-500"
                                }
                              >
                                <div>{item.name}</div>
                                {(item.maturity || item.formalUse) && (
                                  <div className="mt-0.5 flex flex-wrap gap-1 text-[10px] text-muted-foreground">
                                    {item.maturity ? (
                                      <span className="rounded border border-border px-1">{item.maturity}</span>
                                    ) : null}
                                    {item.formalUse ? (
                                      <span className="rounded border border-border px-1">{item.formalUse}</span>
                                    ) : null}
                                  </div>
                                )}
                                <div className="mt-0.5 text-[11px] text-muted-foreground">
                                  {item.priceCopy || item.description}
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                }
                return null;
              })}
            </div>
          </div>
        ))}
        {loading && <div className="text-xs text-muted-foreground">智生思考中…</div>}
      </div>
      <form
        className="flex gap-2 border-t border-border p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            mode === "explore"
              ? "探索假设 / 文献式问题…"
              : mode === "catalog"
                ? "问目录或点选中间栏…"
                : "描述编排课题、修订计划…"
          }
          className="h-10 flex-1 rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-sky-500 dark:bg-card"
        />
        <button type="submit" className="h-10 rounded-lg bg-sky-600 px-3 text-sm font-medium text-white hover:bg-sky-500">
          发送
        </button>
      </form>
    </section>
  );
}
