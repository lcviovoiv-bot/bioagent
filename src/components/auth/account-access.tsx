"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Card, Input, Typography } from "@heroui/react";
import { PRODUCT_NAME_ZH, TAGLINE_ZH } from "@/lib/brand";
import { saveSession } from "@/lib/client-auth";

/**
 * Sign-in and registration for the public homepage.
 *   - "password": phone + password only. The SMS row is never rendered and
 *     the code is never sent — password login does not use a second factor.
 *   - "sms": phone + SMS code only, no password. The code is the credential,
 *     so that row is always rendered.
 * Registration stays on its own panel and still requires a code.
 */
export type AuthPanel = "login" | "register";
export type LoginMode = "password" | "sms";

const MODES: { id: LoginMode; label: string; hint: string }[] = [
  { id: "password", label: "账号密码登录", hint: "使用手机号和密码登录" },
  { id: "sms", label: "验证码登录", hint: "使用手机号和短信验证码登录" },
];

const fieldClass = "rounded-lg border border-input bg-background dark:bg-card";

type AuthJson = {
  error?: string;
  code?: string;
  sandbox?: boolean;
  user?: { id: string };
  token?: string;
};

/** Never crash the page on an empty/HTML/invalid response body (e.g. a 500). */
async function readJson(res: Response): Promise<AuthJson> {
  try {
    return (await res.json()) as AuthJson;
  } catch {
    return {};
  }
}

export function AccountAccess({
  panel,
  initialMode,
}: {
  panel: AuthPanel;
  initialMode: LoginMode;
}) {
  if (panel === "register") return <RegisterCard />;
  return <LoginCard initialMode={initialMode} />;
}

function LoginCard({ initialMode }: { initialMode: LoginMode }) {
  const router = useRouter();
  const [mode, setMode] = useState<LoginMode>(initialMode);
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [smsHint, setSmsHint] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // The code is the credential in SMS mode, so that row is always shown there.
  // Password mode never renders it.
  const showSmsRow = mode === "sms";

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

  return (
    <div>
      <Card className="border border-border bg-card shadow-sm">
        <Card.Header className="gap-1 px-5 pt-5">
          <Typography.Heading level={2} weight="semibold" className="text-sky-700 dark:text-sky-300">
            {PRODUCT_NAME_ZH}
          </Typography.Heading>
          <Typography.Paragraph size="sm" color="muted">
            {TAGLINE_ZH}
          </Typography.Paragraph>
          <Typography type="body-sm" color="muted">
            登录后与智生制定分析计划
          </Typography>
        </Card.Header>
        <Card.Content className="px-5 pb-5">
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
          <Typography type="body-xs" color="muted" className="mt-2">
            {activeHint}
          </Typography>

          <form onSubmit={onSubmit} className="mt-3 space-y-3">
            <Input
              aria-label="手机号"
              placeholder="手机号"
              fullWidth
              variant="secondary"
              className={fieldClass}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              autoComplete="tel"
            />

            {mode === "password" && (
              <Input
                aria-label="密码"
                type="password"
                placeholder="密码"
                fullWidth
                variant="secondary"
                className={fieldClass}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            )}

            {/* SMS row exists only for 验证码登录. */}
            {showSmsRow && (
              <>
                <div className="flex gap-2">
                  <Input
                    aria-label="短信验证码"
                    inputMode="numeric"
                    placeholder="短信验证码"
                    fullWidth
                    variant="secondary"
                    className={fieldClass}
                    value={smsCode}
                    onChange={(e) => setSmsCode(e.target.value)}
                    autoComplete="one-time-code"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    className="shrink-0 border border-sky-600 text-sky-700 dark:text-sky-300"
                    onPress={() => void sendSms()}
                  >
                    获取验证码
                  </Button>
                </div>
                {smsHint && (
                  <Typography type="body-xs" color="muted">
                    {smsHint}
                  </Typography>
                )}
              </>
            )}
            {error && (
              <Typography type="body-sm" className="text-rose-600 dark:text-rose-400">
                {error}
              </Typography>
            )}
            <Button type="submit" variant="primary" fullWidth className="bg-sky-600 text-white" isDisabled={busy}>
              登录
            </Button>
            {mode === "password" && (
              <Link
                href="/forgot-password"
                className="block text-center text-sm text-sky-700 hover:underline dark:text-sky-400"
              >
                忘记密码？
              </Link>
            )}
          </form>
        </Card.Content>
      </Card>

      <Card className="mt-4 border border-border bg-card shadow-sm">
        <Card.Content className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="min-w-0">
            <Typography type="body-sm" className="font-medium text-foreground">
              还没有账号？
            </Typography>
            <Typography type="body-xs" color="muted" className="mt-0.5">
              注册后即可提交分析任务、查看作业与账单
            </Typography>
          </div>
          <Link
            href="/?panel=register#register"
            className="pressable shrink-0 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-[var(--accent-hover)]"
          >
            免费注册
          </Link>
        </Card.Content>
      </Card>
    </div>
  );
}

function RegisterCard() {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [nickname, setNickname] = useState("");
  const [orgName, setOrgName] = useState("");
  const [smsHint, setSmsHint] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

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
    setBusy(true);
    setError("");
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
    } finally {
      setBusy(false);
    }
  }

  return (
    <div id="register" className="scroll-mt-6">
      <Card className="border border-border bg-card shadow-sm">
        <Card.Header className="gap-1 px-5 pt-5">
        <Typography.Heading level={2} weight="semibold" className="text-sky-700 dark:text-sky-300">
          注册智生云算
        </Typography.Heading>
        <Typography.Paragraph size="sm" color="muted">
          {TAGLINE_ZH}
        </Typography.Paragraph>
      </Card.Header>
      <Card.Content className="px-5 pb-5">
        <form onSubmit={onSubmit} className="space-y-3">
          <Input
            aria-label="手机号"
            placeholder="手机号"
            fullWidth
            variant="secondary"
            className={fieldClass}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            autoComplete="tel"
          />
          <div className="flex gap-2">
            <Input
              aria-label="短信验证码"
              inputMode="numeric"
              placeholder="短信验证码"
              fullWidth
              variant="secondary"
              className={fieldClass}
              value={smsCode}
              onChange={(e) => setSmsCode(e.target.value)}
              autoComplete="one-time-code"
            />
            <Button
              type="button"
              variant="secondary"
              className="shrink-0 border border-sky-600 text-sky-700 dark:text-sky-300"
              onPress={() => void sendSms()}
            >
              获取验证码
            </Button>
          </div>
          {smsHint && (
            <Typography type="body-xs" color="muted">
              {smsHint}
            </Typography>
          )}
          <Input
            aria-label="密码"
            placeholder="密码"
            type="password"
            fullWidth
            variant="secondary"
            className={fieldClass}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
          />
          <Input
            aria-label="昵称"
            placeholder="昵称"
            fullWidth
            variant="secondary"
            className={fieldClass}
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            autoComplete="nickname"
          />
          <Input
            aria-label="单位"
            placeholder="单位"
            fullWidth
            variant="secondary"
            className={fieldClass}
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
            autoComplete="organization"
          />
          {error && (
            <Typography type="body-sm" className="text-rose-600 dark:text-rose-400">
              {error}
            </Typography>
          )}
          <Button type="submit" variant="primary" fullWidth className="bg-sky-600 text-white" isDisabled={busy}>
            创建账号
          </Button>
        </form>
        <Link
          href="/?panel=login#login"
          className="mt-4 block text-center text-sm text-sky-700 hover:underline dark:text-sky-400"
        >
          已有账号
        </Link>
      </Card.Content>
      </Card>
    </div>
  );
}
