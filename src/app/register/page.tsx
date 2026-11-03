"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandLogo } from "@/components/brand/brand-mark";
import { saveSession } from "@/lib/client-auth";
import { AuthShell } from "@/components/auth/auth-shell";

export default function RegisterPage() {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [nickname, setNickname] = useState("");
  const [orgName, setOrgName] = useState("");
  const [smsHint, setSmsHint] = useState("");
  const [error, setError] = useState("");

  /** Never crash the page on an empty/HTML/invalid response body (e.g. a 500). */
  async function readJson(res: Response) {
    try {
      return (await res.json()) as { error?: string; code?: string; sandbox?: boolean; user?: { id: string }; token?: string };
    } catch {
      return {};
    }
  }

  async function sendSms() {
    setError("");
    try {
      const res = await fetch("/api/auth/sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, purpose: "register" }),
      });
      const data = await readJson(res);
      if (!res.ok) {
        setError(data.error || `验证码发送失败（HTTP ${res.status}）`);
        return;
      }
      // A sandbox deployment delivers nothing to the phone, so the server hands
      // the code back and it is filled in here. Without this the form would
      // demand a code the user has no way to obtain.
      if (data.code) {
        setSmsCode(data.code);
        setSmsHint(`当前未接通运营商短信，验证码为 ${data.code}，可直接提交`);
        return;
      }
      setSmsHint("验证码已发送，请查收短信");
    } catch {
      setError("网络异常，验证码发送失败");
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, password, nickname, orgName, smsCode }),
      });
      const data = await readJson(res);
      if (!res.ok) {
        setError(data.error || `注册失败（HTTP ${res.status}）`);
        return;
      }
      if (!data.user?.id || !data.token) {
        setError("注册响应异常，请重试");
        return;
      }
      saveSession(data.user.id, data.token);
      router.replace("/workbench");
    } catch {
      setError("网络异常，注册失败");
    }
  }

  return (
    <AuthShell>
      <section className="rounded-2xl border border-[#deddd5] bg-[#fffefa] px-6 py-7 shadow-[0_10px_40px_rgba(60,55,35,0.04)] sm:px-10 sm:py-9">
        <h1 className="text-xl font-semibold text-[#282820]">创建 BioAgent 账号</h1>
        <p className="mt-1 text-sm text-[#77766d]">注册后开始你的生信分析</p>
        <form onSubmit={onSubmit} className="mt-6 space-y-3">
          <input
            aria-label="手机号"
            placeholder="手机号"
            className="w-full rounded-md border border-[#d8d7ce] bg-white px-3 py-3 text-sm text-[#25251f] outline-none focus-visible:ring-2 focus-visible:ring-primary"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            autoComplete="tel"
          />
          <div className="flex gap-2">
            <input
              inputMode="numeric"
              aria-label="短信验证码"
            placeholder="短信验证码"
              className="w-full rounded-md border border-[#d8d7ce] bg-white px-3 py-3 text-sm text-[#25251f] outline-none focus-visible:ring-2 focus-visible:ring-primary"
              value={smsCode}
              onChange={(e) => setSmsCode(e.target.value)}
            />
            <button
              type="button"
              onClick={sendSms}
              className="shrink-0 rounded-md border border-primary px-3 text-sm font-medium text-[var(--link)] hover:bg-[var(--accent-hover)]"
            >
              获取验证码
            </button>
          </div>
          {smsHint && <p className="text-xs text-[#77766d]">{smsHint}</p>}
          <input
            aria-label="密码"
            placeholder="密码"
            type="password"
            className="w-full rounded-md border border-[#d8d7ce] bg-white px-3 py-3 text-sm text-[#25251f] outline-none focus-visible:ring-2 focus-visible:ring-primary"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
          />
          <input
            aria-label="昵称"
            placeholder="昵称"
            className="w-full rounded-md border border-[#d8d7ce] bg-white px-3 py-3 text-sm text-[#25251f] outline-none focus-visible:ring-2 focus-visible:ring-primary"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
          />
          <input
            aria-label="单位"
            placeholder="单位"
            className="w-full rounded-md border border-[#d8d7ce] bg-white px-3 py-3 text-sm text-[#25251f] outline-none focus-visible:ring-2 focus-visible:ring-primary"
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
          />
          {error && <p className="text-sm text-rose-600">{error}</p>}
          <p className="text-xs leading-5 text-[#77766d]">
            注册即表示你已阅读并同意
            <Link href="/terms" className="mx-1 text-[var(--link)] underline-offset-4 hover:underline">
              服务条款
            </Link>
            和
            <Link href="/privacy" className="mx-1 text-[var(--link)] underline-offset-4 hover:underline">
              隐私政策
            </Link>
            。
          </p>
          <button className="w-full rounded-md bg-[var(--link)] py-3 text-sm font-semibold text-primary-foreground hover:bg-[var(--link-hover)]">创建账号</button>
        </form>
        <p className="mt-5 text-center text-sm text-[#77766d]">已有账号？ <Link href="/login" className="font-medium text-[var(--link)] hover:underline">登录</Link></p>
      </section>
    </AuthShell>
  );
}
