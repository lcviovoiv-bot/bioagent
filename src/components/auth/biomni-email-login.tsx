"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { saveSession } from "@/lib/client-auth";
import { AuthShell } from "@/components/auth/auth-shell";
import { T, useI18n } from "@/lib/i18n";

const FIELD =
  "h-11 w-full rounded-md border border-[#d8d7ce] bg-white px-3.5 text-sm text-[#25251f] outline-none transition-colors placeholder:text-[#9a998f] focus-visible:ring-2 focus-visible:ring-[#b7a900]";

export function BiomniEmailLogin() {
  const router = useRouter();
  const { tx } = useI18n();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<"email" | "password">("email");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("google_error");
    if (code === "not_configured") setError("Google 登录尚未配置，请使用邮箱和密码登录");
    else if (code) setError("Google 登录失败，请重试或使用邮箱登录");
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    if (step === "email") {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        setError("请输入有效邮箱地址");
        return;
      }
      setStep("password");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "password", email: email.trim().toLowerCase(), password }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; user?: { id: string }; token?: string };
      if (!response.ok) {
        setError(data.error || "邮箱或密码错误");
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
      setBusy(false);
    }
  }

  return (
    <AuthShell>
      <section className="w-full rounded-2xl border border-[#e2e0d7] bg-[#fffefa] px-9 py-9 shadow-[0_18px_60px_rgba(72,66,42,0.08)]" style={{ colorScheme: "light" }}>
        <form onSubmit={submit} className="space-y-5">
          <div className="space-y-1.5">
            <label htmlFor="login-email" className="text-[13px] font-medium text-[#3b3a32]"><T>{"邮箱"}</T></label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              placeholder={tx("您的邮箱地址")}
              className={FIELD}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              readOnly={step === "password"}
            />
          </div>

          {step === "password" ? (
            <div className="space-y-1.5">
              <label htmlFor="login-password" className="text-[13px] font-medium text-[#3b3a32]"><T>{"密码"}</T></label>
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                placeholder={tx("您的密码")}
                className={FIELD}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoFocus
              />
            </div>
          ) : null}

          {error ? <p role="alert" className="text-sm text-rose-600"><T>{error}</T></p> : null}

          <button type="submit" disabled={busy} className="h-11 w-full rounded-md bg-[#c7b400] text-sm font-semibold text-[#1f1f18] transition-colors hover:bg-[#b6a400] disabled:opacity-60">
            {step === "email" ? <T>{"使用电子邮件继续"}</T> : busy ? <T>{"正在登录…"}</T> : <T>{"登录"}</T>}
          </button>
        </form>

        <div className="my-5 flex items-center gap-3 text-xs text-[#9b998d]">
          <span className="h-px flex-1 bg-[#e7e5dc]" /><T>{"或"}</T><span className="h-px flex-1 bg-[#e7e5dc]" />
        </div>

        <a
          href="/api/auth/google/start"
          className="flex h-11 w-full items-center justify-center gap-2 rounded-md border border-[#dedcd2] bg-white text-sm font-medium text-[#3b3a32] hover:bg-[#f7f5ed]"
        >
          <span className="text-[17px] font-semibold text-[#4285F4]">G</span>
          <T>{"使用 Google 继续"}</T></a>

        <p className="mt-6 text-center text-sm text-[#77766d]">
          <T>{"还没有账户？"}</T><Link href="/register" className="font-medium text-[#8f8100] hover:underline"><T>{"注册"}</T></Link>
        </p>
        <p className="mt-3 text-center text-xs">
          <Link href="/login/phone" className="text-[#8f8100] hover:underline"><T>{"使用手机号登录"}</T></Link>
        </p>
      </section>
    </AuthShell>
  );
}
