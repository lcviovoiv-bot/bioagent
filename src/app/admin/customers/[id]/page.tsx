"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Wallet } from "lucide-react";
import { adminFetch, readJson } from "@/lib/admin/client";
import { creditsFromFen } from "@/lib/money";
import {
  AdminCard,
  AdminPageHeader,
  BTN_GHOST,
  BTN_PRIMARY,
  Kv,
  KvGrid,
  INPUT,
  Notice,
  Pill,
  TABLE,
  TD,
  TH,
  THEAD,
  formatDateTime,
} from "@/components/admin/ui";

type Detail = {
  user: {
    id: string;
    phone: string;
    nickname: string;
    orgName: string;
    department: string;
    contactName: string;
    createdAt: string;
    wallet: { availableFen: number; frozenFen: number; updatedAt: string } | null;
    _count: {
      jobs: number;
      payments: number;
      rechargeOrders: number;
      bills: number;
      projects: number;
      datasets: number;
    };
  };
  ledger: {
    id: string;
    kind: string;
    amountFen: number;
    availableAfterFen: number;
    frozenAfterFen: number;
    note: string;
    createdAt: string;
  }[];
  payments: {
    id: string;
    channel: string;
    instrument: string;
    amountFen: number;
    status: string;
    note: string;
    paidAt: string | null;
    createdAt: string;
  }[];
  rechargeOrders: {
    id: string;
    amountFen: number;
    status: string;
    note: string;
    paidAt: string | null;
    createdAt: string;
  }[];
  bills: {
    id: string;
    jobId: string;
    estimateFen: number;
    frozenFen: number;
    computeFen: number;
    tokenFen: number;
    actualFen: number;
    status: string;
    createdAt: string;
    job?: { id: string; pipelineId: string; status: string };
  }[];
  recentJobs: { id: string; pipelineId: string; status: string; createdAt: string }[];
};

const LEDGER_KIND: Record<string, string> = {
  recharge: "充值",
  freeze: "冻结",
  settle: "结算",
  forfeit: "熔断",
  ops_adjust: "运维调整",
};

const ORDER_TABS = [
  { value: "all", label: "全部" },
  { value: "payment", label: "支付单" },
  { value: "recharge", label: "充值单" },
  { value: "bill", label: "任务账单" },
] as const;

