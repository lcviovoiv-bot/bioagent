"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

type SharedMessage = { id: string; role: string; content: string; createdAt: string };
type SharedReplay = { title: string; includeFiles: boolean; messages: SharedMessage[] };

export default function SharedConversationPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token ?? "";
  const [state, setState] = useState<{ status: "loading" | "ready" | "error"; replay?: SharedReplay; error?: string }>({ status: "loading" });

  useEffect(() => {
    if (!token) return;
    let alive = true;
    fetch("/api/share/" + encodeURIComponent(token), { cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json()) as SharedReplay & { error?: string };
        if (!res.ok) throw new Error(body.error || "share_not_found");
        if (alive) setState({ status: "ready", replay: body });
      })
      .catch((error: unknown) => {
        if (alive) setState({ status: "error", error: error instanceof Error ? error.message : "share_not_found" });
      });
    return () => {
      alive = false;
    };
  }, [token]);

  return (
    <main className="mx-auto min-h-dvh w-full max-w-3xl px-6 py-10">
      {state.status === "loading" ? <p className="text-sm text-muted-foreground">正在加载分享会话…</p> : null}
      {state.status === "error" ? (
        <div className="rounded-lg border p-6">
          <h1 className="text-lg font-semibold">分享链接不可用</h1>
          <p className="mt-2 text-sm text-muted-foreground">该链接已被撤销或不存在。</p>
        </div>
      ) : null}
      {state.status === "ready" && state.replay ? (
        <>
          <header className="mb-8 border-b pb-4">
            <p className="text-xs uppercase tracking-widest text-muted-foreground">BioAgent shared session</p>
            <h1 className="mt-1 text-2xl font-semibold">{state.replay.title}</h1>
          </header>
          <div className="space-y-5">
            {state.replay.messages.map((message) => (
              <article key={message.id} className={message.role === "user" ? "rounded-lg bg-muted/50 p-4" : "p-4"}>
                <div className="mb-1 text-xs uppercase tracking-wider text-muted-foreground">{message.role}</div>
                <div className="prose prose-sm max-w-none break-words">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
                </div>
              </article>
            ))}
          </div>
        </>
      ) : null}
    </main>
  );
}
