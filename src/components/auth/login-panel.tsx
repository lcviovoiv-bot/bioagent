"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { saveSession } from "@/lib/client-auth";
import { AuthShell } from "@/components/auth/auth-shell";
import { T, useI18n } from "@/lib/i18n";

/**
 * Biomni-style sign-in, adapted to BioAgent's phone-only flow.
 *
 * Step 1: phone number -> "使用手机号继续" sends the SMS and moves to step 2.
 * Step 2: six-digit code -> complete login.
 * The secondary action goes to the account/password page; there is no Google
 * OAuth path.
 */

const FIELD =
  "w-full rounded-md border border-[#d8d7ce] bg-white px-3.5 py-3 text-sm text-[#25251f] outline-none transition-colors placeholder:text-[#9a998f] focus-visible:ring-2 focus-visible:ring-[#b7a900]";

const PRIMARY =
  "pressable w-full rounded-md bg-[#c7b400] px-4 py-3 text-sm font-semibold text-[#1f1f18] transition-colors hover:bg-[#b6a400] disabled:cursor-not-allowed disabled:opacity-60";

type ApiResponse = {
  error?: string;
  code?: string;
  sandbox?: boolean;
  user?: { id: string };
  token?: string;
};

async function readJson(res: Response): Promise<ApiResponse> {
  try {
    return (await res.json()) as ApiResponse;
  } catch {
    return {};
  }
}

