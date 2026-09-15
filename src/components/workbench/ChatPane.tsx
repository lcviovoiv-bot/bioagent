"use client";

import { useState } from "react";
import { authHeaders } from "@/lib/client-auth";

type Card = {
  kind: string;
  plan?: { id: string; name: string; estimateCredits: string; steps: string[] };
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
    <section className="flex min-h-0 flex-col border-r border-border bg-background">
      <div className="border-b border-border px-3 py-2 text-xs uppercase tracking-wider text-muted-foreground">
        智生对话
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {messages.length === 0 && (
          <div className="rounded-xl border border-border bg-card p-4 text-sm leading-relaxed text-muted-foreground">
            <p className="font-medium text-foreground">你好，我是智生。</p>
            <p className="mt-2">
              上传 counts / metadata，告诉我要做 Bulk RNA-Seq 或画火山图。计划需你确认后才会预冻结积分。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {["帮我做 bulk RNA-seq 差异分析", "画一张火山图", "查看积分余额"].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => send(q)}
                  className="rounded-full bg-sky-50 px-3 py-1 text-xs text-sky-700 hover:bg-sky-100 dark:bg-sky-500/10 dark:text-sky-300 dark:hover:bg-sky-500/20"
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
              {m.cards?.map((c, i) =>
                c.kind === "plan" && c.plan ? (
                  <button
                    key={i}
                    type="button"
                    className="mt-2 block w-full rounded-lg border border-sky-200 bg-sky-50 px-2 py-2 text-left text-xs text-sky-800 dark:border-sky-700/50 dark:bg-slate-950 dark:text-sky-200"
                    onClick={() => onPlan(c.plan!.id)}
                  >
                    计划 {c.plan.name} · 预估 {c.plan.estimateCredits} 积分
                  </button>
                ) : null,
              )}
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
          placeholder="对智生说：分析计划、画图、查积分…"
          className="h-10 flex-1 rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-sky-500 dark:bg-card"
        />
        <button type="submit" className="h-10 rounded-lg bg-sky-600 px-3 text-sm font-medium text-white hover:bg-sky-500">
          发送
        </button>
      </form>
    </section>
  );
}
