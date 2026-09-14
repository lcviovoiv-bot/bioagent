"use client";

import { useEffect, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import { creditsFromFen } from "@/lib/money";

type PlanCard = {
  id: string;
  name: string;
  estimateCredits: string;
  steps: string[];
  status?: string;
};

type Card = {
  kind: string;
  plan?: PlanCard;
  items?: {
    id?: string;
    name: string;
    description?: string;
    comingSoon?: boolean;
    detectedKind?: string;
    summary?: string;
    issues?: { level: string; message: string }[];
  }[];
  availableFen?: number;
  frozenFen?: number;
  jobId?: string;
  status?: string;
  headline?: string;
  readyFor?: string[];
};

type Msg = { id: string; role: "user" | "assistant"; content: string; cards?: Card[] };

const CONV_KEY = "zs_conversationId";

export function ChatPane({
  onPlan,
  onNeedLogin,
}: {
  onPlan: (id: string) => void;
  onNeedLogin: () => void;
}) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [cid, setCid] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem(CONV_KEY) || "" : "";
    fetch(`/api/chat${saved ? `?conversationId=${encodeURIComponent(saved)}` : ""}`, { headers: authHeaders() })
      .then((r) => {
        if (r.status === 401) {
          onNeedLogin();
          return null;
        }
        return r.json();
      })
      .then((data) => {
        if (!data) return;
        if (data.conversationId) {
          setCid(data.conversationId);
          localStorage.setItem(CONV_KEY, data.conversationId);
        }
        if (Array.isArray(data.messages) && data.messages.length) {
          setMessages(
            data.messages.map((m: Msg) => ({
              id: m.id,
              role: m.role === "user" ? "user" : "assistant",
              content: m.content,
              cards: m.cards,
            })),
          );
          const plan = [...data.messages]
            .reverse()
            .flatMap((m: Msg) => m.cards || [])
            .find((c: Card) => c.kind === "plan")?.plan;
          if (plan?.id) onPlan(plan.id);
        }
      })
      .catch(() => undefined);
  }, [onNeedLogin, onPlan]);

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
        body: JSON.stringify({ query, conversationId: cid }),
      });
      if (res.status === 401) return onNeedLogin();
      const data = await res.json();
      if (data.conversationId) {
        setCid(data.conversationId);
        localStorage.setItem(CONV_KEY, data.conversationId);
      }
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
    <section className="flex min-h-0 flex-col border-r border-slate-800 bg-slate-950">
      <div className="border-b border-slate-800 px-3 py-2 text-xs uppercase tracking-wider text-slate-500">智生对话</div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {messages.length === 0 && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-sm leading-relaxed text-slate-300">
            <p className="font-medium text-slate-100">你好，我是智生。</p>
            <p className="mt-2">
              上传数据后，可做 Bulk RNA-Seq、科研画图，或让开源 BioGenius 规划 ChIP-seq / 单细胞等流程。计划需你确认后才会预冻结积分。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {["帮我做 bulk RNA-seq 差异分析", "画一张火山图", "检查上传的数据", "用 BioGenius 规划 ChIP-seq", "查看积分余额"].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => send(q)}
                  className="rounded-full bg-sky-500/10 px-3 py-1 text-xs text-sky-300 hover:bg-sky-500/20"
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
                  : "max-w-[95%] rounded-2xl bg-slate-900 px-3 py-2 text-sm text-slate-200"
              }
            >
              {m.content}
              {m.cards?.map((c, i) => (
                <ChatCardView key={`${m.id}-${i}`} card={c} onPlan={onPlan} />
              ))}
            </div>
          </div>
        ))}
        {loading && <div className="text-xs text-slate-500">智生思考中…</div>}
      </div>
      <form
        className="flex gap-2 border-t border-slate-800 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="对智生说：分析计划、画图、查积分…"
          className="h-10 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm outline-none focus:border-sky-500"
        />
        <button type="submit" className="h-10 rounded-lg bg-sky-600 px-3 text-sm font-medium text-white hover:bg-sky-500">
          发送
        </button>
      </form>
    </section>
  );
}

function ChatCardView({ card, onPlan }: { card: Card; onPlan: (id: string) => void }) {
  if (card.kind === "plan" && card.plan) {
    return (
      <button
        type="button"
        className="mt-2 block w-full rounded-lg border border-sky-700/50 bg-slate-950 px-2 py-2 text-left text-xs text-sky-200"
        onClick={() => onPlan(card.plan!.id)}
      >
        <div>
          计划 {card.plan.name} · 预估 {card.plan.estimateCredits} 积分
        </div>
        {card.plan.steps?.length ? (
          <ol className="mt-1 list-decimal pl-4 text-[11px] text-slate-400">
            {card.plan.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        ) : null}
      </button>
    );
  }
  if (card.kind === "wallet") {
    return (
      <div className="mt-2 rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-slate-300">
        可用 {creditsFromFen(card.availableFen ?? 0)} 积分 · 冻结 {creditsFromFen(card.frozenFen ?? 0)} 积分
      </div>
    );
  }
  if (card.kind === "data_qa") {
    return (
      <div className="mt-2 rounded-lg border border-amber-800/60 bg-slate-950 px-2 py-2 text-xs text-amber-100/90">
        <div className="font-medium text-amber-200">{card.headline || "数据体检"}</div>
        {card.readyFor?.length ? (
          <div className="mt-1 text-[11px] text-emerald-300">可继续：{card.readyFor.join("、")}</div>
        ) : null}
        <ul className="mt-1 space-y-1 text-[11px] text-slate-400">
          {(card.items || []).map((it) => (
            <li key={it.name}>
              <span className="text-slate-200">
                {it.name} · {it.detectedKind}
              </span>
              <div>{it.summary}</div>
              {(it.issues || [])
                .filter((i) => i.level !== "info")
                .slice(0, 4)
                .map((i) => (
                  <div key={i.message} className={i.level === "error" ? "text-rose-300" : "text-amber-200/80"}>
                    [{i.level}] {i.message}
                  </div>
                ))}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (card.kind === "pipelines" && card.items?.length) {
    return (
      <ul className="mt-2 space-y-1">
        {card.items.map((p) => (
          <li
            key={p.id}
            className={`rounded-lg border px-2 py-1.5 text-xs ${
              p.comingSoon ? "border-slate-800 text-slate-500" : "border-slate-700 text-slate-200"
            }`}
          >
            <div className="flex justify-between gap-2">
              <span>{p.name}</span>
              {p.comingSoon ? <span>即将上线</span> : null}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">{p.description}</div>
          </li>
        ))}
      </ul>
    );
  }
  return null;
}