export function NativeLoginForm({ embedded = false, onSignedIn }: { embedded?: boolean; onSignedIn?: () => void }) {
  const { tx } = useI18n();
  const router = useRouter();
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [digits, setDigits] = useState<string[]>(["", "", "", "", "", ""]);
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const inputs = useRef<Array<HTMLInputElement | null>>([]);
  const submitting = useRef(false);
  const sendingRef = useRef(false);

  const code = digits.join("");

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  useEffect(() => {
    if (step === "code") window.setTimeout(() => inputs.current[0]?.focus(), 30);
  }, [step]);

  async function requestCode() {
    const normalized = phone.replace(/\s+/g, "");
    if (!/^1\d{10}$/.test(normalized)) {
      setError("请输入 11 位手机号");
      return;
    }
    if (sendingRef.current || busy) return;
    sendingRef.current = true;
    setSending(true);
    setError("");
    setHint("");
    try {
      const res = await fetch("/api/auth/sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: normalized, purpose: "login" }),
      });
      const data = await readJson(res);
      if (!res.ok) {
        setError(data.error || `验证码发送失败（HTTP ${res.status}）`);
        return;
      }
      setPhone(normalized);
      setStep("code");
      setCooldown(60);
      setDigits(["", "", "", "", "", ""]);
      if (data.code) setHint(`当前为沙箱环境，验证码：${data.code}`);
      else setHint("验证码已发送，请查收短信");
    } catch {
      setError("网络异常，验证码发送失败");
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  function setDigit(index: number, value: string) {
    const clean = value.replace(/\D/g, "");
    if (!clean) {
      setDigits((prev) => prev.map((item, i) => (i === index ? "" : item)));
      return;
    }
    const chars = clean.split("");
    setDigits((prev) => {
      const next = [...prev];
      for (let offset = 0; offset < chars.length && index + offset < 6; offset += 1) {
        next[index + offset] = chars[offset];
      }
      return next;
    });
    const target = Math.min(5, index + chars.length);
    window.setTimeout(() => inputs.current[target]?.focus(), 0);
  }

  function onCodeKeyDown(index: number, event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace" && !digits[index] && index > 0) {
      event.preventDefault();
      inputs.current[index - 1]?.focus();
      setDigits((prev) => prev.map((item, i) => (i === index - 1 ? "" : item)));
    }
    if (event.key === "ArrowLeft" && index > 0) inputs.current[index - 1]?.focus();
    if (event.key === "ArrowRight" && index < 5) inputs.current[index + 1]?.focus();
  }

  function onPaste(event: React.ClipboardEvent<HTMLInputElement>) {
    event.preventDefault();
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (!pasted) return;
    const next = ["", "", "", "", "", ""];
    pasted.split("").forEach((char, index) => { next[index] = char; });
    setDigits(next);
    window.setTimeout(() => inputs.current[Math.min(5, pasted.length)]?.focus(), 0);
  }

  async function verifyCode(event: React.FormEvent) {
    event.preventDefault();
    if (submitting.current || busy) return;
    if (code.length !== 6) {
      setError("请输入 6 位验证码");
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "sms", phone, smsCode: code }),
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
      if (!embedded) router.replace("/workbench");
    } catch {
      setError("网络异常，登录失败");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const card = (
    <section className="w-full rounded-2xl border border-[#e2e0d7] bg-[#fffefa] px-7 py-8 shadow-[0_18px_60px_rgba(72,66,42,0.08)] sm:px-9 sm:py-10" style={{ colorScheme: "light" }}>
      {step === "phone" ? (
        <>
          <h1 className="text-center text-xl font-semibold tracking-tight text-[#23231d]"><T>{"登录 BioAgent"}</T></h1>
          <p className="mt-1.5 text-center text-sm text-[#7c7a70]"><T>{"使用手机号继续，验证码即登录凭证"}</T></p>
          <form onSubmit={(event) => { event.preventDefault(); void requestCode(); }} className="mt-7 space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="login-phone" className="text-sm font-medium text-[#3b3a32]"><T>{"手机号"}</T></label>
              <input
                id="login-phone"
                aria-label={tx("手机号")}
                inputMode="tel"
                autoComplete="tel"
                placeholder={tx("您的手机号")}
                className={FIELD}
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            </div>
            {error ? <p role="alert" aria-live="polite" className="text-sm text-rose-600"><T>{error}</T></p> : null}
            <button type="submit" className={PRIMARY} disabled={sending || busy}>
              {sending ? <T>{"正在发送…"}</T> : <T>{"使用手机号继续"}</T>}
            </button>
          </form>
          <div className="my-5 flex items-center gap-3 text-xs text-[#9b998d]">
            <span className="h-px flex-1 bg-[#e7e5dc]" /><T>{"或"}</T><span className="h-px flex-1 bg-[#e7e5dc]" />
          </div>
          <Link
            href="/login/password"
            className="pressable flex w-full items-center justify-center gap-2 rounded-md border border-[#dedcd2] bg-white px-4 py-3 text-sm font-medium text-[#3b3a32] transition-colors hover:bg-[#f7f5ed]"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <rect x="4" y="10" width="16" height="11" rx="2" />
              <path d="M8 10V7a4 4 0 0 1 8 0v3" />
            </svg>
            <T>{"使用账号密码登录"}</T></Link>
          <p className="mt-6 text-center text-sm text-[#77766d]">
            <T>{"还没有账户？"}</T><Link href="/register" className="font-medium text-[#8f8100] hover:underline"><T>{"注册"}</T></Link>
          </p>
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={() => { setStep("phone"); setError(""); setHint(""); }}
            className="mb-4 inline-flex items-center gap-1 text-xs text-[#77766d] hover:text-[#23231d]"
          >
            <span aria-hidden="true">‹</span> <T>{"更改手机号"}</T></button>
          <h1 className="text-center text-xl font-semibold tracking-tight text-[#23231d]"><T>{"输入验证码"}</T></h1>
          <p className="mt-1.5 text-center text-sm text-[#7c7a70]"><T>{"验证码已发送至"}</T>{phone}</p>
          <form onSubmit={(event) => void verifyCode(event)} className="mt-7">
            <div className="flex justify-center gap-2" onPaste={onPaste}>
              {digits.map((digit, index) => (
                <input
                  key={index}
                  ref={(node) => { inputs.current[index] = node; }}
                  aria-label={`验证码第 ${index + 1} 位`}
                  inputMode="numeric"
                  autoComplete={index === 0 ? "one-time-code" : "off"}
                  maxLength={1}
                  value={digit}
                  onChange={(event) => setDigit(index, event.target.value)}
                  onKeyDown={(event) => onCodeKeyDown(index, event)}
                  className="h-12 w-10 rounded-md border border-[#d8d7ce] bg-white text-center text-lg text-[#23231d] outline-none transition-colors focus:border-[#b7a900] focus:ring-2 focus:ring-[#e7df9a] sm:h-13 sm:w-11"
                />
              ))}
            </div>
            {hint ? <p role="status" className="mt-3 text-center text-xs text-[#77766d]">{hint}</p> : null}
            {error ? <p role="alert" aria-live="polite" className="mt-3 text-center text-sm text-rose-600"><T>{error}</T></p> : null}
            <button type="submit" className={`${PRIMARY} mt-6`} disabled={busy || code.length !== 6}>
              {busy ? <T>{"正在登录…"}</T> : <T>{"登录"}</T>}
            </button>
          </form>
          <div className="mt-5 text-center text-xs text-[#77766d]">
            <T>{"没有收到验证码？"}</T><button type="button" onClick={() => void requestCode()} disabled={cooldown > 0 || sending} className="ml-1 font-medium text-[#8f8100] hover:underline disabled:text-[#a5a397] disabled:no-underline">
              {cooldown > 0 ? `${cooldown}s 后重新发送` : "重新发送"}
            </button>
          </div>
        </>
      )}
    </section>
  );

  if (embedded) return card;
  return <AuthShell>{card}</AuthShell>;
}

/** Standalone/homepage panel. */
export function LoginPanel({ embedded = false }: { embedded?: boolean }) {
  const router = useRouter();
  return <NativeLoginForm embedded={embedded} onSignedIn={() => router.replace("/workbench")} />;
}
