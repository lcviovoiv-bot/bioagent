"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Button, Card, Input, Typography } from "@heroui/react";
import { BrandLogo } from "@/components/brand/brand-mark";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import { SettingsButton } from "@/components/settings/settings-sheet";

type ApiResponse = { error?: string; code?: string; sandbox?: boolean };

export default function ForgotPasswordPage() {
  const [phone, setPhone] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);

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
      <div className="absolute right-6 top-4 z-10">
        <SettingsButton className="text-sm" />
      </div>
      <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-10">
        <Link href="/" aria-label={`${PRODUCT_NAME_ZH} ${PRODUCT_NAME_EN}`} className="mb-6 inline-flex self-start">
          <BrandLogo size={36} />
        </Link>
        <Card className="border border-border bg-card shadow-sm">
          <Card.Header className="gap-1 px-5 pt-5">
            <Typography.Heading level={2} weight="semibold" className="text-sky-700 dark:text-sky-300">
              找回密码
            </Typography.Heading>
            <Typography type="body-sm" color="muted">
              通过注册手机号验证身份并设置新密码
            </Typography>
          </Card.Header>
          <Card.Content className="px-5 pb-5">
            <form onSubmit={onSubmit} className="mt-3 space-y-3">
              <Input
                aria-label="手机号"
                placeholder="手机号"
                fullWidth
                variant="secondary"
                className="rounded-lg border border-input bg-background dark:bg-card"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                autoComplete="tel"
              />
              <div className="flex gap-2">
                <Input
                  aria-label="短信验证码"
                  inputMode="numeric"
                  placeholder="短信验证码"
                  fullWidth
                  variant="secondary"
                  className="rounded-lg border border-input bg-background dark:bg-card"
                  value={smsCode}
                  onChange={(event) => setSmsCode(event.target.value)}
                  autoComplete="one-time-code"
                />
                <Button
                  type="button"
                  variant="secondary"
                  className="shrink-0 border border-sky-600 text-sky-700 dark:text-sky-300"
                  onPress={() => void sendSms()}
                  isDisabled={cooldown > 0}
                >
                  {cooldown > 0 ? `${cooldown}s 后重发` : "获取验证码"}
                </Button>
              </div>
              <Input
                aria-label="新密码"
                type="password"
                placeholder="新密码（至少 6 位）"
                fullWidth
                variant="secondary"
                className="rounded-lg border border-input bg-background dark:bg-card"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
              />
              <Input
                aria-label="确认新密码"
                type="password"
                placeholder="再次输入新密码"
                fullWidth
                variant="secondary"
                className="rounded-lg border border-input bg-background dark:bg-card"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                autoComplete="new-password"
              />
              {hint && (
                <Typography type="body-sm" color="muted">
                  {hint}
                </Typography>
              )}
              {error && <Typography className="text-sm text-rose-600 dark:text-rose-400">{error}</Typography>}
              <Button type="submit" variant="primary" fullWidth className="bg-sky-600 text-white" isDisabled={busy}>
                重置密码
              </Button>
            </form>
            <div className="mt-4 flex justify-between text-sm">
              <Link href="/login" className="text-sky-700 hover:underline dark:text-sky-400">
                返回登录
              </Link>
              <Link href="/register" className="text-sky-700 hover:underline dark:text-sky-400">
                注册账号
              </Link>
            </div>
          </Card.Content>
        </Card>
        <Typography type="body-xs" color="muted" className="mt-3 text-center">
          {PRODUCT_NAME_ZH}不会通过邮件或电话索要您的验证码。
        </Typography>
      </div>
    </div>
  );
}
