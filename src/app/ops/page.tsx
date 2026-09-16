"use client";

import { useEffect, useState } from "react";
import { PageNav } from "@/components/page-nav";

export default function OpsPage() {
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [authed, setAuthed] = useState(false);
  const [error, setError] = useState("");
  const [data, setData] = useState<{
    pipelines?: { id: string; name: string; priceCopy?: string; requiresTianhe?: string }[];
    comingSoon?: { id: string; name: string }[];
    jobs?: { id: string; status: string; pipelineId: string; user?: { phone: string } }[];
    ledgers?: { id: string; kind: string; amountFen: number; note: string }[];
    admin?: string;
    error?: string;
  }>({});

  async function load() {
    const r = await fetch("/api/ops");
    const json = await r.json();
    if (r.status === 401 || r.status === 403) {
      setAuthed(false);
      setData({ error: json.error || "需要管理员会话" });
      return;
    }
    setAuthed(true);
    setData(json);
  }

  useEffect(() => {
    void load();
  }, []);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/ops/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || "登录失败");
      return;
    }
    await load();
  }

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <PageNav />
      <h1 className="mt-4 text-2xl font-semibold">运维台</h1>
      <p className="mt-1 text-xs text-muted-foreground">独立管理员会话（zs_ops）。用户登录不能查看全站任务与手机号。</p>
      {!authed ? (
        <form onSubmit={login} className="mt-6 max-w-sm space-y-3 rounded-xl border border-border bg-card p-4">
          <input
            className="w-full rounded-lg border border-input bg-background px-3 py-2"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="管理员用户名"
          />
          <input
            type="password"
            className="w-full rounded-lg border border-input bg-background px-3 py-2"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="密码"
          />
          {error && <p className="text-sm text-rose-600">{error}</p>}
          <button className="w-full rounded-lg bg-sky-600 py-2 text-sm font-medium text-white">管理员登录</button>
        </form>
      ) : (
        <>
          <p className="mt-2 text-xs text-muted-foreground">已登录 {data.admin || "admin"}</p>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <section className="rounded-xl border border-border bg-card p-4">
              <h2 className="text-sm text-muted-foreground">Pipeline 版本</h2>
              <ul className="mt-2 text-sm">
                {data.pipelines?.map((p) => (
                  <li key={p.id} className="flex justify-between gap-2">
                    <span>{p.name}</span>
                    <span className="text-xs text-muted-foreground">{p.priceCopy}</span>
                  </li>
                ))}
              </ul>
            </section>
            <section className="rounded-xl border border-border bg-card p-4">
              <h2 className="text-sm text-muted-foreground">最近任务</h2>
              <ul className="mt-2 space-y-1 text-xs text-foreground/80">
                {data.jobs?.map((j) => (
                  <li key={j.id}>
                    {j.pipelineId} · {j.status} · {j.user?.phone}
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <section className="mt-4 rounded-xl border border-border bg-card p-4">
            <h2 className="text-sm text-muted-foreground">钱包流水</h2>
            <ul className="mt-2 space-y-1 text-xs">
              {data.ledgers?.map((l) => (
                <li key={l.id}>
                  {l.kind} {(l.amountFen / 100).toFixed(2)} {l.note}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
