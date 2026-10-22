"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { OpsPageHeader } from "@/components/ops/ops-shell";
import { creditsFromFen } from "@/lib/money";

type 自定义erRow = {
  id: string;
  phone: string;
  nickname: string;
  orgName: string;
  contactName: string;
  createdAt: string;
  wallet: { availableFen: number; frozenFen: number } | null;
  _count: { jobs: number; payments: number; rechargeOrders: number };
};

export default function Ops自定义ersPage() {
  const [authed, setAuthed] = useState(false);
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [users, setUsers] = useState<自定义erRow[]>([]);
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
    <>
      <OpsPageHeader
        title="客户管理"
        description="运维专属：客户信息、积分流水、订单。不进入用户工作台。"
      />

      {!authed ? (
        <p className="text-sm text-rose-600 dark:text-rose-400">
          {error || "未登录"}。请先前往{" "}
          <Link href="/ops" className="underline">
            运维台登录
          </Link>
          。
        </p>
      ) : (
        <>
          <form onSubmit={search} className="mb-4 flex flex-wrap gap-2">
            <input
              className="min-w-[240px] flex-1 rounded-lg border border-border bg-muted px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus:border-ring focus:bg-card"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="搜索手机号 / 昵称 / 单位 / 用户 ID"
            />
            <button
              type="submit"
              className="rounded-lg bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground hover:bg-[var(--accent-hover)]"
            >
              搜索
            </button>
            {q ? (
              <button
                type="button"
                className="rounded-lg bg-muted px-3 py-2 text-sm text-foreground hover:bg-accent"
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

          {error ? <p className="mb-3 text-sm text-rose-600 dark:text-rose-400">{error}</p> : null}
          <p className="mb-3 text-xs text-muted-foreground">
            共 {total} 位客户{q ? ` · 关键词「${q}」` : ""}
            {loading ? " · 加载中…" : ""}
          </p>

          <div className="overflow-x-auto rounded-lg border bg-card shadow-sm">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-muted/50 text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">客户</th>
                  <th className="px-4 py-2.5 font-medium">手机号</th>
                  <th className="px-4 py-2.5 font-medium">单位</th>
                  <th className="px-4 py-2.5 font-medium">可用积分</th>
                  <th className="px-4 py-2.5 font-medium">任务/订单</th>
                  <th className="px-4 py-2.5 font-medium">注册时间</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-t border-border hover:bg-accent/40">
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/ops/customers/${u.id}`}
                        className="font-medium text-foreground hover:underline"
                      >
                        {u.nickname || u.contactName || "—"}
                      </Link>
                      <div className="text-[11px] text-muted-foreground">{u.id}</div>
                    </td>
                    <td className="px-4 py-2.5">{u.phone}</td>
                    <td className="px-4 py-2.5">{u.orgName || "—"}</td>
                    <td className="px-4 py-2.5">
                      {u.wallet ? creditsFromFen(u.wallet.availableFen) : "—"}
                      {u.wallet && u.wallet.frozenFen > 0 ? (
                        <span className="ml-1 text-xs text-muted-foreground">
                          （冻 {creditsFromFen(u.wallet.frozenFen)}）
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">
                      任务 {u._count.jobs} · 支付 {u._count.payments} · 充值 {u._count.rechargeOrders}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">
                      {new Date(u.createdAt).toLocaleString("zh-CN")}
                    </td>
                  </tr>
                ))}
                {!loading && users.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                      无匹配客户
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
