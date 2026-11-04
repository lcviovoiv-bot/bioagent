"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Search, Wallet } from "lucide-react";
import { adminFetch, readJson } from "@/lib/admin/client";
import { creditsFromFen } from "@/lib/money";
import { LEDGER_KIND_LABEL, LEDGER_KINDS } from "@/lib/ops/ledger-labels";
import {
  AdminPageHeader,
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyRow,
  Notice,
  SELECT,
  TABLE,
  TABLE_WRAP,
  TD,
  TH,
  THEAD,
  formatDateTime,
} from "@/components/admin/ui";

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

const PAGE_SIZE = 40;

export default function AdminLedgersPage() {
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [kind, setKind] = useState("");
  const [skip, setSkip] = useState(0);
  const [rows, setRows] = useState<LedgerRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (query: string, kindFilter: string, offset: number) => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ take: String(PAGE_SIZE), skip: String(offset) });
    if (query.trim()) params.set("q", query.trim());
    if (kindFilter) params.set("kind", kindFilter);
    try {
      const response = await adminFetch(`/api/ops/ledgers?${params.toString()}`);
      const body = await readJson<{ ledgers?: LedgerRow[]; total?: number; error?: string }>(response);
      if (!response.ok) {
        setError(body.error ?? "积分流水加载失败。");
        setRows([]);
        return;
      }
      setRows(Array.isArray(body.ledgers) ? body.ledgers : []);
      setTotal(typeof body.total === "number" ? body.total : 0);
    } catch {
      setError("暂时无法连接账本服务。");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(q, kind, skip);
  }, [load, q, kind, skip]);

  function search(event: React.FormEvent) {
    event.preventDefault();
    setSkip(0);
    setQ(draft);
  }

  return (
    <>
      <AdminPageHeader
        eyebrow="Finance"
        title="积分流水"
        description="全站积分变动：充值、冻结、结算、熔断与运维调整。余额列是该笔变动后的快照，可用于对账；客户详情页展示单个客户的完整流水。"
      />

      <form onSubmit={search} className="mb-4 flex flex-wrap items-center gap-2">
        <label className="flex h-9 min-w-[240px] flex-1 items-center gap-2 rounded-lg border border-input bg-background px-3 text-muted-foreground focus-within:border-ring">
          <Search size={14} className="shrink-0" />
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="搜索手机号 / 昵称 / 备注 / 流水 ID"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </label>
        <select
          aria-label="按类型筛选"
          value={kind}
          onChange={(event) => {
            setKind(event.target.value);
            setSkip(0);
          }}
          className={SELECT}
        >
          <option value="">全部类型</option>
          {LEDGER_KINDS.map((value) => (
            <option key={value} value={value}>
              {LEDGER_KIND_LABEL[value] || value}
            </option>
          ))}
        </select>
        <button type="submit" className={BTN_PRIMARY}>查询</button>
        {q || kind ? (
          <button
            type="button"
            className={BTN_GHOST}
            onClick={() => {
              setDraft("");
              setQ("");
              setKind("");
              setSkip(0);
            }}
          >
            清除
          </button>
        ) : null}
        <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <Wallet size={13} />
          共 {total} 条{loading ? " · 加载中…" : ""}
        </span>
      </form>

      {error ? <Notice kind="error" className="mb-4">{error}</Notice> : null}

      <div className={TABLE_WRAP}>
        <table className={TABLE}>
          <thead className={THEAD}>
            <tr>
              <th className={TH}>时间</th>
              <th className={TH}>客户</th>
              <th className={TH}>类型</th>
              <th className={TH}>变动</th>
              <th className={TH}>变动后</th>
              <th className={TH}>备注</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((entry) => (
              <tr key={entry.id} className="transition-colors hover:bg-accent/40">
                <td className={`${TD} whitespace-nowrap text-[11px] text-muted-foreground`}>
                  {formatDateTime(entry.createdAt)}
                  <div className="font-mono text-[10px]">{entry.id}</div>
                </td>
                <td className={TD}>
                  {entry.user ? (
                    <>
                      <Link
                        href={`/admin/customers/${encodeURIComponent(entry.user.id)}`}
                        className="font-medium text-foreground underline-offset-2 hover:underline"
                      >
                        {entry.user.nickname || "—"}
                      </Link>
                      <div className="text-[10px] text-muted-foreground">{entry.user.phone}</div>
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td className={TD}>{LEDGER_KIND_LABEL[entry.kind] || entry.kind}</td>
                <td className={TD}>
                  <span className={entry.amountFen >= 0 ? "tabular-nums text-primary" : "tabular-nums text-destructive"}>
                    {entry.amountFen >= 0 ? "+" : ""}
                    {creditsFromFen(entry.amountFen)}
                  </span>
                </td>
                <td className={`${TD} whitespace-nowrap text-[11px] text-muted-foreground tabular-nums`}>
                  可用 {creditsFromFen(entry.availableAfterFen)}
                  <div>冻 {creditsFromFen(entry.frozenAfterFen)}</div>
                </td>
                <td className={`${TD} text-[11px] text-muted-foreground`}>
                  {entry.note || "—"}
                  {entry.billId ? <div>账单 {entry.billId}</div> : null}
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 ? (
              <EmptyRow colSpan={6}>{q || kind ? "没有符合条件的流水。" : "暂无流水。"}</EmptyRow>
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
