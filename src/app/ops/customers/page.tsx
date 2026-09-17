"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageNav } from "@/components/page-nav";
import { OpsNav } from "@/components/ops/ops-nav";
import { creditsFromFen } from "@/lib/money";

type CustomerRow = {
  id: string;
  phone: string;
  nickname: string;
  orgName: string;
  contactName: string;
  createdAt: string;
  wallet: { availableFen: number; frozenFen: number } | null;
  _count: { jobs: number; payments: number; rechargeOrders: number };
};

export default function OpsCustomersPage() {
  const [authed, setAuthed] = useState(false);
  const [admin, setAdmin] = useState("");
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [users, setUsers] = useState<CustomerRow[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (query: string) => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    const res = await fetch(`/api/ops/customers?${params.toString()}`);
    const json = await res.json();
    if (res.status === 401 || res.status === 403) {
      setAuthed(false);
      setError(json.error || "需要管理员会话");
      setLoading(false);
      return;
    }
    if (!res.ok) {
      setError(json.error || "加载失败");
      setLoading(false);
      return;
    }
    setAuthed(true);
    setAdmin(json.admin || "");
    setUsers(json.users || []);
    setTotal(json.total || 0);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load("");
  }, [load]);

  function search(e: React.FormEvent) {
    e.preventDefault();
    setQ(draft);
    void load(draft);
  }

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <PageNav />
      <h1 className="mt-4 text-2xl font-semibold">客户管理</h1>
      <p className="mt-1 text-xs text-muted-foreground">
        运维专属：客户信息、积分流水、订单。不进入用户工作台。
      </p>
      <OpsNav active="customers" />

      {!authed ? (
        <p className="mt-6 text-sm text-rose-600">
          {error || "未登录"}。请先前往 <Link href="/ops" className="underline">运维台登录</Link>。
        </p>
      ) : (
        <>
          <p className="mt-2 text-xs text-muted-foreground">已登录 {admin}</p>
          <form onSubmit={search} className="mt-4 flex flex-wrap gap-2">
            <input
              className="min-w-[220px] flex-1 rounded-lg border border-input bg-background px-3 py-2 text-sm"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="搜索手机号 / 昵称 / 单位 / 用户 ID"
            />
            <button type="submit" className="rounded-lg bg-sky-600 px-4 py-2 text-sm text-white">
              搜索
            </button>
            {q ? (
              <button
                type="button"
                className="rounded-lg bg-muted px-3 py-2 text-sm"
                onClick={() => {
                  setDraft("");
                  setQ("");
                  void load("");
                }}
              >
                清除
              </button>
            ) : null}
          </form>
          {error ? <p className="mt-3 text-sm text-rose-600">{error}</p> : null}
          <p className="mt-3 text-xs text-muted-foreground">
            共 {total} 位客户{q ? ` · 关键词「${q}」` : ""}
            {loading ? " · 加载中…" : ""}
          </p>
          <div className="mt-3 overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">客户</th>
                  <th className="px-3 py-2 font-medium">手机号</th>
                  <th className="px-3 py-2 font-medium">单位</th>
                  <th className="px-3 py-2 font-medium">可用积分</th>
                  <th className="px-3 py-2 font-medium">任务/订单</th>
                  <th className="px-3 py-2 font-medium">注册时间</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-t border-border">
                    <td className="px-3 py-2">
                      <Link href={`/ops/customers/${u.id}`} className="text-sky-700 hover:underline dark:text-sky-400">
                        {u.nickname || u.contactName || "—"}
                      </Link>
                      <div className="text-[11px] text-muted-foreground">{u.id}</div>
                    </td>
                    <td className="px-3 py-2">{u.phone}</td>
                    <td className="px-3 py-2">{u.orgName || "—"}</td>
                    <td className="px-3 py-2">
                      {u.wallet ? creditsFromFen(u.wallet.availableFen) : "—"}
                      {u.wallet && u.wallet.frozenFen > 0 ? (
                        <span className="ml-1 text-xs text-muted-foreground">
                          （冻 {creditsFromFen(u.wallet.frozenFen)}）
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      任务 {u._count.jobs} · 支付 {u._count.payments} · 充值 {u._count.rechargeOrders}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      {new Date(u.createdAt).toLocaleString("zh-CN")}
                    </td>
                  </tr>
                ))}
                {!loading && users.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                      无匹配客户
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
