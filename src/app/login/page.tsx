"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { saveSession } from "@/lib/client-auth";

export default function LoginPage() {
  const router = useRouter();
  const [phone, setPhone] = useState("13800138000");
  const [password, setPassword] = useState("demo1234");
  const [error, setError] = useState("");

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "登录失败");
      return;
    }
    saveSession(data.user.id, data.token);
    router.replace("/");
  }

  return (
    <div className="mx-auto grid min-h-screen max-w-5xl items-center gap-10 px-6 py-12 lg:grid-cols-2">
      <div>
        <p className="text-xs uppercase tracking-[0.2em] text-sky-500">BioGenius</p>
        <h1 className="mt-2 text-4xl font-semibold text-sky-300">智生云算</h1>
        <p className="mt-1 text-sm font-medium text-sky-200/90">
          AI-Driven Bioinformatics Agent Platform
        </p>
        <p className="mt-1 text-sm text-slate-300">智生：AI 智能体驱动的生信分析平台</p>
        <p className="mt-3 max-w-md text-sm leading-relaxed text-slate-400">
          与智生对话、上传数据、确认分析计划后才会预冻结积分并调度计算。首期开放 Plot Agent、Bulk RNA-Seq，以及
          BioGenius（Plan / Execute / Debug / Check）。人源 WGS 与 96 核租用暂不开放。
        </p>
        <ul className="mt-6 space-y-2 text-sm text-slate-300">
          <li>· 未确认计划不扣费，完成后按核时 + Token 多退少补</li>
          <li>· 欠费熔断保护现场，可用余额不会被清零</li>
          <li>· 天河 yhbatch 模板已预留，当前默认本地/Mock 适配器</li>
        </ul>
      </div>
      <form onSubmit={onSubmit} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-3">
        <h2 className="text-lg font-medium text-slate-100">登录工作台</h2>
        <input
          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          aria-label="手机号"
        />
        <input
          type="password"
          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-label="密码"
        />
        {error && <p className="text-sm text-rose-400">{error}</p>}
        <button className="w-full rounded-lg bg-sky-600 py-2 font-medium">登录</button>
        <p className="text-xs text-slate-500">
          演示账号 13800138000 / demo1234 ·{" "}
          <Link href="/register" className="text-sky-400">
            注册
          </Link>
        </p>
      </form>
    </div>
  );
}
