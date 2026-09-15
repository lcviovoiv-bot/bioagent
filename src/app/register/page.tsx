"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { saveSession } from "@/lib/client-auth";
import { SettingsButton } from "@/components/settings/settings-sheet";

export default function RegisterPage() {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [nickname, setNickname] = useState("");
  const [orgName, setOrgName] = useState("");
  const [error, setError] = useState("");

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, password, nickname, orgName }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "注册失败");
      return;
    }
    saveSession(data.user.id, data.token);
    router.replace("/");
  }

  return (
    <div className="relative min-h-screen">
      <div className="absolute top-4 right-6 z-10">
        <SettingsButton className="text-sm" />
      </div>
      <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
        <h1 className="text-2xl font-semibold">注册智生云算</h1>
        <form onSubmit={onSubmit} className="mt-6 space-y-3">
          <input
            placeholder="手机号"
            className="w-full rounded-lg border border-input bg-background px-3 py-2 dark:bg-card"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <input
            placeholder="密码"
            type="password"
            className="w-full rounded-lg border border-input bg-background px-3 py-2 dark:bg-card"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <input
            placeholder="昵称"
            className="w-full rounded-lg border border-input bg-background px-3 py-2 dark:bg-card"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
          />
          <input
            placeholder="单位"
            className="w-full rounded-lg border border-input bg-background px-3 py-2 dark:bg-card"
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
          />
          {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <button className="w-full rounded-lg bg-sky-600 py-2 text-white hover:bg-sky-500">创建账号</button>
        </form>
        <Link href="/login" className="mt-4 text-sm text-sky-700 dark:text-sky-400">
          已有账号
        </Link>
      </div>
    </div>
  );
}
