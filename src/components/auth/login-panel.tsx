"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandLogo } from "@/components/brand/brand-mark";
import { PRODUCT_NAME_ZH, TAGLINE_ZH } from "@/lib/brand";
import { saveSession } from "@/lib/client-auth";
import { SettingsButton } from "@/components/settings/settings-sheet";

/**
 * Native sign-in panel (WB2A): plain HTML elements + the workbench token
 * classes — no HeroUI imports, so `/login` and `/forgot-password` render
 * without the global HeroUI stylesheet. Behaviour is byte-compatible with the
 * previous HeroUI version: the same two mutually exclusive sign-in paths, the
 * same API calls and payloads, the same `embedded` contract used by the
 * homepage. Native field structure adds explicit `<label htmlFor>` /
 * `aria-describedby` wiring and `aria-live` errors for keyboard and screen
 * reader use.
 *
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

const INPUT_CLASS =
  "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-sky-500 dark:bg-card";

/**
 * The full sign-in form, free of router context so it renders under plain SSR
 * (tests) as well as inside the app. Navigation on success is the caller's
 * business: the standalone panel redirects to /workbench.
 */
export function NativeLoginForm({ embedded = false, onSignedIn }: { embedded?: boolean; onSignedIn?: () => void }) {
  const [mode, setMode] = useState<LoginMode>("password");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [smsHint, setSmsHint] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const sendingSms = useRef(false);
  const [smsBusy, setSmsBusy] = useState(false);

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
    if (sendingSms.current || submitting.current) return;
    sendingSms.current = true;
    setSmsBusy(true);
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
    } finally {
      sendingSms.current = false;
      setSmsBusy(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return; // double click / double Enter must not double-submit
    if (submitting.current) return;
    submitting.current = true;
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
      onSignedIn?.();
    } catch {
      setError("网络异常，登录失败");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const activeHint = MODES.find((m) => m.id === mode)?.hint ?? "";
  const errorId = "login-panel-error";

  const cards = (
    <>
      <section className="rounded-xl border border-border bg-card shadow-sm">
        <div className="flex flex-col gap-1 px-5 pt-5">
          <h2>
            <BrandLogo size={32} wordmark={PRODUCT_NAME_ZH} wordmarkClassName="text-xl" />
          </h2>
          <p className="text-sm text-muted-foreground">{TAGLINE_ZH}</p>
          <p className="text-sm text-muted-foreground">登录后与智生制定分析计划</p>
        </div>
        <div className="px-5 pb-5">
          <div
            role="radiogroup"
            aria-label="登录方式"
            className="mt-2 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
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
                      ? "pressable rounded-md bg-background px-3 py-1.5 text-sm font-medium text-foreground shadow-sm ring-1 ring-border"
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
            <div className="space-y-1">
              <label htmlFor="login-phone" className="text-sm font-medium text-foreground">
                手机号
              </label>
              <input
                id="login-phone"
                aria-label="手机号"
                placeholder="手机号"
                className={INPUT_CLASS}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                autoComplete="tel"
                aria-describedby={error ? errorId : undefined}
              />
            </div>

            {mode === "password" && (
              <div className="space-y-1">
                <label htmlFor="login-password" className="text-sm font-medium text-foreground">
                  密码
                </label>
                <input
                  id="login-password"
                  aria-label="密码"
                  type="password"
                  placeholder="密码"
                  className={INPUT_CLASS}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  aria-describedby={error ? errorId : undefined}
                />
              </div>
            )}

            {/* SMS row exists only for 验证码登录. */}
            {showSmsRow && (
              <>
                <div className="space-y-1">
                  <label htmlFor="login-sms" className="text-sm font-medium text-foreground">
                    短信验证码
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="login-sms"
                      aria-label="短信验证码"
                      inputMode="numeric"
                      placeholder="短信验证码"
                      className={INPUT_CLASS}
                      value={smsCode}
                      onChange={(e) => setSmsCode(e.target.value)}
                      autoComplete="one-time-code"
                    />
                    <button
                      type="button"
                      onClick={() => void sendSms()}
                      disabled={smsBusy || busy}
                      className="pressable shrink-0 rounded-lg border border-sky-600 px-3 py-2 text-sm font-medium text-sky-700 transition-colors hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-950"
                    >
                      获取验证码
                    </button>
                  </div>
                </div>
                {smsHint && <p className="text-xs text-muted-foreground">{smsHint}</p>}
              </>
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
              登录
            </button>
            {mode === "password" && (
              <Link
                href="/forgot-password"
                className="block text-center text-sm text-sky-700 hover:underline dark:text-sky-400"
              >
                忘记密码？
              </Link>
            )}
          </form>
        </div>
      </section>

      <section className="mt-4 rounded-xl border border-border bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">还没有账号？</p>
            <p className="mt-0.5 text-xs text-muted-foreground">注册后即可提交分析任务、查看作业与账单</p>
          </div>
          <Link
            href="/register"
            className="pressable shrink-0 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-[var(--accent-hover)]"
          >
            免费注册
          </Link>
        </div>
      </section>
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

/** Standalone/homepage panel: the same native form, redirecting on success. */
export function LoginPanel({ embedded = false }: { embedded?: boolean }) {
  const router = useRouter();
  return <NativeLoginForm embedded={embedded} onSignedIn={() => router.replace("/workbench")} />;
}
