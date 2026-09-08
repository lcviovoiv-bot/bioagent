"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PhoneShell } from "@/components/mini/PhoneShell";
import { setSession } from "@/lib/session";

export default function LoginPage() {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!phone.trim()) {
      setErr("请填写手机号");
      return;
    }
    if (!password) {
      setErr("请填写密码");
      return;
    }
    setBusy(true);
    try {
      const r = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, password }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "登录失败");
      setSession(d.userId, d.token);
      router.replace("/me");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "登录失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <PhoneShell title="登录">
      <form onSubmit={onSubmit} className="space-y-5 px-4 pb-10 pt-4">
        <div>
          <p className="text-[28px] font-bold tracking-[-0.02em] text-[#1c1c1e]">欢迎回来</p>
          <p className="mt-1 text-[15px] text-[#8e8e93]">使用手机号登录科析账户</p>
        </div>

        <div className="overflow-hidden rounded-[14px] bg-white">
          <label className="flex items-center gap-3 border-b border-black/5 px-4 py-3">
            <span className="w-14 shrink-0 text-[15px] text-[#8e8e93]">手机</span>
            <input
              type="tel"
              inputMode="numeric"
              autoComplete="tel"
              placeholder="11 位手机号"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-[17px] text-[#1c1c1e] outline-none placeholder:text-[#c7c7cc]"
            />
          </label>
          <label className="flex items-center gap-3 px-4 py-3">
            <span className="w-14 shrink-0 text-[15px] text-[#8e8e93]">密码</span>
            <input
              type="password"
              autoComplete="current-password"
              placeholder="请输入密码"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-[17px] text-[#1c1c1e] outline-none placeholder:text-[#c7c7cc]"
            />
          </label>
        </div>

        {err ? (
          <p className="text-center text-[13px] text-[#ff3b30]">{err}</p>
        ) : (
          <p className="text-center text-[13px] text-[#8e8e93]">演示账号见 README</p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="pressable w-full rounded-[12px] bg-[#007aff] py-3.5 text-[17px] font-semibold text-white disabled:opacity-50"
        >
          {busy ? "登录中…" : "登录"}
        </button>

        <p className="text-center text-[15px] text-[#8e8e93]">
          还没有账号？{" "}
          <Link href="/register" className="text-[#007aff]">
            注册
          </Link>
        </p>
      </form>
    </PhoneShell>
  );
}
