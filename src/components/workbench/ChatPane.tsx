"use client";

import { useState } from "react";
import { authHeaders } from "@/lib/client-auth";

type Card = {
  kind: string;
  plan?: { id: string; name: string; estimateCredits: string; steps: string[] };
  headline?: string;
  readyFor?: string[];
  items?: {
    name: string;
    detectedKind?: string;
    summary?: string;
    issues?: { level: string; message: string }[];
  }[];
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
            <p className="mt-2">上传 counts / metadata，告诉我要做 Bulk RNA-Seq 或画火山图。计划需你确认后才会预冻结积分。</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {["帮我做 bulk RNA-seq 差异分析", "画一张火山图", "检查上传的数据", "查看积分余额"].map((q) => (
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
              {m.cards?.map((c, i) =>
                c.kind === "plan" && c.plan ? (
                  <button
                    key={i}
                    type="button"
                    className="mt-2 block w-full rounded-lg border border-sky-700/50 bg-slate-950 px-2 py-2 text-left text-xs text-sky-200"
                    onClick={() => onPlan(c.plan!.id)}
                  >
                    计划 {c.plan.name} · 预估 {c.plan.estimateCredits} 积分
                  </button>
                ) : c.kind === "data_qa" ? (
                  <div key={i} className="mt-2 rounded-lg border border-amber-800/60 bg-slate-950 px-2 py-2 text-xs text-amber-100/90">
                    <div className="font-medium text-amber-200">{c.headline || "数据体检"}</div>
                    {c.readyFor?.length ? (
                      <div className="mt-1 text-[11px] text-emerald-300">可继续：{c.readyFor.join("、")}</div>
                    ) : null}
                    <ul className="mt-1 space-y-1 text-[11px] text-slate-400">
                      {(c.items || []).map((it) => (
                        <li key={it.name}>
                          <span className="text-slate-200">
                            {it.name} · {it.detectedKind}
                          </span>
                          <div>{it.summary}</div>
                          {(it.issues || [])
                            .filter((issue) => issue.level !== "info")
                            .slice(0, 4)
                            .map((issue) => (
                              <div
                                key={issue.message}
                                className={issue.level === "error" ? "text-rose-300" : "text-amber-200/80"}
                              >
                                [{issue.level}] {issue.message}
                              </div>
                            ))}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null,
              )}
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
