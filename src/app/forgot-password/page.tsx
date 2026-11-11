"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { PRODUCT_NAME_ZH } from "@/lib/brand";
import { AuthShell } from "@/components/auth/auth-shell";
import { T, useI18n } from "@/lib/i18n";

/**
 * Native password-recovery page (WB2A): plain HTML + workbench token classes,
 * no HeroUI imports — same API sequence and payloads as the previous HeroUI
 * version (SMS purpose=reset-password with a 60s cooldown and sandbox code
 * passthrough, then /api/auth/password-reset), with explicit label/error
 * wiring for keyboard and screen reader use.
 */
type ApiResponse = { error?: string; code?: string; sandbox?: boolean };

const INPUT_CLASS =
  "w-full rounded-md border border-[#e1e5ee] bg-white px-3 py-3 text-sm text-[#0f1115] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary";

export default function ForgotPasswordPage() {
  const { tx } = useI18n();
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
    <AuthShell>
      <section className="rounded-2xl border border-[#0000001a] bg-[#ffffff] px-6 py-7 shadow-[0_10px_40px_rgba(15,17,21,0.05)] sm:px-10 sm:py-9">
        <h1 className="text-xl font-semibold text-[#0f1115]"><T>{"找回密码"}</T></h1>
        <p className="mt-1 text-sm text-[#61666b]"><T>{"通过注册手机号验证身份并设置新密码"}</T></p>
            <form onSubmit={onSubmit} className="mt-3 space-y-3">
              <div className="space-y-1">
                <label htmlFor="forgot-phone" className="text-sm font-medium text-[#0f1115]">
                  <T>{"手机号"}</T></label>
                <input
                  id="forgot-phone"
                  aria-label={tx("手机号")}
                  placeholder={tx("手机号")}
                  className={INPUT_CLASS}
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  autoComplete="tel"
                  aria-describedby={error ? errorId : undefined}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="forgot-sms" className="text-sm font-medium text-[#0f1115]">
                  <T>{"短信验证码"}</T></label>
                <div className="flex gap-2">
                  <input
                    id="forgot-sms"
                    aria-label={tx("短信验证码")}
                    inputMode="numeric"
                    placeholder={tx("短信验证码")}
                    className={INPUT_CLASS}
                    value={smsCode}
                    onChange={(event) => setSmsCode(event.target.value)}
                    autoComplete="one-time-code"
                  />
                  <button
                    type="button"
                    onClick={() => void sendSms()}
                    disabled={cooldown > 0 || smsBusy || busy}
                    className="pressable shrink-0 rounded-md border border-primary px-3 py-2 text-sm font-medium text-[var(--link)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {cooldown > 0 ? <>{cooldown}s <T>{"后重发"}</T></> : <T>{"获取验证码"}</T>}
                  </button>
                </div>
              </div>
              <div className="space-y-1">
                <label htmlFor="forgot-password-new" className="text-sm font-medium text-[#0f1115]">
                  <T>{"新密码"}</T></label>
                <input
                  id="forgot-password-new"
                  aria-label={tx("新密码")}
                  type="password"
                  placeholder={tx("新密码（至少 6 位）")}
                  className={INPUT_CLASS}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="forgot-password-confirm" className="text-sm font-medium text-[#0f1115]">
                  <T>{"确认新密码"}</T></label>
                <input
                  id="forgot-password-confirm"
                  aria-label={tx("确认新密码")}
                  type="password"
                  placeholder={tx("再次输入新密码")}
                  className={INPUT_CLASS}
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  autoComplete="new-password"
                  aria-describedby={error ? errorId : undefined}
                />
              </div>
              {hint && (
                <p id={hintId} role="status" aria-live="polite" className="text-sm text-[#61666b]">
                  <T>{hint}</T>
                </p>
              )}
              {error && (
                <p id={errorId} role="alert" aria-live="polite" className="text-sm text-rose-600">
                  <T>{error}</T>
                </p>
              )}
              <button
                type="submit"
                disabled={busy}
                className="pressable w-full rounded-md bg-[var(--link)] px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-[var(--link-hover)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <T>{"重置密码"}</T></button>
            </form>
            <div className="mt-4 flex justify-between text-sm">
              <Link href="/login" className="text-[var(--link)] hover:underline">
                <T>{"返回登录"}</T></Link>
              <Link href="/register" className="text-[var(--link)] hover:underline">
                <T>{"注册账号"}</T></Link>
            </div>
      </section>
      <p className="mt-5 text-center text-xs text-[#61666b]">
        <T>{PRODUCT_NAME_ZH}</T><T>{"不会通过邮件或电话索要您的验证码。"}</T></p>
    </AuthShell>
  );
}
