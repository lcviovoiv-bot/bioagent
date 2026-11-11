"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, RefreshCw } from "lucide-react";
import { adminFetch, readJson } from "@/lib/admin/client";
import { creditsFromFen } from "@/lib/money";
import {
  AdminCard,
  AdminPageHeader,
  BTN_GHOST,
  EmptyRow,
  Notice,
  Pill,
  TABLE,
  TABLE_WRAP,
  TD,
  TH,
  THEAD,
  formatDateTime,
} from "@/components/admin/ui";

/**
 * B6-9 内部原始用量视图（DEV_RAW_TOKEN_USAGE）。
 *
 * 仅 super 管理员可见，且默认关闭。服务端 `GET /api/ops/biomni/token-usage`
 * 才是权限边界；本页面只是展示层：开关关闭时接口返回 404，页面显示“未启用”，
 * 不把任何数据写进客户端缓存。
 */

type UsageRow = {
  eventId: string;
  runId: string;
  recordedAt: string;
  status: string | null;
  userId: string | null;
  projectId: string | null;
  usageUnavailable: string | null;
  model: string | null;
  llmCalls: number | null;
  committedCostMicrofen: number | null;
  reservedCostMicrofen: number | null;
  runClosed: boolean | null;
  reconciliationReady: boolean | null;
  bill: { id: string; status: string; tokenFen: number; computeFen: number; actualFen: number } | null;
};

type UsagePayload = {
  generatedAt?: string;
  feature?: string;
  admin?: string;
  take?: number;
  maxTake?: number;
  rawTokenCounts?: { status: string; source: string | null; reason: string };
  rows?: UsageRow[];
  totals?: {
    rows: number;
    llmCalls: number;
    committedCostMicrofen: number;
    tokenFen: number;
    unavailableRows: number;
  };
  error?: string;
};

function microfenToCredits(microfen: number | null): string {
  return microfen === null ? "—" : creditsFromFen(Math.ceil(microfen / 1_000));
}

export default function AdminTokenUsagePage() {
  const [take, setTake] = useState(20);
  const [data, setData] = useState<UsagePayload | null>(null);
  const [disabled, setDisabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (limit: number) => {
    setLoading(true);
    setError("");
    try {
      const response = await adminFetch(`/api/ops/biomni/token-usage?take=${limit}`);
      const body = await readJson<UsagePayload>(response);
      if (response.status === 404) {
        setDisabled(true);
        setData(null);
        return;
      }
      setDisabled(false);
      if (!response.ok) {
        setError(body.error ?? "用量视图加载失败。");
        setData(null);
        return;
      }
      setData(body);
    } catch {
      setError("暂时无法连接用量服务。");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(take);
  }, [load, take]);

  const totals = data?.totals;

  return (
    <>
      <AdminPageHeader
        eyebrow="Models"
        title="原始用量（内部）"
        description="仅内部账号可见的调试视图：读取已持久化的模型账本用量快照与 token 计费行。开关 DEV_RAW_TOKEN_USAGE 默认关闭；未开启时本入口不返回任何数据。"
        actions={
          <button type="button" className={BTN_GHOST} onClick={() => void load(take)} disabled={loading}>
            <RefreshCw size={13} className={loading ? "animate-spin" : undefined} />
            刷新
          </button>
        }
      />

      {disabled ? (
        <Notice>
          视图未启用。需要运维在服务端设置 <code className="font-mono">DEV_RAW_TOKEN_USAGE=1</code>
          （或 <code className="font-mono">NEXT_PUBLIC_ENABLE_DEV_RAW_TOKEN_USAGE=1</code>）后才能读取。
        </Notice>
      ) : error ? (
        <Notice kind="error">{error}</Notice>
      ) : null}

      {!disabled && data ? (
        <>
          {data.rawTokenCounts ? (
            <Notice className="mb-4">
              raw token 计数：{data.rawTokenCounts.status === "unavailable" ? "不可用" : data.rawTokenCounts.status}。
              {data.rawTokenCounts.reason ? ` ${data.rawTokenCounts.reason}。` : ""}
              本页只展示已经持久化的调用次数 / microfen 成本 / tokenFen，不做估算。
            </Notice>
          ) : null}

          <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: "行数", value: totals ? String(totals.rows) : "—" },
              { label: "模型调用次数", value: totals ? String(totals.llmCalls) : "—" },
              { label: "账本成本（积分）", value: microfenToCredits(totals?.committedCostMicrofen ?? null) },
              { label: "tokenFen（积分）", value: totals ? creditsFromFen(totals.tokenFen) : "—" },
            ].map((card) => (
              <AdminCard key={card.label} className="px-4 py-3">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{card.label}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{card.value}</p>
              </AdminCard>
            ))}
          </div>

          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Activity size={13} />
            <span>
              最近 {data.rows?.length ?? 0} 条（上限 {data.maxTake ?? 50}）
              {totals?.unavailableRows ? `，其中 ${totals.unavailableRows} 条快照不可用` : ""}
            </span>
            <label className="ml-auto inline-flex items-center gap-1.5">
              条数
              <select
                aria-label="读取条数"
                value={take}
                onChange={(event) => setTake(Number(event.target.value))}
                className="h-7 rounded-md border border-input bg-background px-1.5 text-xs outline-none focus-visible:border-ring"
              >
                {[10, 20, 50].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className={TABLE_WRAP}>
            <table className={TABLE}>
              <thead className={THEAD}>
                <tr>
                  <th className={TH}>记录时间</th>
                  <th className={TH}>运行</th>
                  <th className={TH}>模型</th>
                  <th className={TH}>调用</th>
                  <th className={TH}>账本成本</th>
                  <th className={TH}>tokenFen</th>
                  <th className={TH}>状态</th>
                </tr>
              </thead>
              <tbody>
                {(data.rows ?? []).map((row) => (
                  <tr key={row.eventId} className="transition-colors hover:bg-accent/40">
                    <td className={`${TD} whitespace-nowrap text-[11px] text-muted-foreground`}>
                      {formatDateTime(row.recordedAt)}
                      <div className="font-mono text-[10px]">{row.eventId}</div>
                    </td>
                    <td className={TD}>
                      <div className="font-mono text-[11px]">{row.runId}</div>
                      <div className="text-[10px] text-muted-foreground">
                        {row.userId ?? "—"} / {row.projectId ?? "—"}
                      </div>
                    </td>
                    <td className={TD}>{row.model ?? "—"}</td>
                    <td className={`${TD} tabular-nums`}>{row.llmCalls ?? "—"}</td>
                    <td className={`${TD} tabular-nums`}>{microfenToCredits(row.committedCostMicrofen)}</td>
                    <td className={`${TD} tabular-nums`}>{row.bill ? creditsFromFen(row.bill.tokenFen) : "—"}</td>
                    <td className={TD}>
                      {row.usageUnavailable ? (
                        <Pill tone="warning">{row.usageUnavailable}</Pill>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {row.status ? <Pill tone="neutral">{row.status}</Pill> : null}
                          {row.runClosed ? <Pill tone="success">已封账</Pill> : <Pill tone="warning">未封账</Pill>}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                {!loading && (data.rows ?? []).length === 0 ? (
                  <EmptyRow colSpan={7}>暂无模型账本用量记录。</EmptyRow>
                ) : null}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </>
  );
}
