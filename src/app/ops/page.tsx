"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { OpsPageHeader } from "@/components/ops/ops-shell";
import { creditsFromFen } from "@/lib/money";
import { INVOICE_STATUS_LABEL, INVOICE_TYPE_LABEL, type InvoiceType } from "@/lib/billing/invoice-rules";

type InvoiceRequestRow = {
  id: string;
  amountFen: number;
  status: string;
  invoiceType: string;
  titleSnapshot: string;
  taxIdSnapshot: string;
  emailSnapshot: string;
  invoiceNumber: string;
  invoiceUrl: string;
  adminNote: string;
  userNote: string;
  createdAt: string;
  user?: { phone: string; nickname: string; orgName: string };
};

export default function OpsPage() {
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [authed, setAuthed] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [data, setData] = useState<{
    pipelines?: { id: string; name: string; priceCopy?: string; requiresTianhe?: string }[];
    comingSoon?: { id: string; name: string }[];
    jobs?: { id: string; status: string; pipelineId: string; user?: { phone: string } }[];
    ledgers?: { id: string; kind: string; amountFen: number; note: string }[];
    invoiceRequests?: InvoiceRequestRow[];
    admin?: string;
    error?: string;
  }>({});
  const [drafts, setDrafts] = useState<Record<string, { invoiceNumber: string; invoiceUrl: string; adminNote: string }>>({});

  async function load() {
    const r = await fetch("/api/ops");
    const json = await r.json();
    if (r.status === 401 || r.status === 403) {
      setAuthed(false);
      setData({ error: json.error || "需要管理员会话" });
      return;
    }
    setAuthed(true);
    setData(json);
  }

  useEffect(() => {
    void load();
  }, []);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/ops/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || "登录失败");
      return;
    }
    await load();
    window.dispatchEvent(new Event("ops-auth-changed"));
  }

  function draft(id: string) {
    return drafts[id] || { invoiceNumber: "", invoiceUrl: "", adminNote: "" };
  }

  async function fulfill(id: string, action: "issue" | "reject") {
    setMessage("");
    setError("");
    const body = draft(id);
    const res = await fetch(`/api/ops/invoices/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        ...body,
      }),
    });
    const payload = await res.json();
    if (!res.ok) {
      setError(payload.error || "处理失败");
      return;
    }
    setMessage(action === "issue" ? "已开具发票" : "已驳回申请");
    await load();
  }

  const fieldClass =
    "rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 outline-none focus:border-slate-400";

  return (
    <>
      <OpsPageHeader
        title="总览"
        description="独立管理员会话（zs_ops）。用户登录不能查看全站任务与手机号。"
      />

      {!authed ? (
        <form
          onSubmit={login}
          className="max-w-sm space-y-3 rounded-2xl border border-slate-200 bg-slate-50/80 p-5"
        >
          <input
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="管理员用户名"
          />
          <input
            type="password"
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="密码"
          />
          {error && <p className="text-sm text-rose-600">{error}</p>}
          <button className="w-full rounded-lg bg-slate-900 py-2 text-sm font-medium text-white hover:bg-slate-800">
            管理员登录
          </button>
        </form>
      ) : (
        <>
          {error && <p className="mb-3 text-sm text-rose-600">{error}</p>}
          {message && <p className="mb-3 text-sm text-emerald-600">{message}</p>}

          <div className="mb-6 flex flex-wrap items-center gap-3 text-sm">
            <Link
              href="/ops/customers"
              className="rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              打开客户管理
            </Link>
            <span className="text-xs text-slate-500">信息 · 积分 · 订单</span>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 bg-slate-50/50 p-5">
              <h2 className="text-sm font-medium text-slate-700">Pipeline 版本</h2>
              <ul className="mt-3 space-y-1.5 text-sm">
                {data.pipelines?.map((p) => (
                  <li key={p.id} className="flex justify-between gap-2">
                    <span>{p.name}</span>
                    <span className="text-xs text-slate-500">{p.priceCopy}</span>
                  </li>
                ))}
              </ul>
            </section>
            <section id="jobs" className="scroll-mt-8 rounded-2xl border border-slate-200 bg-slate-50/50 p-5">
              <h2 className="text-sm font-medium text-slate-700">最近任务</h2>
              <ul className="mt-3 space-y-1.5 text-xs text-slate-700">
                {data.jobs?.map((j) => (
                  <li key={j.id}>
                    {j.pipelineId} · {j.status} · {j.user?.phone}
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <section id="invoices" className="mt-4 scroll-mt-8 rounded-2xl border border-slate-200 bg-slate-50/50 p-5">
            <h2 className="text-sm font-medium text-slate-700">开票申请</h2>
            <p className="mt-1 text-xs text-slate-500">
              处理待开票申请使用当前管理员会话。发票号码与链接手工回填，不对接税控 API。
            </p>
            <ul className="mt-3 space-y-3">
              {data.invoiceRequests?.map((req) => {
                const d = draft(req.id);
                return (
                  <li key={req.id} className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {req.user?.nickname} · {req.user?.phone} · {creditsFromFen(req.amountFen)} 积分
                      </span>
                      <span
                        className={
                          req.status === "pending"
                            ? "text-amber-600"
                            : req.status === "issued"
                              ? "text-emerald-600"
                              : "text-rose-600"
                        }
                      >
                        {INVOICE_STATUS_LABEL[req.status as keyof typeof INVOICE_STATUS_LABEL] || req.status}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {req.titleSnapshot} · {req.taxIdSnapshot} ·{" "}
                      {INVOICE_TYPE_LABEL[req.invoiceType as InvoiceType] || req.invoiceType} · {req.emailSnapshot}
                    </div>
                    {req.userNote ? <div className="mt-1 text-xs text-slate-500">用户备注：{req.userNote}</div> : null}
                    {req.status !== "pending" && req.invoiceNumber ? (
                      <div className="mt-1 text-xs">发票号码 {req.invoiceNumber}</div>
                    ) : null}
                    {req.status === "pending" && (
                      <div className="mt-3 grid gap-2 md:grid-cols-3">
                        <input
                          className={fieldClass}
                          placeholder="发票号码"
                          value={d.invoiceNumber}
                          onChange={(e) => setDrafts((cur) => ({ ...cur, [req.id]: { ...d, invoiceNumber: e.target.value } }))}
                        />
                        <input
                          className={fieldClass}
                          placeholder="发票链接 / 下载地址"
                          value={d.invoiceUrl}
                          onChange={(e) => setDrafts((cur) => ({ ...cur, [req.id]: { ...d, invoiceUrl: e.target.value } }))}
                        />
                        <input
                          className={fieldClass}
                          placeholder="备注 / 驳回原因"
                          value={d.adminNote}
                          onChange={(e) => setDrafts((cur) => ({ ...cur, [req.id]: { ...d, adminNote: e.target.value } }))}
                        />
                        <div className="flex gap-2 md:col-span-3">
                          <button
                            type="button"
                            className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs text-white hover:bg-slate-800"
                            onClick={() => fulfill(req.id, "issue")}
                          >
                            标记已开票
                          </button>
                          <button
                            type="button"
                            className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-200"
                            onClick={() => fulfill(req.id, "reject")}
                          >
                            驳回
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
              {(!data.invoiceRequests || data.invoiceRequests.length === 0) && (
                <li className="text-slate-500">暂无开票申请</li>
              )}
            </ul>
          </section>

          <section id="ledgers" className="mt-4 scroll-mt-8 rounded-2xl border border-slate-200 bg-slate-50/50 p-5">
            <h2 className="text-sm font-medium text-slate-700">钱包流水</h2>
            <ul className="mt-3 space-y-1.5 text-xs">
              {data.ledgers?.map((l) => (
                <li key={l.id}>
                  {l.kind} {(l.amountFen / 100).toFixed(2)} {l.note}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </>
  );
}
