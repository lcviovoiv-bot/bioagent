"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageNav } from "@/components/page-nav";
import { OpsNav } from "@/components/ops/ops-nav";
import { creditsFromFen } from "@/lib/money";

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
  recentJobs: {
    id: string;
    pipelineId: string;
    status: string;
    createdAt: string;
  }[];
};

const LEDGER_KIND: Record<string, string> = {
  recharge: "充值",
  freeze: "冻结",
  settle: "结算",
  forfeit: "熔断",
  ops_adjust: "运维调整",
};

export default function OpsCustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [authed, setAuthed] = useState(false);
  const [admin, setAdmin] = useState("");
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [orderKind, setOrderKind] = useState<"all" | "payment" | "recharge" | "bill">("all");
  const [orderStatus, setOrderStatus] = useState("");
  const [adjustCredits, setAdjustCredits] = useState("");
  const [adjustNote, setAdjustNote] = useState("");
  const [adjusting, setAdjusting] = useState(false);

  const load = useCallback(async () => {
    setError("");
    const res = await fetch(`/api/ops/customers/${id}`);
    const json = await res.json();
    if (res.status === 401 || res.status === 403) {
      setAuthed(false);
      setError(json.error || "需要管理员会话");
      return;
    }
    if (!res.ok) {
      setError(json.error || "加载失败");
      return;
    }
    setAuthed(true);
    setAdmin(json.admin || "");
    setData(json as Detail);
  }, [id]);

  const loadOrders = useCallback(async () => {
    if (!authed) return;
    const params = new URLSearchParams({ kind: orderKind });
    if (orderStatus.trim()) params.set("status", orderStatus.trim());
    const res = await fetch(`/api/ops/customers/${id}/orders?${params.toString()}`);
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || "订单加载失败");
      return;
    }
    setData((cur) =>
      cur
        ? {
            ...cur,
            payments: json.payments || [],
            rechargeOrders: json.rechargeOrders || [],
            bills: json.bills || [],
          }
        : cur,
    );
  }, [authed, id, orderKind, orderStatus]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  async function submitAdjust(e: React.FormEvent) {
    e.preventDefault();
    setMessage("");
    setError("");
    const credits = Number(adjustCredits);
    if (!Number.isFinite(credits) || credits === 0) {
      setError("调整积分须为非零数字");
      return;
    }
    if (!adjustNote.trim()) {
      setError("须填写调整备注");
      return;
    }
    setAdjusting(true);
    const res = await fetch(`/api/ops/customers/${id}/wallet`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credits, note: adjustNote.trim() }),
    });
    const json = await res.json();
    setAdjusting(false);
    if (!res.ok) {
      setError(json.error || "调整失败");
      return;
    }
    setMessage(`已调整 ${credits > 0 ? "+" : ""}${credits.toFixed(2)} 积分`);
    setAdjustCredits("");
    setAdjustNote("");
    await load();
  }

  const u = data?.user;

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <PageNav />
      <h1 className="mt-4 text-2xl font-semibold">客户详情</h1>
      <OpsNav active="customers" />
      <p className="mt-2 text-xs">
        <Link href="/ops/customers" className="text-sky-700 hover:underline dark:text-sky-400">
          ← 返回客户列表
        </Link>
      </p>

      {!authed || !u ? (
        <p className="mt-6 text-sm text-rose-600">
          {error || "未登录或客户不存在"}。请先{" "}
          <Link href="/ops" className="underline">
            运维台登录
          </Link>
          。
        </p>
      ) : (
        <>
          <p className="mt-2 text-xs text-muted-foreground">已登录 {admin}</p>
          {error ? <p className="mt-3 text-sm text-rose-600">{error}</p> : null}
          {message ? <p className="mt-3 text-sm text-emerald-600">{message}</p> : null}

          <section className="mt-4 rounded-xl border border-border bg-card p-4">
            <h2 className="text-sm font-medium text-muted-foreground">客户信息</h2>
            <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">昵称</dt>
                <dd>{u.nickname || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">联系人</dt>
                <dd>{u.contactName || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">手机号</dt>
                <dd>{u.phone}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">用户 ID</dt>
                <dd className="break-all text-xs">{u.id}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">单位</dt>
                <dd>{u.orgName || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">部门</dt>
                <dd>{u.department || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">注册时间</dt>
                <dd>{new Date(u.createdAt).toLocaleString("zh-CN")}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">统计</dt>
                <dd className="text-xs text-muted-foreground">
                  项目 {u._count.projects} · 数据集 {u._count.datasets} · 任务 {u._count.jobs} · 账单{" "}
                  {u._count.bills}
                </dd>
              </div>
            </dl>
          </section>

          <section className="mt-4 rounded-xl border border-border bg-card p-4">
            <h2 className="text-sm font-medium text-muted-foreground">积分钱包</h2>
            <p className="mt-2 text-sm">
              可用 <span className="font-medium">{creditsFromFen(u.wallet?.availableFen ?? 0)}</span>
              {" · "}
              冻结 <span className="font-medium">{creditsFromFen(u.wallet?.frozenFen ?? 0)}</span>
            </p>
            <form onSubmit={submitAdjust} className="mt-3 grid gap-2 md:grid-cols-3">
              <input
                className="rounded-lg border border-input bg-background px-3 py-1.5 text-sm"
                placeholder="调整积分（可负）"
                value={adjustCredits}
                onChange={(e) => setAdjustCredits(e.target.value)}
              />
              <input
                className="rounded-lg border border-input bg-background px-3 py-1.5 text-sm md:col-span-1"
                placeholder="备注（必填，记入审计）"
                value={adjustNote}
                onChange={(e) => setAdjustNote(e.target.value)}
              />
              <button
                type="submit"
                disabled={adjusting}
                className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm text-white disabled:opacity-60"
              >
                {adjusting ? "提交中…" : "调整可用积分"}
              </button>
            </form>
            <p className="mt-1 text-[11px] text-muted-foreground">
              写入 WalletLedger（ops_adjust）与 OpsAudit；不创建充值订单，避免虚增可开票额度。
            </p>
            <ul className="mt-3 max-h-64 space-y-1 overflow-y-auto text-xs">
              {data.ledger.map((l) => (
                <li key={l.id} className="border-t border-border/60 py-1.5 first:border-0">
                  <span className="text-muted-foreground">
                    {new Date(l.createdAt).toLocaleString("zh-CN")}
                  </span>{" "}
                  · {LEDGER_KIND[l.kind] || l.kind}{" "}
                  <span className={l.amountFen >= 0 ? "text-emerald-700" : "text-rose-700"}>
                    {l.amountFen >= 0 ? "+" : ""}
                    {creditsFromFen(l.amountFen)}
                  </span>{" "}
                  → 可用 {creditsFromFen(l.availableAfterFen)} / 冻 {creditsFromFen(l.frozenAfterFen)}
                  {l.note ? <span className="text-muted-foreground"> · {l.note}</span> : null}
                </li>
              ))}
              {data.ledger.length === 0 ? <li className="text-muted-foreground">暂无流水</li> : null}
            </ul>
          </section>

          <section className="mt-4 rounded-xl border border-border bg-card p-4">
            <h2 className="text-sm font-medium text-muted-foreground">订单</h2>
            <div className="mt-2 flex flex-wrap gap-2 text-sm">
              {(
                [
                  ["all", "全部"],
                  ["payment", "支付单"],
                  ["recharge", "充值单"],
                  ["bill", "任务账单"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={
                    orderKind === k
                      ? "rounded-lg bg-sky-600 px-3 py-1 text-xs text-white"
                      : "rounded-lg bg-muted px-3 py-1 text-xs"
                  }
                  onClick={() => setOrderKind(k)}
                >
                  {label}
                </button>
              ))}
              <input
                className="rounded-lg border border-input bg-background px-2 py-1 text-xs"
                placeholder="按状态筛选"
                value={orderStatus}
                onChange={(e) => setOrderStatus(e.target.value)}
              />
            </div>

            {(orderKind === "all" || orderKind === "payment") && (
              <div className="mt-3">
                <h3 className="text-xs text-muted-foreground">支付单 PaymentOrder</h3>
                <ul className="mt-1 space-y-1 text-xs">
                  {data.payments.map((p) => (
                    <li key={p.id} className="border-t border-border/60 py-1.5 first:border-0">
                      {p.id} · {p.channel}/{p.instrument} · {creditsFromFen(p.amountFen)} · {p.status}
                      {" · "}
                      {new Date(p.createdAt).toLocaleString("zh-CN")}
                      {p.note ? ` · ${p.note}` : ""}
                    </li>
                  ))}
                  {data.payments.length === 0 ? <li className="text-muted-foreground">无</li> : null}
                </ul>
              </div>
            )}

            {(orderKind === "all" || orderKind === "recharge") && (
              <div className="mt-3">
                <h3 className="text-xs text-muted-foreground">充值单 RechargeOrder</h3>
                <ul className="mt-1 space-y-1 text-xs">
                  {data.rechargeOrders.map((r) => (
                    <li key={r.id} className="border-t border-border/60 py-1.5 first:border-0">
                      {r.id} · {creditsFromFen(r.amountFen)} · {r.status}
                      {" · "}
                      {new Date(r.createdAt).toLocaleString("zh-CN")}
                      {r.note ? ` · ${r.note}` : ""}
                    </li>
                  ))}
                  {data.rechargeOrders.length === 0 ? <li className="text-muted-foreground">无</li> : null}
                </ul>
              </div>
            )}

            {(orderKind === "all" || orderKind === "bill") && (
              <div className="mt-3">
                <h3 className="text-xs text-muted-foreground">任务账单 TaskBill</h3>
                <ul className="mt-1 space-y-1 text-xs">
                  {data.bills.map((b) => (
                    <li key={b.id} className="border-t border-border/60 py-1.5 first:border-0">
                      {b.job?.pipelineId || b.jobId} · {b.status} · 预估 {creditsFromFen(b.estimateFen)} ·
                      实扣 {creditsFromFen(b.actualFen)} · 冻 {creditsFromFen(b.frozenFen)}
                      {" · "}
                      {new Date(b.createdAt).toLocaleString("zh-CN")}
                    </li>
                  ))}
                  {data.bills.length === 0 ? <li className="text-muted-foreground">无</li> : null}
                </ul>
              </div>
            )}
          </section>

          <section className="mt-4 rounded-xl border border-border bg-card p-4">
            <h2 className="text-sm font-medium text-muted-foreground">最近任务</h2>
            <ul className="mt-2 space-y-1 text-xs">
              {data.recentJobs.map((j) => (
                <li key={j.id}>
                  {j.pipelineId} · {j.status} · {new Date(j.createdAt).toLocaleString("zh-CN")}
                </li>
              ))}
              {data.recentJobs.length === 0 ? <li className="text-muted-foreground">暂无任务</li> : null}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
