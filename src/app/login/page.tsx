"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Card, Input, Typography } from "@heroui/react";
import { PRODUCT_NAME_ZH, SLOGAN_ZH } from "@/lib/brand";
import { saveSession } from "@/lib/client-auth";
import { SettingsButton } from "@/components/settings/settings-sheet";

export default function LoginPage() {
  const router = useRouter();
  const [phone, setPhone] = useState("13800138000");
  const [password, setPassword] = useState("demo1234");
  const [smsCode, setSmsCode] = useState("");
  const [smsHint, setSmsHint] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  /** Never crash the page on an empty/HTML/invalid response body (e.g. a 500). */
  async function readJson(res: Response) {
    try {
      return (await res.json()) as { error?: string; sandbox?: boolean; user?: { id: string }; token?: string };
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
        body: JSON.stringify({ phone, purpose: "login" }),
      });
      const data = await readJson(res);
      if (!res.ok) {
        setError(data.error || `验证码发送失败（HTTP ${res.status}）`);
        return;
      }
      setSmsHint(data.sandbox ? "沙箱已发码（演示号可免验证码）" : "验证码已发送");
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
        body: JSON.stringify({ phone, password, smsCode }),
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
      router.replace("/");
    } catch {
      setError("网络异常，登录失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative min-h-screen bg-background">
      <div className="absolute top-4 right-6 z-10">
        <SettingsButton className="text-sm" />
      </div>
      <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
        <Card className="border border-border bg-card shadow-sm">
          <Card.Header className="gap-1 px-5 pt-5">
            <Typography.Heading level={2} weight="semibold" className="text-sky-700 dark:text-sky-300">
              {PRODUCT_NAME_ZH}
            </Typography.Heading>
            <Typography.Paragraph size="sm" color="muted">
              {SLOGAN_ZH}
            </Typography.Paragraph>
            <Typography type="body-sm" color="muted">
              登录后与智生制定分析计划
            </Typography>
          </Card.Header>
          <Card.Content className="px-5 pb-5">
            <form onSubmit={onSubmit} className="mt-2 space-y-3">
              <Input
                aria-label="手机号"
                fullWidth
                variant="secondary"
                className="rounded-lg border border-input bg-background dark:bg-card"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                autoComplete="tel"
              />
              <Input
                aria-label="密码"
                type="password"
                fullWidth
                variant="secondary"
                className="rounded-lg border border-input bg-background dark:bg-card"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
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
                  onChange={(e) => setSmsCode(e.target.value)}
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
              {error && (
                <Typography type="body-sm" className="text-rose-600 dark:text-rose-400">
                  {error}
                </Typography>
              )}
              <Button type="submit" variant="primary" fullWidth className="bg-sky-600 text-white" isDisabled={busy}>
                登录
              </Button>
            </form>
            <Typography type="body-xs" color="muted" className="mt-4">
              演示账号 <Typography.Code>13800138000</Typography.Code> /{" "}
              <Typography.Code>demo1234</Typography.Code>
              （沙箱免验证码）·{" "}
              <Link href="/register" className="text-sky-700 dark:text-sky-400">
                注册
              </Link>
            </Typography>
          </Card.Content>
        </Card>
      </div>
    </div>
  );
}
