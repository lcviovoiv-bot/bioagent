"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { saveSession } from "@/lib/client-auth";
import { SettingsButton } from "@/components/settings/settings-sheet";

export default function LoginPage() {
  const router = useRouter();
  const [phone, setPhone] = useState("13800138000");
  const [password, setPassword] = useState("demo1234");
  const [smsCode, setSmsCode] = useState("");
  const [smsHint, setSmsHint] = useState("");
  const [error, setError] = useState("");

  async function sendSms() {
    setError("");
    const res = await fetch("/api/auth/sms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, purpose: "login" }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "验证码发送失败");
      return;
    }
    setSmsHint(data.sandbox ? "沙箱已发码（演示号可免验证码）" : "验证码已发送");
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, password, smsCode }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "登录失败");
      return;
    }
    saveSession(data.user.id, data.token);
    router.replace("/");
  }

  return (
    <div className="relative min-h-screen">
      <div className="absolute top-4 right-6 z-10">
        <SettingsButton className="text-sm" />
      </div>
      <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
        <h1 className="text-2xl font-semibold text-sky-700 dark:text-sky-300">智生云算</h1>
        <p className="mt-1 text-sm text-muted-foreground">登录后与智生制定分析计划</p>
        <form onSubmit={onSubmit} className="mt-6 space-y-3">
          <input
            className="w-full rounded-lg border border-input bg-background px-3 py-2 dark:bg-card"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            autoComplete="tel"
          />
          <input
            type="password"
            className="w-full rounded-lg border border-input bg-background px-3 py-2 dark:bg-card"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
          <div className="flex gap-2">
            <input
              inputMode="numeric"
              placeholder="短信验证码"
              className="w-full rounded-lg border border-input bg-background px-3 py-2 dark:bg-card"
              value={smsCode}
              onChange={(e) => setSmsCode(e.target.value)}
            />
            <button
              type="button"
              onClick={sendSms}
              className="shrink-0 rounded-lg border border-sky-600 px-3 text-sm text-sky-700 hover:bg-sky-50 dark:text-sky-300"
            >
              获取验证码
            </button>
          </div>
          {smsHint && <p className="text-xs text-muted-foreground">{smsHint}</p>}
          {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <button className="w-full rounded-lg bg-sky-600 py-2 font-medium text-white hover:bg-sky-500">登录</button>
        </form>
        <p className="mt-4 text-xs text-muted-foreground">
          演示账号 13800138000 / demo1234（沙箱免验证码）·{" "}
          <Link href="/register" className="text-sky-700 dark:text-sky-400">
            注册
          </Link>
        </p>
      </div>
    </div>
  );
}
