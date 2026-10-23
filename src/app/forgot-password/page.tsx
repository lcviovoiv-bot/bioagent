"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { BrandLogo } from "@/components/brand/brand-mark";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import { SettingsButton } from "@/components/settings/settings-sheet";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type ApiResponse = { error?: string; code?: string; sandbox?: boolean };

/** Field shell shared by every input so the form keeps one rhythm. */
const FIELD_CLASS =
  "h-10 rounded-lg border-input bg-background px-3 text-sm placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 dark:bg-card";

const LABEL_CLASS = "text-xs font-medium text-muted-foreground";

export default function ForgotPasswordPage() {
  const [phone, setPhone] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [showPassword, setShowPassword] = useState(false);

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
    if (cooldown > 0) return;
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
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setHint("");
    if (password !== confirmPassword) {
      setError("两次输入的新密码不一致");
      return;
    }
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
      setBusy(false);
    }
  }

  return (
    <div className="relative min-h-screen bg-background">
      <div className="absolute top-4 right-6 z-10">
        <SettingsButton className="text-sm" />
      </div>
      <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-10">
        <Link
          href="/"
          aria-label={`${PRODUCT_NAME_ZH} ${PRODUCT_NAME_EN}`}
          className="mb-6 inline-flex self-start"
        >
          <BrandLogo size={36} />
        </Link>
        <Card className="gap-0 border border-border bg-card py-0 shadow-sm ring-0">
          <CardHeader className="gap-1.5 px-5 pt-5 pb-0">
            <h1 className="text-lg font-semibold text-foreground">找回密码</h1>
            <p className="text-sm text-muted-foreground">通过注册手机号验证身份并设置新密码</p>
          </CardHeader>
          <CardContent className="px-5 pt-4 pb-5">
            <form onSubmit={onSubmit} className="mt-1 space-y-3">
              <div className="space-y-1.5">
                <label htmlFor="reset-phone" className={LABEL_CLASS}>
                  手机号
                </label>
                <Input
                  id="reset-phone"
                  aria-label="手机号"
                  placeholder="请输入手机号"
                  className={FIELD_CLASS}
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  autoComplete="tel"
                  inputMode="tel"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="reset-sms" className={LABEL_CLASS}>
                  短信验证码
                </label>
                <div className="flex gap-2">
                  <Input
                    id="reset-sms"
                    aria-label="短信验证码"
                    inputMode="numeric"
                    placeholder="短信验证码"
                    className={FIELD_CLASS}
                    value={smsCode}
                    onChange={(event) => setSmsCode(event.target.value)}
                    autoComplete="one-time-code"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 shrink-0 px-3 text-[13px]"
                    onClick={() => void sendSms()}
                    disabled={cooldown > 0}
                  >
                    {cooldown > 0 ? `${cooldown}s 后重发` : "获取验证码"}
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="reset-password" className={LABEL_CLASS}>
                  新密码
                </label>
                <div className="relative">
                  <Input
                    id="reset-password"
                    aria-label="新密码"
                    type={showPassword ? "text" : "password"}
                    placeholder="新密码（至少 6 位）"
                    className={`${FIELD_CLASS} pr-16`}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? "隐藏密码" : "显示密码"}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((value) => !value)}
                    className="absolute inset-y-0 right-2 my-auto h-7 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none"
                  >
                    {showPassword ? "隐藏" : "显示"}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="reset-password-confirm" className={LABEL_CLASS}>
                  确认新密码
                </label>
                <Input
                  id="reset-password-confirm"
                  aria-label="确认新密码"
                  type={showPassword ? "text" : "password"}
                  placeholder="再次输入新密码"
                  className={FIELD_CLASS}
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  autoComplete="new-password"
                />
              </div>

              {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
              {error && (
                <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
                  {error}
                </p>
              )}
              <Button
                type="submit"
                className="h-10 w-full bg-primary text-sm font-medium text-primary-foreground hover:bg-primary/90"
                disabled={busy}
              >
                {busy ? "提交中…" : "重置密码"}
              </Button>
            </form>
            <div className="mt-4 flex justify-between text-sm">
              <Link href="/login" className="text-[var(--primary-text)] hover:underline">
                返回登录
              </Link>
              <Link href="/register" className="text-[var(--primary-text)] hover:underline">
                注册账号
              </Link>
            </div>
          </CardContent>
        </Card>
        <p className="mt-3 text-center text-xs text-muted-foreground">
          {PRODUCT_NAME_ZH}不会通过邮件或电话索要您的验证码。
        </p>
      </div>
    </div>
  );
}
