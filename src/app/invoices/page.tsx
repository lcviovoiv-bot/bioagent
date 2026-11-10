"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { BrandMark } from "@/components/brand/brand-mark";
import { authHeaders } from "@/lib/client-auth";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import { creditsFromFen } from "@/lib/money";
import { INVOICE_STATUS_LABEL, INVOICE_TYPE_LABEL, type InvoiceType } from "@/lib/billing/invoice-rules";

type Profile = {
  id: string;
  title: string;
  taxId: string;
  invoiceType: InvoiceType | string;
  companyAddress: string;
  companyPhone: string;
  bankName: string;
  bankAccount: string;
  email: string;
  isDefault: boolean;
};

type Order = {
  id: string;
  amountFen: number;
  remainingFen: number;
  invoicedFen: number;
  status: string;
  note: string;
  createdAt: string;
  paidAt: string | null;
  invoiceEligibility: "verified" | "legacy" | "unverified" | "not_paid";
};

type InvoiceReq = {
  id: string;
  amountFen: number;
  status: "pending" | "issued" | "rejected" | string;
  invoiceType: string;
  titleSnapshot: string;
  taxIdSnapshot: string;
  emailSnapshot: string;
  invoiceNumber: string;
  invoiceUrl: string;
  adminNote: string;
  userNote: string;
  createdAt: string;
  items: { rechargeOrderId: string; amountFen: number }[];
};

const emptyForm = {
  title: "",
  taxId: "",
  invoiceType: "vat_normal" as InvoiceType,
  companyAddress: "",
  companyPhone: "",
  bankName: "",
  bankAccount: "",
  email: "",
  isDefault: true,
};

function statusClass(status: string) {
  // 400-level shades wash out on white; pair every state with a darker light-mode
  // tone and keep the bright one for dark mode.
  if (status === "issued") return "text-emerald-600 dark:text-emerald-400";
  if (status === "rejected") return "text-destructive";
  return "text-amber-600 dark:text-amber-300";
}

