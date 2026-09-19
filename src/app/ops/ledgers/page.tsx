"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { OpsPageHeader } from "@/components/ops/ops-shell";
import { creditsFromFen } from "@/lib/money";
import { LEDGER_KIND_LABEL, LEDGER_KINDS } from "@/lib/ops/ledger-labels";

type LedgerRow = {
  id: string;
  kind: string;
  amountFen: number;
  availableAfterFen: number;
  frozenAfterFen: number;
  note: string;
  billId: string | null;
  createdAt: string;
  user?: { id: string; phone: string; nickname: string; orgName: string };
};

const KIND_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "全部类型" },
  ...LEDGER_KINDS.map((k) => ({ value: k, label: LEDGER_KIND_LABEL[k] || k })),
];

export default function OpsLedgersPage() {
  const [authed, setAuthed] = useState(false);
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [kind, setKind] = useState("");
  const [ledgers, setLedgers] = useState<LedgerRow[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (query: string, kindFilter: string) => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (kindFilter) params.set("kind", kindFilter);
    const res = await fetch(`/api/ops/ledgers?${params.toString()}`);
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
    setLedgers(json.ledgers || []);
    setTotal(json.total || 0);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load("", "");
  }, [load]);

  function search(e: React.FormEvent) {
    e.preventDefault();
    setQ(draft);
    void load(draft, kind);
  }

  return (
    <>
      <OpsPageHeader
        title="钱包流水"
        description="全站积分流水：充值、冻结、结算、熔断与运维调整。"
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
              placeholder="搜索手机号 / 昵称 / 备注 / 流水 ID"
            />
            <select
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm outline-none focus:border-slate-400 focus:bg-white"
              value={kind}
              onChange={(e) => {
                setKind(e.target.value);
                void load(q || draft, e.target.value);
              }}
            >
              {KIND_FILTERS.map((k) => (
                <option key={k.value || "all"} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
            >
              搜索
            </button>
            {q || kind ? (
              <button
                type="button"
                className="rounded-xl bg-slate-100 px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-200"
                onClick={() => {
                  setDraft("");
                  setQ("");
                  setKind("");
                  void load("", "");
                }}
              >
                清除
              </button>
            ) : null}
          </form>

          {error ? <p className="mb-3 text-sm text-rose-600">{error}</p> : null}
          <p className="mb-3 text-xs text-slate-500">
            共 {total} 条流水{q ? ` · 关键词「${q}」` : ""}
            {kind ? ` · ${LEDGER_KIND_LABEL[kind] || kind}` : ""}
            {loading ? " · 加载中…" : ""}
          </p>

          <div className="overflow-x-auto rounded-2xl border border-slate-200">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">时间</th>
                  <th className="px-4 py-3 font-medium">客户</th>
                  <th className="px-4 py-3 font-medium">类型</th>
                  <th className="px-4 py-3 font-medium">变动</th>
                  <th className="px-4 py-3 font-medium">变动后</th>
                  <th className="px-4 py-3 font-medium">备注</th>
                </tr>
              </thead>
              <tbody>
                {ledgers.map((l) => (
                  <tr key={l.id} className="border-t border-slate-100 hover:bg-slate-50/80">
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {new Date(l.createdAt).toLocaleString("zh-CN")}
                      <div className="text-[11px] text-slate-400">{l.id}</div>
                    </td>
                    <td className="px-4 py-3">
                      {l.user ? (
                        <>
                          <Link
                            href={`/ops/customers/${l.user.id}`}
                            className="font-medium text-slate-900 hover:underline"
                          >
                            {l.user.nickname || "—"}
                          </Link>
                          <div className="text-[11px] text-slate-400">{l.user.phone}</div>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-4 py-3">{LEDGER_KIND_LABEL[l.kind] || l.kind}</td>
                    <td className="px-4 py-3">
                      <span className={l.amountFen >= 0 ? "text-emerald-700" : "text-rose-700"}>
                        {l.amountFen >= 0 ? "+" : ""}
                        {creditsFromFen(l.amountFen)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      可用 {creditsFromFen(l.availableAfterFen)} · 冻{" "}
                      {creditsFromFen(l.frozenAfterFen)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {l.note || "—"}
                      {l.billId ? (
                        <div className="text-[11px] text-slate-400">账单 {l.billId}</div>
                      ) : null}
                    </td>
                  </tr>
                ))}
                {!loading && ledgers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      暂无流水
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
