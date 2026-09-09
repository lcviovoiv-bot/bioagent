"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { setOpsSession } from "@/lib/ops-session";
import type { PublicAdmin } from "@/lib/ops-permissions";

export default function OpsLoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!username.trim()) {
      setErr("请填写用户名");
      return;
    }
    if (!password) {
      setErr("请填写密码");
      return;
    }
    setBusy(true);
    try {
      const r = await fetch("/api/ops/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const d = (await r.json()) as {
        error?: string;
        token?: string;
        adminId?: string;
        admin?: PublicAdmin;
      };
      if (!r.ok || !d.token || !d.adminId || !d.admin) {
        throw new Error(d.error || "登录失败");
      }
      setOpsSession(d.adminId, d.token, {
        id: d.admin.id,
        username: d.admin.username,
        role: d.admin.role,
        permissions: d.admin.permissions,
        active: d.admin.active,
      });
      router.replace("/ops");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "登录失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#f7f7f7] px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <p className="text-[28px] font-bold tracking-[-0.03em] text-[#1c1c1e]">科析履约</p>
          <p className="mt-1.5 text-[14px] text-neutral-500">管理员登录</p>
        </div>

        <form
          onSubmit={onSubmit}
          className="space-y-4 overflow-hidden rounded-[12px] border border-black/[0.06] bg-white p-5 shadow-sm"
        >
          <label className="block space-y-1.5">
            <span className="text-[13px] text-neutral-500">用户名</span>
            <input
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin"
              className="h-10 w-full rounded-[8px] border border-black/[0.08] bg-[#fafafa] px-3 text-[15px] outline-none focus:border-black/20 focus:bg-white"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-[13px] text-neutral-500">密码</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="请输入密码"
              className="h-10 w-full rounded-[8px] border border-black/[0.08] bg-[#fafafa] px-3 text-[15px] outline-none focus:border-black/20 focus:bg-white"
            />
          </label>

          {err ? <p className="text-center text-[13px] text-[#ff3b30]">{err}</p> : null}

          <button
            type="submit"
            disabled={busy}
            className="pressable h-10 w-full rounded-[8px] bg-neutral-900 text-[15px] font-medium text-white disabled:opacity-60"
          >
            {busy ? "登录中…" : "登录"}
          </button>
        </form>

        <p className="mt-4 text-center text-[12px] text-neutral-400">
          演示超管：admin / admin123 ·{" "}
          <Link href="/me" className="text-[#007aff]">
            返回我的
          </Link>
        </p>
      </div>
    </div>
  );
}
