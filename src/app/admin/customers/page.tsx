"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Search, Users } from "lucide-react";
import {
  AdminPageHeader,
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyRow,
  Notice,
  TABLE,
  TABLE_WRAP,
  TD,
  TH,
  THEAD,
  formatDateTime,
} from "@/components/admin/ui";
import { adminFetch, readJson } from "@/lib/admin/client";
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

const PAGE_SIZE = 30;

export default function AdminCustomersPage() {
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [skip, setSkip] = useState(0);
  const [rows, setRows] = useState<CustomerRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (query: string, offset: number) => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ take: String(PAGE_SIZE), skip: String(offset) });
    if (query.trim()) params.set("q", query.trim());
    try {
      const response = await adminFetch(`/api/ops/customers?${params.toString()}`);
      const body = await readJson<{ users?: CustomerRow[]; total?: number; error?: string }>(response);
      if (!response.ok) {
        setError(body.error ?? "客户列表加载失败。");
        setRows([]);
        return;
      }
      setRows(Array.isArray(body.users) ? body.users : []);
      setTotal(typeof body.total === "number" ? body.total : 0);
    } catch {
      setError("暂时无法连接客户服务。");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(q, skip);
  }, [load, q, skip]);

  function search(event: React.FormEvent) {
    event.preventDefault();
    setSkip(0);
    setQ(draft);
  }

  return (
    <>
      <AdminPageHeader
        eyebrow="Customers"
        title="客户管理"
        description="全站客户档案、积分钱包、订单与任务。用户列表、客户服务与工单上下文都从这里进入，不再区分“用户管理”和“客户管理”两个入口。"
        actions={
          <Link href="/admin/ledgers" className={BTN_GHOST}>
            全站积分流水 →
          </Link>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <form onSubmit={search} className="flex min-w-[280px] flex-1 items-center gap-2">
          <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-input bg-background px-3 text-muted-foreground focus-within:border-ring">
            <Search size={14} className="shrink-0" />
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="搜索手机号 / 昵称 / 单位 / 联系人 / 用户 ID"
              className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
          </label>
          <button type="submit" className={BTN_PRIMARY}>
            搜索
          </button>
          {q ? (
            <button
              type="button"
              className={BTN_GHOST}
              onClick={() => {
                setDraft("");
                setQ("");
                setSkip(0);
              }}
            >
              清除
            </button>
          ) : null}
        </form>
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <Users size={13} />
          共 {total} 位客户
          {loading ? " · 加载中…" : ""}
        </span>
      </div>

      {error ? <Notice kind="error" className="mb-4">{error}</Notice> : null}

      <div className={TABLE_WRAP}>
        <table className={TABLE}>
          <thead className={THEAD}>
            <tr>
              <th className={TH}>客户</th>
              <th className={TH}>手机号</th>
              <th className={TH}>单位</th>
              <th className={TH}>可用积分</th>
              <th className={TH}>任务 / 支付 / 充值</th>
              <th className={TH}>注册时间</th>
              <th className={TH} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="transition-colors hover:bg-accent/40">
                <td className={TD}>
                  <Link
                    href={`/admin/customers/${encodeURIComponent(row.id)}`}
                    className="font-medium text-foreground underline-offset-2 hover:underline"
                  >
                    {row.nickname || row.contactName || "—"}
                  </Link>
                  <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">{row.id}</div>
                </td>
                <td className={TD}>{row.phone}</td>
                <td className={TD}>{row.orgName || "—"}</td>
                <td className={TD}>
                  <span className="tabular-nums">{row.wallet ? creditsFromFen(row.wallet.availableFen) : "—"}</span>
                  {row.wallet && row.wallet.frozenFen > 0 ? (
                    <span className="ml-1 text-[10px] text-muted-foreground">
                      冻 {creditsFromFen(row.wallet.frozenFen)}
                    </span>
                  ) : null}
                </td>
                <td className={`${TD} text-[11px] text-muted-foreground tabular-nums`}>
                  {row._count.jobs} / {row._count.payments} / {row._count.rechargeOrders}
                </td>
                <td className={`${TD} whitespace-nowrap text-[11px] text-muted-foreground`}>
                  {formatDateTime(row.createdAt)}
                </td>
                <td className={`${TD} text-right`}>
                  <Link
                    href={`/admin/customers/${encodeURIComponent(row.id)}`}
                    className="whitespace-nowrap text-[11px] text-primary hover:underline"
                  >
                    客户详情
                  </Link>
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 ? (
              <EmptyRow colSpan={7}>{q ? "没有匹配的客户，试试其他关键词。" : "暂无客户记录。"}</EmptyRow>
            ) : null}
          </tbody>
        </table>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-2.5 text-[10px] text-muted-foreground">
          <span>
            {total === 0 ? "0" : `${skip + 1}–${Math.min(skip + rows.length, total)}`} / {total}
          </span>
          <div className="flex items-center gap-1">
            <button
              aria-label="上一页"
              disabled={skip === 0 || loading}
              onClick={() => setSkip(Math.max(0, skip - PAGE_SIZE))}
              className={`${BTN_GHOST} h-7 w-7 p-0`}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              aria-label="下一页"
              disabled={skip + PAGE_SIZE >= total || loading}
              onClick={() => setSkip(skip + PAGE_SIZE)}
              className={`${BTN_GHOST} h-7 w-7 p-0`}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

    </>
  );
}
