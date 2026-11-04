"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, LoaderCircle, LockKeyhole, ShieldCheck, UserRound } from "lucide-react";
import { BrandMark } from "@/components/brand/brand-mark";
import { PRODUCT_NAME_ZH, TAGLINE_ZH } from "@/lib/brand";

/**
 * 唯一的管理后台登录入口。
 *
 * 之前 /ops 有一张登录卡、/admin 每个模块内又有一张（AdminLogin），两处都在
 * 校验 `role === "super"` 但提示与行为不同。现在由服务端布局统一判定：没有
 * 有效超级管理员会话就渲染这一屏，登录成功后 `router.refresh()` 直接进入原
 * 来要访问的页面。
 */
export function AdminLogin({ forbidden = false }: { forbidden?: boolean }) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/ops/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const body = (await response.json().catch(() => ({}))) as { role?: string; error?: string };
      if (!response.ok) {
        setError(
          body.error === "username_required"
            ? "请输入管理员用户名。"
            : body.error === "unauthenticated" || body.error === "管理员账号或密码错误"
              ? "管理员账号或密码错误。"
              : "登录未完成，请稍后重试。",
        );
        return;
      }
      if (body.role !== "super") {
        // 非超级管理员的会话对后台没有意义，立刻撤销，避免半登录状态。
        await fetch("/api/ops/logout", { method: "POST" }).catch(() => undefined);
        setError("此账户没有平台超级管理员权限，请换用有权限的账户。");
        return;
      }
      setPassword("");
      router.refresh();
    } catch {
      setError("暂时无法连接后台服务，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh w-full flex-col bg-background lg:flex-row">
      <aside className="relative hidden flex-1 flex-col justify-between overflow-hidden border-r border-border bg-sidebar p-12 lg:flex">
        <div className="flex items-center gap-3">
          <BrandMark size={34} />
          <div>
            <p className="text-sm font-semibold">{PRODUCT_NAME_ZH}</p>
            <p className="text-[11px] text-muted-foreground">{TAGLINE_ZH}</p>
          </div>
        </div>
        <div className="max-w-md">
          <p className="text-[10px] font-medium uppercase tracking-[0.2em] text-muted-foreground">
            Operations Console
          </p>
          <h1 className="mt-4 text-3xl font-semibold leading-tight tracking-tight">
            一个后台，
            <br />
            管完客户、任务与收入。
          </h1>
          <p className="mt-4 text-sm leading-7 text-muted-foreground">
            客户档案、任务队列、用户对话、开票与积分流水、变更审批，都收在同一个
            导航里。不再需要在两套后台之间来回切换。
          </p>
        </div>
        <ul className="space-y-2 text-xs text-muted-foreground">
          {[
            "客户、订单与积分流水在同一条链路上核对",
            "任务、会话与反馈按客户串起来查看",
            "开票、审批与配置变更都留审计记录",
          ].map((line) => (
            <li key={line} className="flex items-center gap-2">
              <ShieldCheck size={13} className="text-primary" />
              {line}
            </li>
          ))}
        </ul>
      </aside>

      <main className="flex flex-1 items-center justify-center px-5 py-12">
        <div className="w-full max-w-[380px]">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <BrandMark size={30} />
            <div>
              <p className="text-sm font-semibold">{PRODUCT_NAME_ZH}</p>
              <p className="text-[11px] text-muted-foreground">管理后台</p>
            </div>
          </div>
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-primary">
            <LockKeyhole size={18} />
          </span>
          <h2 className="mt-4 text-xl font-semibold tracking-tight">
            {forbidden ? "需要平台超级管理员权限" : "登录管理后台"}
          </h2>
          <p className="mt-2 text-xs leading-6 text-muted-foreground">
            {forbidden
              ? "当前会话没有平台超级管理员权限，请使用有权限的账户重新登录。"
              : "后台数据仅向平台超级管理员开放；组织管理员与普通用户请从工作台进入。"}
          </p>

          <form onSubmit={submit} className="mt-7 space-y-4">
            <label className="block">
              <span className="text-xs font-medium text-muted-foreground">管理员用户名</span>
              <span className="mt-1.5 flex h-10 items-center gap-2 rounded-lg border border-input bg-background px-3 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/30">
                <UserRound size={14} className="shrink-0 text-muted-foreground" />
                <input
                  required
                  autoFocus
                  autoComplete="username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder="用户名"
                  className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
              </span>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-muted-foreground">密码</span>
              <span className="mt-1.5 flex h-10 items-center gap-2 rounded-lg border border-input bg-background px-3 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/30">
                <LockKeyhole size={14} className="shrink-0 text-muted-foreground" />
                <input
                  required
                  type={reveal ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="••••••••"
                  className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
                <button
                  type="button"
                  aria-label={reveal ? "隐藏密码" : "显示密码"}
                  onClick={() => setReveal((value) => !value)}
                  className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                >
                  {reveal ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </span>
            </label>

            {error ? (
              <p role="alert" className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs leading-5 text-destructive">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={busy}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-primary text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              {busy ? <LoaderCircle size={15} className="animate-spin" /> : null}
              {busy ? "正在登录…" : "登录"}
            </button>
          </form>

          <p className="mt-6 text-center text-[11px] leading-5 text-muted-foreground">
            普通用户请前往{" "}
            <Link href="/login" className="text-foreground underline underline-offset-2">
              用户登录
            </Link>
            ，或返回{" "}
            <Link href="/" className="text-foreground underline underline-offset-2">
              网站首页
            </Link>
            。
          </p>
        </div>
      </main>
    </div>
  );
}
