"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ReceiptText, Search } from "lucide-react";
import { adminFetch, readJson } from "@/lib/admin/client";
import { creditsFromFen } from "@/lib/money";
import {
  INVOICE_STATUS_LABEL,
  INVOICE_STATUSES,
  INVOICE_TYPE_LABEL,
  type InvoiceStatus,
  type InvoiceType,
} from "@/lib/billing/invoice-rules";
import {
  AdminPageHeader,
  BTN_GHOST,
  BTN_PRIMARY,
  INPUT,
  Notice,
  Pill,
  SELECT,
  StatusPill,
  formatDateTime,
} from "@/components/admin/ui";

type InvoiceRequestRow = {
  id: string;
  amountFen: number;
  status: string;
  invoiceType: string;
  titleSnapshot: string;
  taxIdSnapshot: string;
  emailSnapshot: string;
  extraSnapshot: string;
  emailSentAt: string | null;
  emailSentBy: string | null;
  invoiceNumber: string;
  invoiceUrl: string;
  adminNote: string;
  userNote: string;
  createdAt: string;
  user?: { phone: string; nickname: string; orgName: string };
  items: {
    id: string;
    rechargeOrderId: string;
    amountFen: number;
    rechargeOrder: {
      id: string;
      userId: string;
      amountFen: number;
      status: string;
      note: string;
      createdAt: string;
      paidAt: string | null;
    };
    paymentLinkStatus: "verified" | "legacy" | "unverified";
    paymentOrder: {
      id: string;
      channel: string;
      instrument: string;
      paymentMode: string | null;
      providerOrderId: string;
      paidAt: string | null;
    } | null;
  }[];
};

const STATUS_FILTERS = [
  { value: "", label: "全部状态" },
  ...INVOICE_STATUSES.map((status) => ({ value: status, label: INVOICE_STATUS_LABEL[status] })),
];