export default function InvoicesPage() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [requests, setRequests] = useState<InvoiceReq[]>([]);
  const [editingId, setEditingId] = useState<string>("");
  const [form, setForm] = useState(emptyForm);
  const [profileId, setProfileId] = useState("");
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [userNote, setUserNote] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const historyRef = useRef<HTMLElement | null>(null);

  async function load() {
    setLoading(true);
    const res = await fetch("/api/invoices", { headers: authHeaders() });
    const data = await res.json();
    setLoading(false);
    if (res.status === 401) {
      window.location.replace("/login");
      return;
    }
    if (!res.ok) {
      setError(data.error || "加载失败");
      return;
    }
    setError("");
    setProfiles(data.profiles || []);
    setOrders(data.orders || []);
    setRequests(data.requests || []);
    const nextDefault = data.profiles?.find((p: Profile) => p.isDefault)?.id || data.profiles?.[0]?.id || "";
    setProfileId((cur) => cur || nextDefault);
  }

  useEffect(() => {
    load();
  }, []);

  const invoiceable = useMemo(
    () => orders.filter((o) => o.invoiceEligibility === "verified" && o.status === "completed" && o.remainingFen > 0),
    [orders],
  );
  const manualReviewOrders = useMemo(
    () => orders.filter((o) => o.status === "completed" && o.invoiceEligibility !== "verified"),
    [orders],
  );

  function fillForm(p?: Profile) {
    if (!p) {
      setEditingId("");
      setForm({ ...emptyForm, isDefault: profiles.length === 0 });
      return;
    }
    setEditingId(p.id);
    setForm({
      title: p.title,
      taxId: p.taxId,
      invoiceType: (p.invoiceType as InvoiceType) || "vat_normal",
      companyAddress: p.companyAddress,
      companyPhone: p.companyPhone,
      bankName: p.bankName,
      bankAccount: p.bankAccount,
      email: p.email,
      isDefault: p.isDefault,
    });
  }

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setMessage("");
    setError("");
    const url = editingId ? `/api/invoices/profiles/${editingId}` : "/api/invoices/profiles";
    const res = await fetch(url, {
      method: editingId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(form),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "保存失败");
      return;
    }
    setMessage(editingId ? "开票信息已更新" : "开票信息已保存");
    await load();
    if (data.profile?.id) setProfileId(data.profile.id);
  }

  async function removeProfile(id: string) {
    if (!confirm("确定删除该开票信息？历史申请不受影响。")) return;
    const res = await fetch(`/api/invoices/profiles/${id}`, { method: "DELETE", headers: authHeaders() });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "删除失败");
      return;
    }
    if (editingId === id) fillForm();
    await load();
  }

  function toggleOrder(order: Order) {
    setSelected((cur) => {
      const next = { ...cur };
      if (next[order.id] !== undefined) delete next[order.id];
      else next[order.id] = creditsFromFen(order.remainingFen);
      return next;
    });
  }

  async function submitRequest(e: FormEvent) {
    e.preventDefault();
    setMessage("");
    setError("");
    const items = Object.entries(selected).map(([rechargeOrderId, credits]) => ({
      rechargeOrderId,
      amountFen: Math.round(Number(credits) * 100),
    }));
    const res = await fetch("/api/invoices/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ profileId, items, userNote }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "提交失败");
      return;
    }
    setMessage("开票申请已提交，请等待开具");
    setSelected({});
    setUserNote("");
    await load();
    historyRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  // Theme-aware: uses design tokens so light mode is not stuck on a dark
  // surface. `bg-background` keeps inputs white in light mode and near-black in
  // dark mode, matching wallet/ops pages.
  const fieldClass =
    "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/30";

  return (
    <div className="mx-auto max-w-4xl px-6 py-8">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Link href="/" aria-label={`${PRODUCT_NAME_ZH} ${PRODUCT_NAME_EN}`} className="inline-flex shrink-0">
          <BrandMark size={28} />
        </Link>
        <Link href="/new" className="text-primary transition-colors hover:opacity-80">
          ← 工作台
        </Link>
        <Link href="/wallet" className="text-muted-foreground transition-colors hover:text-foreground">
          钱包
        </Link>
      </div>
      <h1 className="mt-4 text-2xl font-semibold text-foreground">开票</h1>
      <p className="mt-1 text-sm text-muted-foreground">仅可对已完成的充值订单申请增值税发票，不能超过已付金额，也不能重复开具同一笔额度。</p>
      {manualReviewOrders.length > 0 && (
        <div className="mt-2 text-xs text-amber-700 dark:text-amber-300">
          <p>以下历史或沙箱充值无法在线申请开票。请联系人工支持核对付款凭证；系统不会根据金额或时间猜测支付订单。</p>
          <ul className="mt-1 list-inside list-disc">
            {manualReviewOrders.map((order) => <li key={order.id}>
              {creditsFromFen(order.amountFen)} 积分 · {order.note || "充值"} · {new Date(order.createdAt).toLocaleString("zh-CN")}
            </li>)}
          </ul>
        </div>
      )}
      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
      {message && <p className="mt-3 text-sm text-emerald-600 dark:text-emerald-400">{message}</p>}
      {loading && <p className="mt-3 text-sm text-muted-foreground">加载中…</p>}

      <section className="mt-8 rounded-xl border border-border bg-card p-4">
        <h2 className="text-lg font-medium text-card-foreground">1. 申请开票</h2>
        <p className="mt-1 text-xs text-muted-foreground">根据已完成的充值订单提交开票申请。</p>
        <form onSubmit={submitRequest} className="mt-4 space-y-3">
          <label className="block text-xs text-muted-foreground">
            使用开票信息
            <select className={`${fieldClass} mt-1`} value={profileId} onChange={(e) => setProfileId(e.target.value)} required>
              <option value="">请选择</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} · {p.taxId}
                </option>
              ))}
            </select>
          </label>
          <ul className="space-y-2">
            {invoiceable.map((order) => {
              const checked = selected[order.id] !== undefined;
              return (
                <li key={order.id} className="rounded-lg border border-border bg-background px-3 py-2 text-sm">
                  <label className="flex items-start gap-2">
                    <input type="checkbox" className="mt-1" checked={checked} onChange={() => toggleOrder(order)} />
                    <span className="flex-1">
                      <span className="block">
                        {creditsFromFen(order.amountFen)} 积分 · 可开 {creditsFromFen(order.remainingFen)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {order.note || "充值"} · {new Date(order.createdAt).toLocaleString("zh-CN")}
                      </span>
                    </span>
                  </label>
                  {checked && (
                    <label className="mt-2 block text-xs text-muted-foreground">
                      本次开票积分
                      <input
                        className={`${fieldClass} mt-1`}
                        type="number"
                        min={0.01}
                        step={0.01}
                        value={selected[order.id]}
                        onChange={(e) => setSelected((cur) => ({ ...cur, [order.id]: e.target.value }))}
                      />
                    </label>
                  )}
                </li>
              );
            })}
            {invoiceable.length === 0 && <li className="text-muted-foreground">暂无可开票充值订单。请先在钱包完成充值。</li>}
          </ul>
          <label className="block text-xs text-muted-foreground">
            备注（选填）
            <textarea className={`${fieldClass} mt-1 min-h-16`} value={userNote} onChange={(e) => setUserNote(e.target.value)} />
          </label>
          <button
            type="submit"
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={invoiceable.length === 0 || !profileId}
          >
            提交开票申请
          </button>
        </form>
      </section>

      <section className="mt-8 rounded-xl border border-border bg-card p-4">
        <h2 className="text-lg font-medium text-card-foreground">2. 开票信息管理</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          维护发票抬头、税号与接收邮箱，申请开票时可直接选用。带 <span className="text-destructive">*</span> 的为必填项，其余选填。
        </p>
        <ul className="mt-3 space-y-2 text-sm">
          {profiles.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2">
              <div>
                <div>
                  {p.title} · {p.taxId}
                  {p.isDefault ? <span className="ml-2 text-xs text-primary">默认</span> : null}
                </div>
                <div className="text-xs text-muted-foreground">
                  {INVOICE_TYPE_LABEL[p.invoiceType as InvoiceType] || p.invoiceType}
                  {p.email ? ` · ${p.email}` : ""}
                </div>
              </div>
              <div className="flex gap-2">
                <button type="button" className="text-primary transition-colors hover:opacity-80" onClick={() => fillForm(p)}>
                  编辑
                </button>
                <button type="button" className="text-destructive transition-colors hover:opacity-80" onClick={() => removeProfile(p.id)}>
                  删除
                </button>
              </div>
            </li>
          ))}
          {profiles.length === 0 && <li className="text-muted-foreground">尚未保存开票信息</li>}
        </ul>
        <button type="button" className="mt-3 text-sm text-primary transition-colors hover:opacity-80" onClick={() => fillForm()}>
          + 新建开票信息
        </button>
        <form onSubmit={saveProfile} className="mt-4 grid gap-3 md:grid-cols-2">
          <label className="text-xs text-muted-foreground">
            发票类型 <span className="text-destructive">*</span>
            <select
              className={`${fieldClass} mt-1`}
              value={form.invoiceType}
              onChange={(e) => setForm({ ...form, invoiceType: e.target.value as InvoiceType })}
              required
            >
              <option value="vat_normal">增值税普通发票</option>
              <option value="vat_special">增值税专用发票</option>
            </select>
          </label>
          <label className="text-xs text-muted-foreground">
            发票抬头 <span className="text-destructive">*</span>
            <input className={`${fieldClass} mt-1`} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
          </label>
          <label className="text-xs text-muted-foreground">
            纳税人识别号 / 税号 <span className="text-destructive">*</span>
            <input className={`${fieldClass} mt-1`} value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value })} required />
          </label>
          <label className="text-xs text-muted-foreground">
            接收电子发票邮箱 <span className="text-destructive">*</span>
            <input type="email" className={`${fieldClass} mt-1`} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          </label>
          <label className="text-xs text-muted-foreground">
            单位地址（选填）
            <input className={`${fieldClass} mt-1`} value={form.companyAddress} onChange={(e) => setForm({ ...form, companyAddress: e.target.value })} />
          </label>
          <label className="text-xs text-muted-foreground">
            单位电话（选填）
            <input className={`${fieldClass} mt-1`} value={form.companyPhone} onChange={(e) => setForm({ ...form, companyPhone: e.target.value })} />
          </label>
          <label className="text-xs text-muted-foreground">
            开户银行（选填）
            <input className={`${fieldClass} mt-1`} value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} />
          </label>
          <label className="text-xs text-muted-foreground">
            银行账号（选填）
            <input className={`${fieldClass} mt-1`} value={form.bankAccount} onChange={(e) => setForm({ ...form, bankAccount: e.target.value })} />
          </label>
          <label className="flex items-center gap-2 text-sm text-foreground md:col-span-2">
            <input type="checkbox" checked={form.isDefault} onChange={(e) => setForm({ ...form, isDefault: e.target.checked })} />
            设为默认开票信息
          </label>
          <div className="md:col-span-2">
            <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90">
              {editingId ? "更新开票信息" : "保存开票信息"}
            </button>
          </div>
        </form>
      </section>

      <section ref={historyRef} className="mt-8 rounded-xl border border-border bg-card p-4">
        <h2 className="text-lg font-medium text-card-foreground">3. 开票记录</h2>
        <ul className="mt-3 space-y-2 text-sm">
          {requests.map((r) => (
            <li key={r.id} className="rounded-lg border border-border bg-background px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {creditsFromFen(r.amountFen)} 积分 · {r.titleSnapshot}
                </span>
                <span className={statusClass(r.status)}>
                  {INVOICE_STATUS_LABEL[r.status as keyof typeof INVOICE_STATUS_LABEL] || r.status}
                </span>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {INVOICE_TYPE_LABEL[r.invoiceType as InvoiceType] || r.invoiceType} · {r.taxIdSnapshot} ·{" "}
                {new Date(r.createdAt).toLocaleString("zh-CN")}
              </div>
              {r.invoiceNumber ? <div className="mt-1 text-xs text-foreground">发票号码 {r.invoiceNumber}</div> : null}
              {r.invoiceUrl ? (
                <a className="mt-1 block text-xs text-primary transition-colors hover:opacity-80" href={r.invoiceUrl} target="_blank" rel="noreferrer">
                  {r.invoiceUrl}
                </a>
              ) : null}
              {r.adminNote ? <div className="mt-1 text-xs text-muted-foreground">运维说明：{r.adminNote}</div> : null}
            </li>
          ))}
          {requests.length === 0 && <li className="text-muted-foreground">暂无开票申请</li>}
        </ul>
      </section>
    </div>
  );
}
