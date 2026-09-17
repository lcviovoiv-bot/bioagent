"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { OpsPageHeader } from "@/components/ops/ops-shell";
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
        <p className="text-sm text-rose-600">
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
              className="min-w-[240px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm outline-none placeholder:text-slate-400 focus:border-slate-400 focus:bg-white"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="搜索手机号 / 昵称 / 单位 / 用户 ID"
            />
            <button
              type="submit"
              className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
            >
              搜索
            </button>
            {q ? (
              <button
                type="button"
                className="rounded-xl bg-slate-100 px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-200"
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

          {error ? <p className="mb-3 text-sm text-rose-600">{error}</p> : null}
          <p className="mb-3 text-xs text-slate-500">
            共 {total} 位客户{q ? ` · 关键词「${q}」` : ""}
            {loading ? " · 加载中…" : ""}
          </p>

          <div className="overflow-x-auto rounded-2xl border border-slate-200">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">客户</th>
                  <th className="px-4 py-3 font-medium">手机号</th>
                  <th className="px-4 py-3 font-medium">单位</th>
                  <th className="px-4 py-3 font-medium">可用积分</th>
                  <th className="px-4 py-3 font-medium">任务/订单</th>
                  <th className="px-4 py-3 font-medium">注册时间</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-t border-slate-100 hover:bg-slate-50/80">
                    <td className="px-4 py-3">
                      <Link
                        href={`/ops/customers/${u.id}`}
                        className="font-medium text-slate-900 hover:underline"
                      >
                        {u.nickname || u.contactName || "—"}
                      </Link>
                      <div className="text-[11px] text-slate-400">{u.id}</div>
                    </td>
                    <td className="px-4 py-3">{u.phone}</td>
                    <td className="px-4 py-3">{u.orgName || "—"}</td>
                    <td className="px-4 py-3">
                      {u.wallet ? creditsFromFen(u.wallet.availableFen) : "—"}
                      {u.wallet && u.wallet.frozenFen > 0 ? (
                        <span className="ml-1 text-xs text-slate-400">
                          （冻 {creditsFromFen(u.wallet.frozenFen)}）
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      任务 {u._count.jobs} · 支付 {u._count.payments} · 充值 {u._count.rechargeOrders}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {new Date(u.createdAt).toLocaleString("zh-CN")}
                    </td>
                  </tr>
                ))}
                {!loading && users.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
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
