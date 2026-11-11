"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { saveSession } from "@/lib/client-auth";
import { AuthShell } from "@/components/auth/auth-shell";
import { T, useI18n } from "@/lib/i18n";

const FIELD =
  "h-11 w-full rounded-md border border-[#e1e5ee] bg-white px-3.5 text-sm text-[#0f1115] outline-none transition-colors placeholder:text-[#81858C] focus-visible:ring-2 focus-visible:ring-[#4176E6]";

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
      router.replace("/new");
    } catch {
      setError("网络异常，登录失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell>
      <section className="w-full rounded-2xl border border-[#E1E5EE] bg-[#ffffff] px-9 py-9 shadow-[0_18px_60px_rgba(15,17,21,0.08)]" style={{ colorScheme: "light" }}>
        <form onSubmit={submit} className="space-y-5">
          <div className="space-y-1.5">
            <label htmlFor="login-email" className="text-[13px] font-medium text-[#0F1115]"><T>{"邮箱"}</T></label>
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
              <label htmlFor="login-password" className="text-[13px] font-medium text-[#0F1115]"><T>{"密码"}</T></label>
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

          <button type="submit" disabled={busy} className="h-11 w-full rounded-md bg-[#4176E6] text-sm font-semibold text-[#0F1115] transition-colors hover:bg-[#4176E6] disabled:opacity-60">
            {step === "email" ? <T>{"使用电子邮件继续"}</T> : busy ? <T>{"正在登录…"}</T> : <T>{"登录"}</T>}
          </button>
        </form>

        <div className="my-5 flex items-center gap-3 text-xs text-[#81858C]">
          <span className="h-px flex-1 bg-[#E1E5EE]" /><T>{"或"}</T><span className="h-px flex-1 bg-[#E1E5EE]" />
        </div>

        <a
          href="/api/auth/google/start"
          className="flex h-11 w-full items-center justify-center gap-2 rounded-md border border-[#E1E5EE] bg-white text-sm font-medium text-[#0F1115] hover:bg-[#F9FAFB]"
        >
          <span className="text-[17px] font-semibold text-[#4285F4]">G</span>
          <T>{"使用 Google 继续"}</T></a>

        <p className="mt-6 text-center text-sm text-[#61666b]">
          <T>{"还没有账户？"}</T><Link href="/register" className="font-medium text-[#4868B2] hover:underline"><T>{"注册"}</T></Link>
        </p>
        <p className="mt-3 text-center text-xs">
          <Link href="/login/phone" className="text-[#4868B2] hover:underline"><T>{"使用手机号登录"}</T></Link>
        </p>
      </section>
    </AuthShell>
  );
}
