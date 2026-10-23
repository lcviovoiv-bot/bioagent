"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandLogo } from "@/components/brand/brand-mark";
import { PRODUCT_NAME_ZH, TAGLINE_ZH } from "@/lib/brand";
import { saveSession } from "@/lib/client-auth";
import { SettingsButton } from "@/components/settings/settings-sheet";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

/**
 * Two mutually exclusive sign-in paths, shared by `/login` and the homepage:
 *   - "password": phone + password only. The SMS row is never rendered and
 *     the code is never sent — password login does not use a second factor.
 *   - "sms": phone + SMS code only, no password. The code is the credential,
 *     so that row is always rendered.
 * Only the fields relevant to the selected method are rendered, so the user
 * never has to guess which input the server actually checks.
 */
type LoginMode = "password" | "sms";

const MODES: { id: LoginMode; label: string; hint: string }[] = [
  { id: "password", label: "账号密码登录", hint: "使用手机号和密码登录" },
  { id: "sms", label: "验证码登录", hint: "使用手机号和短信验证码登录" },
];

/** Field shell shared by every input so the form keeps one rhythm. */
const FIELD_CLASS =
  "h-10 rounded-lg border-input bg-background px-3 text-sm placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 dark:bg-card";

export function LoginPanel({ embedded = false }: { embedded?: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<LoginMode>("password");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [smsHint, setSmsHint] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // The code is the credential in SMS mode, so that row is always shown there.
  // Password mode never renders it.
  const showSmsRow = mode === "sms";

  /** Never crash the page on an empty/HTML/invalid response body (e.g. a 500). */
  async function readJson(res: Response) {
    try {
      return (await res.json()) as {
        error?: string;
        code?: string;
        sandbox?: boolean;
        user?: { id: string };
        token?: string;
      };
    } catch {
      return {};
    }
  }

  /** Switching methods must clear stale errors/notices from the other form. */
  function switchMode(next: LoginMode) {
    if (next === mode) return;
    setMode(next);
    setError("");
    setSmsHint("");
  }

  async function sendSms() {
    setError("");
    try {
      const res = await fetch("/api/auth/sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, purpose: "login" }),
      });
      const data = await readJson(res);
      if (!res.ok) {
        setError(data.error || `验证码发送失败（HTTP ${res.status}）`);
        return;
      }
      // A sandbox deployment delivers nothing to the phone, so the code has to be
      // shown here; otherwise it is already waiting in the user's messages.
      if (data.code) {
        setSmsCode(data.code);
        setSmsHint(`当前未接通运营商短信，验证码为 ${data.code}`);
        return;
      }
      setSmsHint("验证码已发送");
    } catch {
      setError("网络异常，验证码发送失败");
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // `mode` tells the server which credential to verify. Password mode
        // sends no SMS code; SMS mode sends no password.
        body: JSON.stringify(
          mode === "password" ? { mode, phone, password } : { mode, phone, smsCode },
        ),
      });
      const data = await readJson(res);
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
      setBusy(false);
    }
  }

  const activeHint = MODES.find((m) => m.id === mode)?.hint ?? "";

  const cards = (
    <>
      <Card className="gap-0 border border-border bg-card py-0 shadow-sm ring-0">
        <CardHeader className="gap-1.5 px-5 pt-5 pb-0">
          <h2>
            <BrandLogo size={32} wordmark={PRODUCT_NAME_ZH} wordmarkClassName="text-xl" />
          </h2>
          <p className="text-sm text-muted-foreground">{TAGLINE_ZH}</p>
          <p className="text-xs text-muted-foreground">登录后与智生制定分析计划</p>
        </CardHeader>
        <CardContent className="px-5 pt-4 pb-5">
          <div
            role="radiogroup"
            aria-label="登录方式"
            className="mt-1 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
          >
            {MODES.map((m) => {
              const active = m.id === mode;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => switchMode(m.id)}
                  className={
                    active
                      ? "pressable rounded-md bg-card px-3 py-1.5 text-sm font-medium text-foreground shadow-sm ring-1 ring-border"
                      : "pressable rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
                  }
                >
                  {m.label}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{activeHint}</p>

          <form onSubmit={onSubmit} className="mt-3 space-y-3">
            <div className="space-y-1.5">
              <label htmlFor="login-phone" className="text-xs font-medium text-muted-foreground">
                手机号
              </label>
              <Input
                id="login-phone"
                aria-label="手机号"
                placeholder="请输入手机号"
                className={FIELD_CLASS}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                autoComplete="tel"
                inputMode="tel"
              />
            </div>

            {mode === "password" && (
              <div className="space-y-1.5">
                <label htmlFor="login-password" className="text-xs font-medium text-muted-foreground">
                  密码
                </label>
                <div className="relative">
                  <Input
                    id="login-password"
                    aria-label="密码"
                    type={showPassword ? "text" : "password"}
                    placeholder="请输入密码"
                    className={`${FIELD_CLASS} pr-16`}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? "隐藏密码" : "显示密码"}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute inset-y-0 right-2 my-auto h-7 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none"
                  >
                    {showPassword ? "隐藏" : "显示"}
                  </button>
                </div>
              </div>
            )}

            {/* SMS row exists only for 验证码登录. */}
            {showSmsRow && (
              <div className="space-y-1.5">
                <div className="flex gap-2">
                  <Input
                    aria-label="短信验证码"
                    inputMode="numeric"
                    placeholder="短信验证码"
                    className={FIELD_CLASS}
                    value={smsCode}
                    onChange={(e) => setSmsCode(e.target.value)}
                    autoComplete="one-time-code"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 shrink-0 px-3 text-[13px]"
                    onClick={() => void sendSms()}
                    disabled={busy}
                  >
                    获取验证码
                  </Button>
                </div>
                {smsHint && <p className="text-xs text-muted-foreground">{smsHint}</p>}
              </div>
            )}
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
              {busy ? "登录中…" : "登录"}
            </Button>
            {mode === "password" && (
              <Link
                href="/forgot-password"
                className="block text-center text-sm text-[var(--primary-text)] hover:underline"
              >
                忘记密码？
              </Link>
            )}
          </form>
        </CardContent>
      </Card>

      <Card className="mt-4 gap-0 border border-border bg-card py-0 shadow-sm ring-0">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">还没有账号？</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              注册后即可提交分析任务、查看作业与账单
            </p>
          </div>
          <Link
            href="/register"
            className="pressable shrink-0 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            免费注册
          </Link>
        </CardContent>
      </Card>
    </>
  );

  if (embedded) {
    return (
      <div className="w-full">
        <div className="mb-2 flex justify-end">
          <SettingsButton className="text-sm" />
        </div>
        {cards}
      </div>
    );
  }

  return (
    <div className="relative min-h-screen bg-background">
      <div className="absolute top-4 right-6 z-10">
        <SettingsButton className="text-sm" />
      </div>
      <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-10">{cards}</div>
    </div>
  );
}