export default function AdminCustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [orderKind, setOrderKind] = useState<(typeof ORDER_TABS)[number]["value"]>("all");
  const [orderStatus, setOrderStatus] = useState("");
  const [adjustCredits, setAdjustCredits] = useState("");
  const [adjustNote, setAdjustNote] = useState("");
  const [adjusting, setAdjusting] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await adminFetch(`/api/ops/customers/${encodeURIComponent(id)}`);
      const body = await readJson<Detail & { error?: string }>(response);
      if (!response.ok) {
        setError(body.error ?? "客户资料加载失败。");
        return;
      }
      setData(body);
    } catch {
      setError("暂时无法连接客户服务。");
    }
  }, [id]);

  const loadOrders = useCallback(async () => {
    const params = new URLSearchParams({ kind: orderKind });
    if (orderStatus.trim()) params.set("status", orderStatus.trim());
    try {
      const response = await adminFetch(`/api/ops/customers/${encodeURIComponent(id)}/orders?${params}`);
      const body = await readJson<{ payments?: Detail["payments"]; rechargeOrders?: Detail["rechargeOrders"]; bills?: Detail["bills"] }>(response);
      if (!response.ok) return;
      setData((current) =>
        current
          ? {
              ...current,
              payments: body.payments ?? [],
              rechargeOrders: body.rechargeOrders ?? [],
              bills: body.bills ?? [],
            }
          : current,
      );
    } catch {
      /* 订单区加载失败不影响资料区；下次切换筛选会重试。 */
    }
  }, [id, orderKind, orderStatus]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  async function submitAdjust(event: React.FormEvent) {
    event.preventDefault();
    setMessage("");
    setError("");
    const credits = Number(adjustCredits);
    if (!Number.isFinite(credits) || credits === 0) {
      setError("调整积分须为非零数字。");
      return;
    }
    if (!adjustNote.trim()) {
      setError("须填写调整备注（记入审计）。");
      return;
    }
    setAdjusting(true);
    try {
      const response = await adminFetch(`/api/ops/customers/${encodeURIComponent(id)}/wallet`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credits, note: adjustNote.trim() }),
      });
      const body = await readJson<{ error?: string }>(response);
      if (!response.ok) {
        setError(body.error ?? "调整失败。");
        return;
      }
      setMessage(`已调整 ${credits > 0 ? "+" : ""}${credits.toFixed(2)} 积分`);
      setAdjustCredits("");
      setAdjustNote("");
      await load();
    } catch {
      setError("暂时无法提交调整。");
    } finally {
      setAdjusting(false);
    }
  }

  const user = data?.user;

  return (
    <>
      <AdminPageHeader
        eyebrow="Customers"
        title={user ? user.nickname || user.contactName || user.phone : "客户详情"}
        description={
          user
            ? `${user.phone}${user.orgName ? ` · ${user.orgName}` : ""}${user.department ? ` · ${user.department}` : ""}`
            : "查看客户资料、积分、订单与最近任务。"
        }
        actions={
          <Link href="/admin/customers" className={BTN_GHOST}>
            <ArrowLeft size={13} /> 客户列表
          </Link>
        }
      />

      {error ? <Notice kind="error" className="mb-4">{error}</Notice> : null}
      {message ? <Notice kind="success" className="mb-4">{message}</Notice> : null}
      {!user && !error ? <p className="text-xs text-muted-foreground">加载中…</p> : null}

      {user ? (
        <>
          <AdminCard
            title="客户档案"
            description="资料来自用户表；积分来自钱包，订单与任务来自各自账本。"
            className="mb-4"
          >
            <div className="px-5 py-4">
              <KvGrid>
                <Kv label="联系人">{user.contactName || "—"}</Kv>
                <Kv label="手机号">{user.phone}</Kv>
                <Kv label="单位 / 部门">{user.orgName || "—"}{user.department ? ` · ${user.department}` : ""}</Kv>
                <Kv label="用户 ID"><span className="font-mono text-[11px]">{user.id}</span></Kv>
                <Kv label="注册时间">{formatDateTime(user.createdAt)}</Kv>
                <Kv label="项目 / 数据集">{user._count.projects} / {user._count.datasets}</Kv>
                <Kv label="任务 / 账单">{user._count.jobs} / {user._count.bills}</Kv>
                <Kv label="支付 / 充值">{user._count.payments} / {user._count.rechargeOrders}</Kv>
              </KvGrid>
            </div>
          </AdminCard>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(320px,1fr)]">
            <div className="space-y-4">
              <AdminCard
                title="订单"
                description="支付单、充值单与任务账单来自各自数据表；按状态筛选只影响当前列表。"
              >
                <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-5 py-2.5">
                  {ORDER_TABS.map((tab) => (
                    <button
                      key={tab.value}
                      type="button"
                      onClick={() => setOrderKind(tab.value)}
                      className={
                        orderKind === tab.value
                          ? "rounded-md bg-primary px-2.5 py-1 text-[11px] text-primary-foreground"
                          : "rounded-md px-2.5 py-1 text-[11px] text-muted-foreground hover:bg-accent"
                      }
                    >
                      {tab.label}
                    </button>
                  ))}
                  <input
                    value={orderStatus}
                    onChange={(event) => setOrderStatus(event.target.value)}
                    placeholder="按状态筛选"
                    className="ml-auto h-7 w-32 rounded-lg border border-input bg-background px-2.5 text-[11px] outline-none focus-visible:border-ring"
                  />
                </div>
                <div className="divide-y divide-border/60">
                  {orderKind !== "recharge" && orderKind !== "bill" ? (
                    <OrderGroup title={`支付单 PaymentOrder · ${data.payments.length}`}>
                      {data.payments.map((payment) => (
                        <OrderRow
                          key={payment.id}
                          id={payment.id}
                          amount={creditsFromFen(payment.amountFen)}
                          status={payment.status}
                          meta={`${payment.channel}/${payment.instrument} · ${formatDateTime(payment.createdAt)}`}
                          note={payment.note}
                        />
                      ))}
                    </OrderGroup>
                  ) : null}
                  {orderKind !== "payment" && orderKind !== "bill" ? (
                    <OrderGroup title={`充值单 RechargeOrder · ${data.rechargeOrders.length}`}>
                      {data.rechargeOrders.map((order) => (
                        <OrderRow
                          key={order.id}
                          id={order.id}
                          amount={creditsFromFen(order.amountFen)}
                          status={order.status}
                          meta={`${formatDateTime(order.createdAt)}${order.paidAt ? ` · 支付于 ${formatDateTime(order.paidAt)}` : ""}`}
                          note={order.note}
                        />
                      ))}
                    </OrderGroup>
                  ) : null}
                  {orderKind !== "payment" && orderKind !== "recharge" ? (
                    <OrderGroup title={`任务账单 TaskBill · ${data.bills.length}`}>
                      {data.bills.map((bill) => (
                        <OrderRow
                          key={bill.id}
                          id={bill.job?.pipelineId || bill.jobId}
                          amount={`预估 ${creditsFromFen(bill.estimateFen)} · 实扣 ${creditsFromFen(bill.actualFen)}`}
                          status={bill.status}
                          meta={`冻结 ${creditsFromFen(bill.frozenFen)} · ${formatDateTime(bill.createdAt)}`}
                          note=""
                        />
                      ))}
                    </OrderGroup>
                  ) : null}
                </div>
              </AdminCard>

              <AdminCard title="最近任务" description="最近 20 条任务，按创建时间倒序。">
                <table className={TABLE}>
                  <thead className={THEAD}>
                    <tr>
                      <th className={TH}>流水线</th>
                      <th className={TH}>状态</th>
                      <th className={TH}>创建时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentJobs.map((job) => (
                      <tr key={job.id}>
                        <td className={TD}>
                          <div className="font-medium">{job.pipelineId}</div>
                          <div className="font-mono text-[10px] text-muted-foreground">{job.id}</div>
                        </td>
                        <td className={TD}><Pill>{job.status}</Pill></td>
                        <td className={`${TD} whitespace-nowrap text-[11px] text-muted-foreground`}>
                          {formatDateTime(job.createdAt)}
                        </td>
                      </tr>
                    ))}
                    {data.recentJobs.length === 0 ? (
                      <tr><td colSpan={3} className={TD}>暂无任务</td></tr>
                    ) : null}
                  </tbody>
                </table>
              </AdminCard>
            </div>

            <div className="space-y-4">
              <AdminCard title="积分钱包" description="调整写入 WalletLedger（ops_adjust）与 OpsAudit，不创建充值订单。">
                <div className="px-5 py-4">
                  <div className="flex items-end gap-6">
                    <div>
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">可用</p>
                      <p className="mt-1 text-2xl font-semibold tabular-nums">
                        {creditsFromFen(user.wallet?.availableFen ?? 0)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">冻结</p>
                      <p className="mt-1 text-lg font-medium tabular-nums text-muted-foreground">
                        {creditsFromFen(user.wallet?.frozenFen ?? 0)}
                      </p>
                    </div>
                  </div>
                  <form onSubmit={submitAdjust} className="mt-4 space-y-2">
                    <input
                      value={adjustCredits}
                      onChange={(event) => setAdjustCredits(event.target.value)}
                      placeholder="调整积分（可负）"
                      inputMode="decimal"
                      className={INPUT}
                    />
                    <input
                      value={adjustNote}
                      onChange={(event) => setAdjustNote(event.target.value)}
                      placeholder="备注（必填，记入审计）"
                      className={INPUT}
                    />
                    <button type="submit" disabled={adjusting} className={`${BTN_PRIMARY} w-full`}>
                      <Wallet size={13} />
                      {adjusting ? "提交中…" : "调整可用积分"}
                    </button>
                  </form>
                </div>
              </AdminCard>

              <AdminCard title="积分流水" description="最近 50 条；余额列为该笔变动后的快照。">
                <ul className="max-h-[420px] divide-y divide-border/60 overflow-y-auto">
                  {data.ledger.map((entry) => (
                    <li key={entry.id} className="px-5 py-2.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">{LEDGER_KIND[entry.kind] || entry.kind}</span>
                        <span
                          className={
                            entry.amountFen >= 0
                              ? "tabular-nums text-primary"
                              : "tabular-nums text-destructive"
                          }
                        >
                          {entry.amountFen >= 0 ? "+" : ""}
                          {creditsFromFen(entry.amountFen)}
                        </span>
                      </div>
                      <div className="mt-0.5 text-muted-foreground">
                        {formatDateTime(entry.createdAt)} · 可用 {creditsFromFen(entry.availableAfterFen)} ·
                        冻 {creditsFromFen(entry.frozenAfterFen)}
                      </div>
                      {entry.note ? <div className="mt-0.5 text-muted-foreground">{entry.note}</div> : null}
                    </li>
                  ))}
                  {data.ledger.length === 0 ? (
                    <li className="px-5 py-6 text-center text-[11px] text-muted-foreground">暂无流水</li>
                  ) : null}
                </ul>
              </AdminCard>
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}

function OrderGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="px-5 py-3">
      <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{title}</p>
      <div className="space-y-1">{children}</div>
    </div>
  );
}

function OrderRow({
  id,
  amount,
  status,
  meta,
  note,
}: {
  id: string;
  amount: string;
  status: string;
  meta: string;
  note: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-1 text-[11px]">
      <div className="min-w-0">
        <span className="font-mono text-[10px] text-muted-foreground">{id}</span>
        <span className="ml-2">{amount}</span>
        {note ? <span className="ml-2 text-muted-foreground">· {note}</span> : null}
        <div className="mt-0.5 text-[10px] text-muted-foreground">{meta}</div>
      </div>
      <Pill>{status}</Pill>
    </div>
  );
}
