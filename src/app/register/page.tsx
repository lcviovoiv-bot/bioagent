"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PhoneShell } from "@/components/mini/PhoneShell";
import { setSession } from "@/lib/session";

export default function RegisterPage() {
  const router = useRouter();
  const [nickname, setNickname] = useState("");
  const [phone, setPhone] = useState("");
  const [orgName, setOrgName] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!nickname.trim()) {
      setErr("请填写昵称");
      return;
    }
    if (!phone.trim()) {
      setErr("请填写手机号");
      return;
    }
    if (password.length < 6) {
      setErr("密码至少 6 位");
      return;
    }
    if (password !== password2) {
      setErr("两次输入的密码不一致");
      return;
    }
    setBusy(true);
    try {
      const r = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nickname: nickname.trim(),
          phone,
          password,
          orgName: orgName.trim(),
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "注册失败");
      setSession(d.userId, d.token);
      router.replace("/me");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "注册失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <PhoneShell title="注册">
      <form onSubmit={onSubmit} className="space-y-5 px-4 pb-10 pt-4">
        <div>
          <p className="text-[28px] font-bold tracking-[-0.02em] text-[#1c1c1e]">创建账户</p>
          <p className="mt-1 text-[15px] text-[#8e8e93]">注册后可管理订单、购物车与地址</p>
        </div>

        <div className="overflow-hidden rounded-[14px] bg-white">
          <Field label="昵称" value={nickname} onChange={setNickname} placeholder="怎么称呼你" autoComplete="nickname" border />
          <Field label="手机" value={phone} onChange={setPhone} placeholder="11 位手机号" autoComplete="tel" inputMode="numeric" border />
          <Field label="单位" value={orgName} onChange={setOrgName} placeholder="选填，如学校 / 公司" autoComplete="organization" border />
          <Field label="密码" value={password} onChange={setPassword} placeholder="至少 6 位" type="password" autoComplete="new-password" border />
          <Field label="确认" value={password2} onChange={setPassword2} placeholder="再输入一次密码" type="password" autoComplete="new-password" />
        </div>

        {err ? (
          <p className="text-center text-[13px] text-[#ff3b30]">{err}</p>
        ) : (
          <p className="text-center text-[13px] text-[#8e8e93]">手机号不可重复注册</p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="pressable w-full rounded-[12px] bg-[#007aff] py-3.5 text-[17px] font-semibold text-white disabled:opacity-50"
        >
          {busy ? "提交中…" : "注册"}
        </button>

        <p className="text-center text-[15px] text-[#8e8e93]">
          已有账号？{" "}
          <Link href="/login" className="text-[#007aff]">
            去登录
          </Link>
        </p>
      </form>
    </PhoneShell>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  autoComplete,
  inputMode,
  border,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  type?: string;
  autoComplete?: string;
  inputMode?: "numeric";
  border?: boolean;
}) {
  return (
    <label className={`flex items-center gap-3 px-4 py-3 ${border ? "border-b border-black/5" : ""}`}>
      <span className="w-14 shrink-0 text-[15px] text-[#8e8e93]">{label}</span>
      <input
        type={type}
        inputMode={inputMode}
        autoComplete={autoComplete}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-w-0 flex-1 bg-transparent text-[17px] text-[#1c1c1e] outline-none placeholder:text-[#c7c7cc]"
      />
    </label>
  );
}