export default function AdminInvoicesPage() {
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [requests, setRequests] = useState<InvoiceRequestRow[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, { invoiceNumber: string; invoiceUrl: string; adminNote: string }>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async (query: string, statusFilter: string) => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ take: "40" });
    if (query.trim()) params.set("q", query.trim());
    if (statusFilter) params.set("status", statusFilter);
    try {
      const response = await adminFetch(`/api/ops/invoices?${params.toString()}`);
      const body = await readJson<{ requests?: InvoiceRequestRow[]; total?: number; error?: string }>(response);
      if (!response.ok) {
        setError(body.error ?? "开票申请加载失败。");
        setRequests([]);
        return;
      }
      setRequests(Array.isArray(body.requests) ? body.requests : []);
      setTotal(typeof body.total === "number" ? body.total : 0);
    } catch {
      setError("暂时无法连接开票服务。");
      setRequests([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(q, status);
  }, [load, q, status]);

  function search(event: React.FormEvent) {
    event.preventDefault();
    setQ(draft);
  }

  function draftFor(id: string) {
    return drafts[id] || { invoiceNumber: "", invoiceUrl: "", adminNote: "" };
  }

  function patchDraft(id: string, patch: Partial<{ invoiceNumber: string; invoiceUrl: string; adminNote: string }>) {
    setDrafts((current) => ({ ...current, [id]: { ...draftFor(id), ...patch } }));
  }

  async function markEmailSent(id: string) {
    setMessage("");
    setError("");
    setBusyId(id);
    try {
      const response = await adminFetch(`/api/ops/invoices/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "email_sent" }),
      });
      const body = await readJson<{ error?: string }>(response);
      if (!response.ok) {
        setError(body.error ?? "发送记录失败。");
        return;
      }
      setMessage("已记录人工邮件发送。");
      await load(q, status);
    } finally {
      setBusyId(null);
    }
  }

  async function fulfill(id: string, action: "issue" | "reject") {
    setMessage("");
    setError("");
    setBusyId(id);
    try {
      const response = await adminFetch(`/api/ops/invoices/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...draftFor(id) }),
      });
      const body = await readJson<{ error?: string }>(response);
      if (!response.ok) {
        setError(body.error ?? "处理失败。");
        return;
      }
      setMessage(action === "issue" ? "已开具发票。" : "已驳回申请。");
      await load(q, status);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <AdminPageHeader
        eyebrow="Finance"
        title="开票申请"
        description="处理待开票申请。发票号码与链接人工回填，不对接税控 API；只有关联支付订单全部核验通过时才允许标记已开票。"
      />

      <form onSubmit={search} className="mb-4 flex flex-wrap items-center gap-2">
        <label className="flex h-9 min-w-[260px] flex-1 items-center gap-2 rounded-lg border border-input bg-background px-3 text-muted-foreground focus-within:border-ring">
          <Search size={14} className="shrink-0" />
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="搜索手机号 / 邮箱 / 抬头 / 税号 / 充值单 / 发票号"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </label>
        <select
          aria-label="按状态筛选"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          className={SELECT}
        >
          {STATUS_FILTERS.map((option) => (
            <option key={option.value || "all"} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <button type="submit" className={BTN_PRIMARY}>查询</button>
        {q || status ? (
          <button
            type="button"
            className={BTN_GHOST}
            onClick={() => {
              setDraft("");
              setQ("");
              setStatus("");
            }}
          >
            清除
          </button>
        ) : null}
        <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <ReceiptText size={13} />
          共 {total} 条{loading ? " · 加载中…" : ""}
        </span>
      </form>

      {error ? <Notice kind="error" className="mb-3">{error}</Notice> : null}
      {message ? <Notice kind="success" className="mb-3">{message}</Notice> : null}

      <div className="space-y-3">
        {requests.map((request) => {
          const value = draftFor(request.id);
          const canIssue = request.items.length > 0 && request.items.every((item) => item.paymentLinkStatus === "verified");
          let extra: Record<string, string> = {};
          try {
            extra = JSON.parse(request.extraSnapshot || "{}") as Record<string, string>;
          } catch {
            extra = {};
          }
          return (
            <section key={request.id} className="overflow-hidden rounded-xl border border-border bg-card">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{request.user?.nickname || "—"}</span>
                    <StatusPill status={request.status} label={INVOICE_STATUS_LABEL[request.status as InvoiceStatus] || request.status} />
                    <Pill tone="neutral">{INVOICE_TYPE_LABEL[request.invoiceType as InvoiceType] || request.invoiceType}</Pill>
                  </div>
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    {request.user?.phone} · {formatDateTime(request.createdAt)} ·{" "}
                    <span className="font-mono">{request.id}</span>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-lg font-semibold tabular-nums">{creditsFromFen(request.amountFen)}</p>
                  <p className="text-[10px] text-muted-foreground">申请开票积分</p>
                </div>
              </div>

              <div className="grid gap-4 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_minmax(260px,0.9fr)]">
                <div className="space-y-1 text-[11px] leading-5">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">开票资料</p>
                  <p className="font-medium">{request.titleSnapshot || "—"}</p>
                  <p className="text-muted-foreground">税号 {request.taxIdSnapshot || "—"}</p>
                  {request.emailSnapshot ? <p className="text-muted-foreground">邮箱 {request.emailSnapshot}</p> : null}
                  {request.user?.orgName ? <p className="text-muted-foreground">机构 {request.user.orgName}</p> : null}
                  {extra.companyAddress ? <p className="text-muted-foreground">地址 {extra.companyAddress}</p> : null}
                  {extra.companyPhone ? <p className="text-muted-foreground">电话 {extra.companyPhone}</p> : null}
                  {extra.bankName ? <p className="text-muted-foreground">开户行 {extra.bankName}</p> : null}
                  {extra.bankAccount ? <p className="text-muted-foreground">账号 {extra.bankAccount}</p> : null}
                  {request.userNote ? <p className="text-muted-foreground">客户备注：{request.userNote}</p> : null}
                </div>

                <div className="space-y-2 text-[11px] leading-5">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">关联充值 / 支付</p>
                  {request.items.map((item) => (
                    <div key={item.id} className="rounded-lg border border-border/70 px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px]">{item.rechargeOrder.id}</span>
                        <span className="tabular-nums">本次开票 {creditsFromFen(item.amountFen)}</span>
                      </div>
                      <div className="mt-1 text-muted-foreground">
                        充值单 {creditsFromFen(item.rechargeOrder.amountFen)} ·{" "}
                        {item.rechargeOrder.status === "completed" ? "已支付" : item.rechargeOrder.status}
                        {item.rechargeOrder.paidAt ? ` · ${formatDateTime(item.rechargeOrder.paidAt)}` : ""}
                      </div>
                      {item.paymentLinkStatus === "verified" && item.paymentOrder ? (
                        <div className="mt-1 text-muted-foreground">
                          支付 {item.paymentOrder.id} · {item.paymentOrder.channel}/{item.paymentOrder.instrument}
                          {item.paymentOrder.paymentMode ? ` · ${item.paymentOrder.paymentMode}` : ""}
                        </div>
                      ) : (
                        <div className="mt-1 text-amber-700 dark:text-amber-300">
                          {item.paymentLinkStatus === "legacy" ? "历史充值单：无可靠支付订单映射" : "支付订单映射未验证"}
                        </div>
                      )}
                    </div>
                  ))}
                  {request.items.length === 0 ? <p className="text-muted-foreground">无关联充值单。</p> : null}
                </div>

                <div className="space-y-2">
                  {request.status === "pending" ? (
                    <>
                      {!canIssue ? (
                        <p className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-2.5 py-2 text-[11px] leading-5 text-amber-700 dark:text-amber-300">
                          关联支付未核验，不能在线开票；可联系客户人工支持，或驳回申请。
                        </p>
                      ) : null}
                      <input
                        className={INPUT}
                        placeholder="发票号码"
                        value={value.invoiceNumber}
                        onChange={(event) => patchDraft(request.id, { invoiceNumber: event.target.value })}
                      />
                      <input
                        className={INPUT}
                        placeholder="发票链接"
                        value={value.invoiceUrl}
                        onChange={(event) => patchDraft(request.id, { invoiceUrl: event.target.value })}
                      />
                      <input
                        className={INPUT}
                        placeholder="备注 / 驳回原因"
                        value={value.adminNote}
                        onChange={(event) => patchDraft(request.id, { adminNote: event.target.value })}
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className={BTN_PRIMARY}
                          disabled={!canIssue || busyId === request.id}
                          onClick={() => void fulfill(request.id, "issue")}
                        >
                          标记已开票
                        </button>
                        <button
                          type="button"
                          className={BTN_GHOST}
                          disabled={busyId === request.id}
                          onClick={() => void fulfill(request.id, "reject")}
                        >
                          驳回
                        </button>
                      </div>
                    </>
                  ) : request.status === "issued" ? (
                    <>
                      <p className="text-[11px] leading-5 text-muted-foreground">
                        发票号 {request.invoiceNumber || "—"}
                        {request.invoiceUrl ? (
                          <>
                            {" · "}
                            <a href={request.invoiceUrl} target="_blank" rel="noreferrer" className="text-primary underline">
                              发票链接
                            </a>
                          </>
                        ) : null}
                      </p>
                      {request.adminNote ? <p className="text-[11px] text-muted-foreground">备注：{request.adminNote}</p> : null}
                      {request.emailSnapshot ? (
                        <a
                          className="block text-[11px] text-primary underline"
                          href={`mailto:${encodeURIComponent(request.emailSnapshot)}?subject=${encodeURIComponent(`发票 ${request.invoiceNumber}`)}&body=${encodeURIComponent(`您好，您申请的发票已开具。\n\n发票号码：${request.invoiceNumber}\n申请编号：${request.id}${request.invoiceUrl ? `\n发票链接：${request.invoiceUrl}` : ""}`)}`}
                        >
                          打开邮件草稿
                        </a>
                      ) : null}
                      {request.emailSentAt ? (
                        <p className="text-[11px] text-muted-foreground">
                          邮件已发送：{formatDateTime(request.emailSentAt)} · {request.emailSentBy || "管理员"}
                        </p>
                      ) : (
                        <button
                          type="button"
                          className={BTN_GHOST}
                          disabled={busyId === request.id}
                          onClick={() => void markEmailSent(request.id)}
                        >
                          已手动发送，登记记录
                        </button>
                      )}
                    </>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">已驳回，不可再操作。</p>
                  )}
                </div>
              </div>
            </section>
          );
        })}
        {!loading && requests.length === 0 ? (
          <div className="rounded-xl border border-border bg-card px-5 py-12 text-center text-xs text-muted-foreground">
            {q || status ? "没有符合条件的开票申请。" : "暂无开票申请。"}
          </div>
        ) : null}
      </div>

      <p className="mt-4 text-[11px] text-muted-foreground">
        需要核对客户的其它订单？<Link href="/admin/customers" className="text-primary underline-offset-2 hover:underline">从客户管理进入</Link>。
      </p>
    </>
  );
}
