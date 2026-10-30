"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PageNav } from "@/components/page-nav";
import { authHeaders } from "@/lib/client-auth";

type AccountData = {
  user: {
    id: string;
    nickname: string;
    orgName: string;
    department: string;
    contactName: string;
    phone: string;
    createdAt: string;
  };
};

function valueOrFallback(value: string | null | undefined) {
  return value?.trim() || "未填写";
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-6 border-b border-border py-3 last:border-0">
      <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className="text-right text-sm font-medium text-foreground">{valueOrFallback(value)}</dd>
    </div>
  );
}

export default function AccountPage() {
  const [data, setData] = useState<AccountData | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      const res = await fetch("/api/auth/me", { headers: authHeaders() });
      if (res.status === 401) {
        window.location.replace("/login");
        return;
      }
      if (!res.ok) {
        setError("账号信息加载失败，请稍后重试");
        return;
      }
      setData((await res.json()) as AccountData);
    }
    void load();
  }, []);

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-3xl px-6 py-8">
        <PageNav />

        <header className="mt-8">
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-primary">个人资料</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">账号与单位</h1>
          <p className="mt-2 text-sm text-muted-foreground">查看当前账号绑定的个人与单位信息。</p>
        </header>

        {error ? (
          <p className="mt-6 rounded-lg border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
            {error}
          </p>
        ) : data ? (
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
              <h2 className="text-sm font-semibold text-foreground">账号信息</h2>
              <dl className="mt-3">
                <InfoRow label="昵称" value={data.user.nickname} />
                <InfoRow label="联系人" value={data.user.contactName} />
                <InfoRow label="手机号" value={data.user.phone} />
              </dl>
            </section>

            <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
              <h2 className="text-sm font-semibold text-foreground">单位信息</h2>
              <dl className="mt-3">
                <InfoRow label="单位名称" value={data.user.orgName} />
                <InfoRow label="所属部门" value={data.user.department} />
              </dl>
            </section>
          </div>
        ) : (
          <div className="mt-6 rounded-2xl border border-border bg-card p-5 text-sm text-muted-foreground">
            正在加载账号信息…
          </div>
        )}

        <p className="mt-5 text-xs text-muted-foreground">
          如需修改账号或单位信息，请联系平台管理员。
        </p>
        <div className="mt-4 flex flex-wrap gap-4 text-sm">
          <Link href="/privacy" className="text-primary underline-offset-4 hover:underline">
            隐私政策
          </Link>
          <Link href="/terms" className="text-primary underline-offset-4 hover:underline">
            服务条款
          </Link>
          <Link href="/account/delete" className="text-destructive underline-offset-4 hover:underline">
            账户注销与数据删除
          </Link>
        </div>
      </div>
    </div>
  );
}
