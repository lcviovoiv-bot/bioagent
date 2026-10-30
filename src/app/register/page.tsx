"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandLogo } from "@/components/brand/brand-mark";
import { saveSession } from "@/lib/client-auth";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import { SettingsButton } from "@/components/settings/settings-sheet";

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
    <div className="relative min-h-screen">
      <div className="absolute top-4 right-6 z-10">
        <SettingsButton className="text-sm" />
      </div>
      <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
        <Link href="/" aria-label={`${PRODUCT_NAME_ZH} ${PRODUCT_NAME_EN}`} className="mb-6 inline-flex self-start">
          <BrandLogo size={36} />
        </Link>
        <h1 className="text-2xl font-semibold">注册智生云算</h1>
        <form onSubmit={onSubmit} className="mt-6 space-y-3">
          <input
            placeholder="手机号"
            className="w-full rounded-lg border border-input bg-background px-3 py-2 dark:bg-card"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            autoComplete="tel"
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
          <input
            placeholder="密码"
            type="password"
            className="w-full rounded-lg border border-input bg-background px-3 py-2 dark:bg-card"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
          />
          <input
            placeholder="昵称"
            className="w-full rounded-lg border border-input bg-background px-3 py-2 dark:bg-card"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
          />
          <input
            placeholder="单位"
            className="w-full rounded-lg border border-input bg-background px-3 py-2 dark:bg-card"
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
          />
          {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <p className="text-xs leading-5 text-muted-foreground">
            注册即表示你已阅读并同意
            <Link href="/terms" className="mx-1 text-sky-700 underline-offset-4 hover:underline dark:text-sky-300">
              服务条款
            </Link>
            和
            <Link href="/privacy" className="mx-1 text-sky-700 underline-offset-4 hover:underline dark:text-sky-300">
              隐私政策
            </Link>
            。
          </p>
          <button className="w-full rounded-lg bg-sky-600 py-2 text-white hover:bg-sky-500">创建账号</button>
        </form>
        <Link href="/login" className="mt-4 text-sm text-sky-700 dark:text-sky-400">
          已有账号
        </Link>
      </div>
    </div>
  );
}
