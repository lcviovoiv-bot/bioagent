"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { saveSession } from "@/lib/client-auth";
import { T, useI18n } from "@/lib/i18n";

const FIELD =
  "w-full rounded-md border border-[#d8d7ce] bg-white px-3.5 py-3 text-sm text-[#25251f] outline-none transition-colors placeholder:text-[#9a998f] focus-visible:ring-2 focus-visible:ring-[#b7a900]";

export default function PasswordLoginPage() {
  const router = useRouter();
  const { tx } = useI18n();
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting.current || busy) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "password", phone: phone.replace(/\s+/g, ""), password }),
      });
      let data: { error?: string; user?: { id: string }; token?: string } = {};
      try { data = await res.json(); } catch { data = {}; }
      if (!res.ok) {
        setError(data.error || `登录失败（HTTP ${res.status}）`);
        return;
      }
      if (!data.user?.id || !data.token) {
        setError("登录响应异常，请重试");
        return;
      }
      saveSession(data.user.id, data.token);
      router.replace("/workbench");
    } catch {
      setError("网络异常，登录失败");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <AuthShell>
      <section className="w-full rounded-2xl border border-[#e2e0d7] bg-[#fffefa] px-7 py-8 shadow-[0_18px_60px_rgba(72,66,42,0.08)] sm:px-9 sm:py-10" style={{ colorScheme: "light" }}>
        <h1 className="text-center text-xl font-semibold tracking-tight text-[#23231d]"><T>{"账号密码登录"}</T></h1>
        <p className="mt-1.5 text-center text-sm text-[#7c7a70]"><T>{"使用注册手机号和密码继续"}</T></p>
        <form onSubmit={onSubmit} className="mt-7 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="password-phone" className="text-sm font-medium text-[#3b3a32]"><T>{"手机号"}</T></label>
            <input
              id="password-phone"
              aria-label={tx("手机号")}
              inputMode="tel"
              autoComplete="username"
              placeholder={tx("您的手机号")}
              className={FIELD}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="password-value" className="text-sm font-medium text-[#3b3a32]"><T>{"密码"}</T></label>
            <input
              id="password-value"
              aria-label={tx("密码")}
              type="password"
              autoComplete="current-password"
              placeholder={tx("您的密码")}
              className={FIELD}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          {error ? <p role="alert" aria-live="polite" className="text-sm text-rose-600"><T>{error}</T></p> : null}
          <button
            type="submit"
            disabled={busy}
            className="pressable w-full rounded-md bg-[#c7b400] px-4 py-3 text-sm font-semibold text-[#1f1f18] transition-colors hover:bg-[#b6a400] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? <T>{"正在登录…"}</T> : <T>{"登录"}</T>}
          </button>
        </form>
        <div className="mt-5 flex items-center justify-between text-sm">
          <Link href="/login" className="text-[#8f8100] hover:underline"><T>{"使用手机号验证码登录"}</T></Link>
          <Link href="/forgot-password" className="text-[#77766d] hover:underline"><T>{"忘记密码？"}</T></Link>
        </div>
      </section>
    </AuthShell>
  );
}
