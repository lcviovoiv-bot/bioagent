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
        <div className="flex min-h-[420px] items-center justify-center">
          <form
            onSubmit={login}
            className="w-full max-w-[360px] rounded-xl border bg-card p-6 shadow-sm"
          >
            <div className="mb-5 flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground">
                运
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold leading-5">运维台登录</div>
                <div className="text-[11px] text-muted-foreground">
                  独立管理员会话 zs_ops
                </div>
              </div>
            </div>

            <div className="space-y-2.5">
              <label className="block text-xs font-medium text-muted-foreground">管理员用户名</label>
              <input
                className="w-full rounded-lg border bg-input px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus:border-ring"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="用户名"
                autoComplete="off"
                required
              />
              <label className="block pt-1 text-xs font-medium text-muted-foreground">密码</label>
              <input
                type="password"
                className="w-full rounded-lg border bg-input px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus:border-ring"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete="off"
                required
              />
            </div>

            {error && <p className="mt-3 text-xs text-rose-600 dark:text-rose-400">{error}</p>}

            <button className="mt-4 flex h-9 w-full items-center justify-center rounded-lg bg-foreground text-sm font-medium text-background transition-opacity hover:opacity-90">
              登录
            </button>
            <p className="mt-3 text-center text-[11px] leading-4 text-muted-foreground">
              用户账号无法进入此后台，需使用运维管理员凭据。
            </p>
          </form>
        </div>
      ) : (
        <>
          {error ? <p className="mb-3 text-sm text-rose-600 dark:text-rose-400">{error}</p> : null}
          <p className="mb-4 text-xs text-muted-foreground">
            已登录 {admin || "admin"} · 仅显示各模块数量，详情请进入对应页面
          </p>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {MODULES.map((m) => {
              const n = counts?.[m.key] ?? "—";
              return (
                <Link
                  key={m.href}
                  href={m.href}
                  className="group rounded-lg border bg-card px-5 py-4 shadow-sm transition-colors hover:border-ring/40 hover:bg-accent/30"
                >
                  <div className="text-xs text-muted-foreground">{m.label}</div>
                  <div className="mt-2 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                    {n}
                  </div>
                  {counts && m.hint ? (
                    <div className="mt-1 text-[11px] text-muted-foreground">{m.hint(counts)}</div>
                  ) : (
                    <div className="mt-1 text-[11px] text-transparent group-hover:text-muted-foreground/70">
                      查看 →
                    </div>
                  )}
                </Link>
              );
            })}
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border bg-card px-5 py-4 shadow-sm">
              <div className="text-xs text-muted-foreground">Pipeline 版本</div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
                {counts?.pipelines ?? "—"}
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground">
                即将上线 {counts?.comingSoon ?? "—"}
              </div>
            </div>
            <Link
              href="/ops/reviews"
              className="rounded-lg border bg-card px-5 py-4 shadow-sm transition-colors hover:border-ring/40 hover:bg-accent/30"
            >
              <div className="text-xs text-muted-foreground">变更审批</div>
              <div className="mt-2 text-2xl font-semibold tracking-tight">→</div>
              <div className="mt-1 text-[11px] text-muted-foreground">
                AI-ops 变更审阅（敏感 + 普通提案）
              </div>
            </Link>
          </div>
        </>
      )}
    </>
  );
}
