"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { OpsPageHeader } from "@/components/ops/ops-shell";

type Counts = {
  customers: number;
  jobs: number;
  invoiceRequests: number;
  invoicePending: number;
  ledgers: number;
  feedback: number;
  feedbackPending: number;
  pipelines: number;
  comingSoon: number;
};

const MODULES: {
  href: string;
  label: string;
  key: keyof Counts;
  hint?: (c: Counts) => string;
}[] = [
  { href: "/ops/customers", label: "客户管理", key: "customers" },
  { href: "/ops/jobs", label: "任务", key: "jobs" },
  {
    href: "/ops/invoices",
    label: "开票申请",
    key: "invoiceRequests",
    hint: (c) => (c.invoicePending > 0 ? `待处理 ${c.invoicePending}` : "无待处理"),
  },
  { href: "/ops/ledgers", label: "钱包流水", key: "ledgers" },
  {
    href: "/ops/feedback",
    label: "问题反馈",
    key: "feedback",
    hint: (c) => (c.feedbackPending > 0 ? `待处理 ${c.feedbackPending}` : "无待处理"),
  },
];

export default function OpsPage() {
  // Deliberately empty: pre-filling the built-in `admin` account handed the
  // username to anyone who opened /ops and nudged them toward the default
  // credentials. The operator must type both fields.
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [authed, setAuthed] = useState(false);
  const [error, setError] = useState("");
  const [counts, setCounts] = useState<Counts | null>(null);
  const [admin, setAdmin] = useState("");

  async function load() {
    const r = await fetch("/api/ops");
    const json = await r.json();
    if (r.status === 401 || r.status === 403) {
      setAuthed(false);
      setCounts(null);
      setError(json.error || "需要管理员会话");
      return;
    }
    setAuthed(true);
    setError("");
    setAdmin(typeof json.admin === "string" ? json.admin : "admin");
    setCounts(json.counts || null);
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
      setError(json.error === "username_required" ? "请输入管理员用户名" : json.error || "登录失败");
      return;
    }
    await load();
    window.dispatchEvent(new Event("ops-auth-changed"));
  }

  return (
    <>
      <OpsPageHeader
        title="总览"
        description="独立管理员会话（zs_ops）。用户登录不能查看全站任务与手机号。"
      />

      {!authed ? (
        <form
          onSubmit={login}
          className="max-w-sm space-y-3 rounded-2xl border border-border bg-muted/80 p-5"
        >
          <input
            className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="管理员用户名"
            autoComplete="off"
            required
          />
          <input
            type="password"
            className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="密码"
            autoComplete="off"
            required
          />
          {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <button className="w-full rounded-lg bg-primary py-2 text-sm font-medium text-primary-foreground hover:bg-[var(--accent-hover)]">
            管理员登录
          </button>
        </form>
      ) : (
        <>
          {error ? <p className="mb-3 text-sm text-rose-600 dark:text-rose-400">{error}</p> : null}
          <p className="mb-4 text-xs text-muted-foreground">
            已登录 {admin || "admin"} · 仅显示各模块数量，详情请进入对应页面
          </p>

          <div className="grid gap-3 sm:grid-cols-2">
            {MODULES.map((m) => {
              const n = counts?.[m.key] ?? "—";
              return (
                <Link
                  key={m.href}
                  href={m.href}
                  className="rounded-2xl border border-border bg-muted/50 px-5 py-5 transition-colors hover:border-border hover:bg-accent"
                >
                  <div className="text-sm font-medium text-foreground">{m.label}</div>
                  <div className="mt-3 text-3xl font-semibold tracking-tight text-foreground">{n}</div>
                  {counts && m.hint ? (
                    <div className="mt-1.5 text-xs text-muted-foreground">{m.hint(counts)}</div>
                  ) : null}
                </Link>
              );
            })}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-border bg-muted/50 px-5 py-5">
              <div className="text-sm font-medium text-foreground">Pipeline 版本</div>
              <div className="mt-3 text-3xl font-semibold tracking-tight text-foreground">
                {counts?.pipelines ?? "—"}
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground">
                即将上线 {counts?.comingSoon ?? "—"}
              </div>
            </div>
            <div className="rounded-2xl border border-border bg-muted/50 px-5 py-5">
              <div className="text-sm font-medium text-foreground">变更审批</div>
              <Link
                href="/ops/reviews"
                className="mt-3 inline-block text-sm font-medium text-foreground underline-offset-2 hover:underline"
              >
                打开审批队列 →
              </Link>
              <div className="mt-1.5 text-xs text-muted-foreground">AI-ops 变更审阅（敏感 + 普通提案）</div>
            </div>
          </div>
        </>
      )}
    </>
  );
}
