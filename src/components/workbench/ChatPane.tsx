"use client";

import { useState } from "react";
import { authHeaders } from "@/lib/client-auth";

type Card = {
  kind: string;
  plan?: { id: string; name: string; estimateCredits: string; steps: string[] };
  text?: string;
  docs?: { id: string; title: string; snippet: string }[];
  items?: { id: string; name: string; comingSoon?: boolean }[];
};

type Msg = { id: string; role: "user" | "assistant"; content: string; cards?: Card[] };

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
    <section className="flex min-h-0 flex-col border-r border-slate-800 bg-slate-950">
      <div className="border-b border-slate-800 px-3 py-2 text-xs uppercase tracking-wider text-slate-500">智生对话</div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {messages.length === 0 && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-sm leading-relaxed text-slate-300">
            <p className="font-medium text-slate-100">你好，我是智生。</p>
            <p className="mt-2">上传 counts / metadata，告诉我要做 Bulk RNA-Seq 或画火山图。计划需你确认后才会预冻结积分。任务失败可让我根据日志修订。</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {["帮我做 bulk RNA-seq 差异分析", "画一张火山图", "查看积分余额", "根据日志修订计划"].map((q) => (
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
              {m.cards?.map((c, i) => {
                if (c.kind === "plan" && c.plan) {
                  return (
                    <button
                      key={i}
                      type="button"
                      className="mt-2 block w-full rounded-lg border border-sky-700/50 bg-slate-950 px-2 py-2 text-left text-xs text-sky-200"
                      onClick={() => onPlan(c.plan!.id)}
                    >
                      计划 {c.plan.name} · 预估 {c.plan.estimateCredits} 积分
                    </button>
                  );
                }
                if (c.kind === "notice" && c.text) {
                  return (
                    <p key={i} className="mt-2 rounded-lg border border-amber-800/60 bg-amber-950/40 px-2 py-1.5 text-xs text-amber-200">
                      {c.text}
                    </p>
                  );
                }
                if (c.kind === "citations" && c.docs?.length) {
                  return (
                    <div key={i} className="mt-2 flex flex-wrap gap-1">
                      {c.docs.map((d) => (
                        <span key={d.id} className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-400" title={d.snippet}>
                          依据 · {d.title}
                        </span>
                      ))}
                    </div>
                  );
                }
                return null;
              })}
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
