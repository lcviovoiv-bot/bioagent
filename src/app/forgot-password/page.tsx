"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { BrandLogo } from "@/components/brand/brand-mark";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import { SettingsButton } from "@/components/settings/settings-sheet";

/**
 * Native password-recovery page (WB2A): plain HTML + workbench token classes,
 * no HeroUI imports — same API sequence and payloads as the previous HeroUI
 * version (SMS purpose=reset-password with a 60s cooldown and sandbox code
 * passthrough, then /api/auth/password-reset), with explicit label/error
 * wiring for keyboard and screen reader use.
 */
type ApiResponse = { error?: string; code?: string; sandbox?: boolean };

const INPUT_CLASS =
  "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-sky-500 dark:bg-card";

export default function ForgotPasswordPage() {
  const [phone, setPhone] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const submitting = useRef(false);
  const sendingSms = useRef(false);
  const [smsBusy, setSmsBusy] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  async function readJson(res: Response): Promise<ApiResponse> {
    try {
      return (await res.json()) as ApiResponse;
    } catch {
      return {};
    }
  }

  async function sendSms() {
    setError("");
    setHint("");
    if (cooldown > 0 || busy) return;
    if (sendingSms.current || submitting.current) return;
    sendingSms.current = true;
    setSmsBusy(true);
    try {
      const res = await fetch("/api/auth/sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, purpose: "reset-password" }),
      });
      const data = await readJson(res);
      if (!res.ok) {
        setError(data.error || `验证码发送失败（HTTP ${res.status}）`);
        return;
      }
      setCooldown(60);
      // Sandbox deployments deliver nothing to the phone, so the server returns
      // the code and it is filled in here instead of pointing at server logs the
      // user cannot read.
      if (data.code) {
        setSmsCode(data.code);
        setHint(`当前未接通运营商短信，验证码为 ${data.code}，可直接提交`);
        return;
      }
      setHint("验证码已发送到手机");
    } catch {
      setError("网络异常，验证码发送失败");
    } finally {
      sendingSms.current = false;
      setSmsBusy(false);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return; // double submit must not double-reset
    setError("");
    setHint("");
    if (password !== confirmPassword) {
      setError("两次输入的新密码不一致");
      return;
    }
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      const res = await fetch("/api/auth/password-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, smsCode, password }),
      });
      const data = await readJson(res);
      if (!res.ok) {
        setError(data.error || `密码重置失败（HTTP ${res.status}）`);
        return;
      }
      setHint("密码已重置，请使用新密码登录");
      setSmsCode("");
      setPassword("");
      setConfirmPassword("");
    } catch {
      setError("网络异常，密码重置失败");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const errorId = "forgot-password-error";
  const hintId = "forgot-password-hint";

  return (
    <div className="relative min-h-screen bg-background">
      <div className="absolute right-6 top-4 z-10">
        <SettingsButton className="text-sm" />
      </div>
      <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-10">
        <Link href="/" aria-label={`${PRODUCT_NAME_ZH} ${PRODUCT_NAME_EN}`} className="mb-6 inline-flex self-start">
          <BrandLogo size={36} />
        </Link>
        <section className="rounded-xl border border-border bg-card shadow-sm">
          <div className="flex flex-col gap-1 px-5 pt-5">
            <h2 className="text-lg font-semibold text-sky-700 dark:text-sky-300">找回密码</h2>
            <p className="text-sm text-muted-foreground">通过注册手机号验证身份并设置新密码</p>
          </div>
          <div className="px-5 pb-5">
            <form onSubmit={onSubmit} className="mt-3 space-y-3">
              <div className="space-y-1">
                <label htmlFor="forgot-phone" className="text-sm font-medium text-foreground">
                  手机号
                </label>
                <input
                  id="forgot-phone"
                  aria-label="手机号"
                  placeholder="手机号"
                  className={INPUT_CLASS}
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  autoComplete="tel"
                  aria-describedby={error ? errorId : undefined}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="forgot-sms" className="text-sm font-medium text-foreground">
                  短信验证码
                </label>
                <div className="flex gap-2">
                  <input
                    id="forgot-sms"
                    aria-label="短信验证码"
                    inputMode="numeric"
                    placeholder="短信验证码"
                    className={INPUT_CLASS}
                    value={smsCode}
                    onChange={(event) => setSmsCode(event.target.value)}
                    autoComplete="one-time-code"
                  />
                  <button
                    type="button"
                    onClick={() => void sendSms()}
                    disabled={cooldown > 0 || smsBusy || busy}
                    className="pressable shrink-0 rounded-lg border border-sky-600 px-3 py-2 text-sm font-medium text-sky-700 transition-colors hover:bg-sky-50 disabled:cursor-not-allowed disabled:opacity-60 dark:text-sky-300 dark:hover:bg-sky-950"
                  >
                    {cooldown > 0 ? `${cooldown}s 后重发` : "获取验证码"}
                  </button>
                </div>
              </div>
              <div className="space-y-1">
                <label htmlFor="forgot-password-new" className="text-sm font-medium text-foreground">
                  新密码
                </label>
                <input
                  id="forgot-password-new"
                  aria-label="新密码"
                  type="password"
                  placeholder="新密码（至少 6 位）"
                  className={INPUT_CLASS}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="forgot-password-confirm" className="text-sm font-medium text-foreground">
                  确认新密码
                </label>
                <input
                  id="forgot-password-confirm"
                  aria-label="确认新密码"
                  type="password"
                  placeholder="再次输入新密码"
                  className={INPUT_CLASS}
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  autoComplete="new-password"
                  aria-describedby={error ? errorId : undefined}
                />
              </div>
              {hint && (
                <p id={hintId} role="status" aria-live="polite" className="text-sm text-muted-foreground">
                  {hint}
                </p>
              )}
              {error && (
                <p id={errorId} role="alert" aria-live="polite" className="text-sm text-rose-600 dark:text-rose-400">
                  {error}
                </p>
              )}
              <button
                type="submit"
                disabled={busy}
                className="pressable w-full rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                重置密码
              </button>
            </form>
            <div className="mt-4 flex justify-between text-sm">
              <Link href="/login" className="text-sky-700 hover:underline dark:text-sky-400">
                返回登录
              </Link>
              <Link href="/register" className="text-sky-700 hover:underline dark:text-sky-400">
                注册账号
              </Link>
            </div>
          </div>
        </section>
        <p className="mt-3 text-center text-xs text-muted-foreground">
          {PRODUCT_NAME_ZH}不会通过邮件或电话索要您的验证码。
        </p>
      </div>
    </div>
  );
}
