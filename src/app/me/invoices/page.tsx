"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PhoneShell } from "@/components/mini/PhoneShell";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { yuanLabel } from "@/lib/format";
import {
  EMPTY_INVOICE_FORM,
  mergeInvoiceForm,
  parseInvoicePaste,
  type InvoiceFormFields,
} from "@/lib/invoice-parse";
import { apiFetch } from "@/lib/session";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

type Inv = {
  id: string;
  type: string;
  typeLabel?: string;
  title: string;
  taxNo: string;
  status: string;
  statusLabel?: string;
  amountFen: number;
  email: string;
  orderIds?: string[];
  orderId?: string | null;
};

type Order = { id: string; status: string; statusLabel: string; total: string; totalFen: number };

type Header = InvoiceFormFields & {
  id: string;
  isDefault: boolean;
};

const FIELD_ROWS: {
  key: keyof InvoiceFormFields;
  label: string;
  required?: boolean;
  placeholder: string;
  picker?: boolean;
}[] = [
  { key: "title", label: "发票抬头", required: true, placeholder: "点击选择发票抬头", picker: true },
  { key: "taxNo", label: "企业税号", required: true, placeholder: "请输入纳税人识别号" },
  { key: "bankName", label: "开户银行", placeholder: "请输入开户行名称" },
  { key: "bankAccount", label: "银行账号", placeholder: "请输入开户行账号" },
  { key: "regAddress", label: "注册地址", placeholder: "请输入注册地址" },
  { key: "regPhone", label: "注册电话", placeholder: "请输入注册电话" },
  { key: "recipientName", label: "收件人姓名", placeholder: "请输入收件人姓名" },
  { key: "recipientAddress", label: "收件地址", placeholder: "请输入收件地址" },
  { key: "email", label: "收件邮箱", placeholder: "用于接收电子发票" },
];

function headerToForm(h: Header): InvoiceFormFields {
  return {
    title: h.title,
    taxNo: h.taxNo,
    bankName: h.bankName,
    bankAccount: h.bankAccount,
    regAddress: h.regAddress,
    regPhone: h.regPhone,
    recipientName: h.recipientName,
    recipientAddress: h.recipientAddress,
    email: h.email,
  };
}

function InvoicesInner() {
  const searchParams = useSearchParams();
  const preselectOrder = searchParams.get("orderId") || "";

  const [list, setList] = useState<Inv[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [headers, setHeaders] = useState<Header[]>([]);
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [type, setType] = useState<"normal" | "special">("normal");
  const [form, setForm] = useState<InvoiceFormFields>({ ...EMPTY_INVOICE_FORM });
  const [isDefault, setIsDefault] = useState(false);
  const [headerId, setHeaderId] = useState<string>("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [managingId, setManagingId] = useState<string | null>(null);
  const [defaultsApplied, setDefaultsApplied] = useState(false);

  const eligibleOrders = useMemo(
    () => orders.filter((o) => o.status !== "pending_pay"),
    [orders],
  );

  async function loadAll() {
    setLoading(true);
    setError("");
    try {
      const [invRes, ordRes, hdrRes] = await Promise.all([
        apiFetch("/api/invoices"),
        apiFetch("/api/orders"),
        apiFetch("/api/invoice-headers"),
      ]);
      if (!invRes.ok || !ordRes.ok) {
        setError("加载失败，请稍后重试");
        return;
      }
      const invs = (await invRes.json()) as Inv[];
      const ords = (await ordRes.json()) as Order[];
      setList(Array.isArray(invs) ? invs : []);
      setOrders(Array.isArray(ords) ? ords : []);
      let hdrs: Header[] = [];
      if (hdrRes.ok) {
        const raw = (await hdrRes.json()) as Header[];
        hdrs = Array.isArray(raw) ? raw : [];
        setHeaders(hdrs);
      }
      if (!defaultsApplied) {
        const def = hdrs.find((h) => h.isDefault) || hdrs[0];
        if (def) {
          setForm(headerToForm(def));
          setHeaderId(def.id);
          setIsDefault(def.isDefault);
        }
        if (preselectOrder && ords.some((o) => o.id === preselectOrder && o.status !== "pending_pay")) {
          setSelectedOrderIds([preselectOrder]);
        }
        setDefaultsApplied(true);
      }
    } catch {
      setError("网络异常，请检查连接");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount + orderId query
  }, [preselectOrder]);

  function setField(key: keyof InvoiceFormFields, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
    if (key === "title" || key === "taxNo") setHeaderId("");
  }

  function applyPaste(text: string) {
    const parsed = parseInvoicePaste(text);
    if (!Object.keys(parsed).length) {
      toast.error("未识别到开票信息，请检查粘贴内容");
      return;
    }
    setForm((f) => mergeInvoiceForm(f, parsed));
    setHeaderId("");
    const n = Object.keys(parsed).length;
    toast.success(`已自动填写 ${n} 项`);
  }

  function onFormPaste(e: React.ClipboardEvent) {
    const text = e.clipboardData.getData("text");
    if (!text || text.length < 8) return;
    // 多行或含标签时视为开票信息块
    if (!/[：:]/.test(text) && !text.includes("\n")) return;
    if (!/(名称|抬头|税号|识别号|开户|账号|地址|电话|邮箱)/.test(text)) return;
    e.preventDefault();
    setPasteText(text);
    applyPaste(text);
  }

  function toggleOrder(id: string) {
    setSelectedOrderIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

  function selectHeader(h: Header) {
    setForm(headerToForm(h));
    setHeaderId(h.id);
    setIsDefault(h.isDefault);
    setPickerOpen(false);
  }

  async function submit() {
    if (!selectedOrderIds.length) {
      toast.error("请选择需关联的订单");
      return;
    }
    if (!form.title.trim()) {
      toast.error("请填写发票抬头");
      return;
    }
    if (!form.taxNo.trim()) {
      toast.error("请填写企业税号");
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch("/api/invoices", {
        method: "POST",
        body: JSON.stringify({
          orderIds: selectedOrderIds,
          type,
          ...form,
          headerId: headerId || undefined,
          saveHeader: true,
          setDefaultHeader: isDefault,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "提交失败");
        return;
      }
      toast.success("已提交开票申请");
      setList((l) => [data, ...l]);
      await refreshHeaders();
    } finally {
      setSubmitting(false);
    }
  }

  async function refreshHeaders() {
    const res = await apiFetch("/api/invoice-headers");
    if (!res.ok) return;
    const hdrs = (await res.json()) as Header[];
    setHeaders(Array.isArray(hdrs) ? hdrs : []);
  }

  async function saveCurrentAsHeader() {
    if (!form.title.trim() || !form.taxNo.trim()) {
      toast.error("抬头与税号为必填");
      return;
    }
    const res = await apiFetch("/api/invoice-headers", {
      method: "POST",
      body: JSON.stringify({
        id: managingId || headerId || undefined,
        ...form,
        isDefault,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "保存失败");
      return;
    }
    toast.success("抬头已保存");
    setHeaderId(data.id);
    setManagingId(null);
    await refreshHeaders();
  }

  async function editHeader(h: Header) {
    setForm(headerToForm(h));
    setHeaderId(h.id);
    setManagingId(h.id);
    setIsDefault(h.isDefault);
    toast.message("已载入抬头，修改后点「保存抬头」");
  }

  async function deleteHeader(id: string) {
    const res = await apiFetch(`/api/invoice-headers?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "删除失败");
      return;
    }
    toast.success("已删除");
    if (headerId === id) setHeaderId("");
    await refreshHeaders();
  }

  async function setHeaderDefault(id: string) {
    const res = await apiFetch("/api/invoice-headers", {
      method: "POST",
      body: JSON.stringify({ action: "setDefault", id }),
    });
    if (!res.ok) {
      const data = await res.json();
      toast.error(data.error || "设置失败");
      return;
    }
    toast.success("已设为默认");
    await refreshHeaders();
  }

  return (
    <PhoneShell title="申请开票">
      <div className="space-y-3 p-3 pb-10" onPaste={onFormPaste}>
        {loading && <p className="py-8 text-center text-sm text-neutral-500">加载中…</p>}
        {error && !loading && (
          <div className="rounded-xl bg-white p-4 text-center text-sm text-red-600">
            {error}
            <Button variant="outline" className="mt-2 w-full" onClick={() => void loadAll()}>
              重试
            </Button>
          </div>
        )}

        {!loading && !error && (
          <>
            {/* 关联订单 */}
            <section className="overflow-hidden rounded-[12px] bg-white">
              <div className="border-b border-[#e5e5ea] px-4 py-3">
                <p className="text-[15px] font-semibold text-[#1c1c1e]">关联订单</p>
                <p className="mt-0.5 text-[12px] text-[#8e8e93]">请选择已付款/已完成的订单（可多选）</p>
              </div>
              {eligibleOrders.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-neutral-500">
                  暂无可开票订单，请先完成付款。
                </p>
              ) : (
                <ul>
                  {eligibleOrders.map((o, i) => {
                    const checked = selectedOrderIds.includes(o.id);
                    return (
                      <li
                        key={o.id}
                        className={cn(
                          "flex items-center gap-3 px-4 py-3",
                          i < eligibleOrders.length - 1 && "border-b border-[#e5e5ea]",
                        )}
                      >
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() => toggleOrder(o.id)}
                          className={cn(
                            "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                            checked ? "border-[#34c759] bg-[#34c759] text-white" : "border-[#c7c7cc]",
                          )}
                        >
                          {checked && <span className="text-[11px] leading-none">✓</span>}
                        </button>
                        <button
                          type="button"
                          className="min-w-0 flex-1 text-left"
                          onClick={() => toggleOrder(o.id)}
                        >
                          <p className="truncate text-[14px] text-[#1c1c1e]">{o.id}</p>
                          <p className="text-[12px] text-[#8e8e93]">
                            {o.statusLabel} · {o.total || yuanLabel(o.totalFen)}
                          </p>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* 发票类型 */}
            <section className="overflow-hidden rounded-[12px] bg-white">
              <div className="flex items-center justify-between gap-3 border-b border-[#e5e5ea] px-4 py-3.5">
                <span className="shrink-0 text-[15px] text-[#1c1c1e]">发票类型</span>
                <select
                  className="min-w-0 flex-1 bg-transparent text-right text-[15px] text-[#1c1c1e] outline-none"
                  value={type}
                  onChange={(e) => setType(e.target.value === "special" ? "special" : "normal")}
                >
                  <option value="normal">电子普通发票</option>
                  <option value="special">增值税专用发票</option>
                </select>
              </div>
            </section>

            {/* 发票抬头表单（对齐截图） */}
            <section className="overflow-hidden rounded-[12px] bg-white">
              <div className="flex items-center justify-between border-b border-[#e5e5ea] px-4 py-3">
                <h2 className="text-[17px] font-semibold text-[#1c1c1e]">发票抬头</h2>
                <button
                  type="button"
                  className="flex items-center gap-2 text-[14px] text-[#1c1c1e]"
                  onClick={() => setIsDefault((v) => !v)}
                >
                  <span>选择默认</span>
                  <span
                    className={cn(
                      "flex h-5 w-5 items-center justify-center rounded-full border",
                      isDefault ? "border-[#34c759] bg-[#34c759]" : "border-[#c7c7cc]",
                    )}
                  >
                    {isDefault && <span className="h-2 w-2 rounded-full bg-white" />}
                  </span>
                </button>
              </div>

              {FIELD_ROWS.map((row, i) => (
                <div
                  key={row.key}
                  className={cn(
                    "flex items-center gap-3 px-4 py-3.5",
                    i < FIELD_ROWS.length - 1 && "border-b border-[#e5e5ea]",
                  )}
                >
                  <label className="w-[88px] shrink-0 text-[15px] text-[#1c1c1e]">
                    {row.label}
                    {row.required && <span className="text-[#ff3b30]">*</span>}
                  </label>
                  {row.picker ? (
                    <div className="flex min-w-0 flex-1 items-center gap-1">
                      <input
                        className="min-w-0 flex-1 bg-transparent text-right text-[15px] text-[#1c1c1e] outline-none placeholder:text-[#c7c7cc]"
                        placeholder={row.placeholder}
                        value={form.title}
                        onChange={(e) => setField("title", e.target.value)}
                        onFocus={() => setPickerOpen(true)}
                      />
                      <button
                        type="button"
                        aria-label="选择已存抬头"
                        className="shrink-0 px-0.5 text-[10px] leading-none text-[#34c759]"
                        onClick={() => setPickerOpen((v) => !v)}
                      >
                        ▼
                      </button>
                    </div>
                  ) : (
                    <input
                      className="min-w-0 flex-1 bg-transparent text-right text-[15px] text-[#1c1c1e] outline-none placeholder:text-[#c7c7cc]"
                      placeholder={row.placeholder}
                      value={form[row.key]}
                      onChange={(e) => setField(row.key, e.target.value)}
                    />
                  )}
                </div>
              ))}

              {pickerOpen && (
                <div className="border-t border-[#e5e5ea] bg-[#f9f9fb] px-3 py-2">
                  {headers.length === 0 ? (
                    <p className="py-2 text-center text-[13px] text-[#8e8e93]">
                      暂无已存抬头，可粘贴识别或手动填写后保存
                    </p>
                  ) : (
                    headers.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        className="mb-1 w-full rounded-lg bg-white px-3 py-2 text-left text-[13px]"
                        onClick={() => selectHeader(h)}
                      >
                        <span className="font-medium text-[#1c1c1e]">{h.title}</span>
                        {h.isDefault && (
                          <span className="ml-2 text-[11px] text-[#007aff]">默认</span>
                        )}
                        <span className="mt-0.5 block text-[#8e8e93]">{h.taxNo}</span>
                      </button>
                    ))
                  )}
                  {form.title && (
                    <button
                      type="button"
                      className="mt-1 w-full py-2 text-center text-[13px] text-[#007aff]"
                      onClick={() => {
                        setField("title", form.title);
                        setPickerOpen(false);
                      }}
                    >
                      使用当前填写「{form.title}」
                    </button>
                  )}
                </div>
              )}
            </section>

            {/* 粘贴识别 */}
            <section className="space-y-2 rounded-[12px] bg-white p-4">
              <p className="text-[15px] font-semibold text-[#1c1c1e]">粘贴识别</p>
              <p className="text-[12px] text-[#8e8e93]">
                粘贴含「名称 / 税号 / 开户银行 / 账号 / 地址 / 电话」的文本，自动填入上方表单；也可在表单内直接粘贴。
              </p>
              <Textarea
                className="min-h-[88px] resize-none border-[#e5e5ea] text-[14px]"
                placeholder={"例如：\n名称：某某科技有限公司\n纳税人识别号：91XXXXXXXXXXXXXX\n开户银行：…"}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                onPaste={(e) => {
                  const text = e.clipboardData.getData("text");
                  if (text.length >= 8) {
                    // 延迟到 value 更新后再解析也可，这里直接用剪贴板
                    setTimeout(() => applyPaste(text), 0);
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => applyPaste(pasteText)}
              >
                识别并填写
              </Button>
            </section>

            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="pressable flex-1 rounded-full"
                onClick={() => void saveCurrentAsHeader()}
              >
                保存抬头
              </Button>
              <Button
                type="button"
                className="pressable flex-[1.4] rounded-full bg-[#007aff]"
                disabled={submitting}
                onClick={() => void submit()}
              >
                {submitting ? "提交中…" : "提交开票"}
              </Button>
            </div>

            {/* 抬头管理 */}
            <section className="overflow-hidden rounded-[12px] bg-white">
              <div className="border-b border-[#e5e5ea] px-4 py-3">
                <p className="text-[15px] font-semibold text-[#1c1c1e]">抬头管理</p>
                <p className="mt-0.5 text-[12px] text-[#8e8e93]">管理已保存的发票抬头，可设默认</p>
              </div>
              {headers.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-neutral-500">暂无保存的抬头</p>
              ) : (
                headers.map((h, i) => (
                  <div
                    key={h.id}
                    className={cn(
                      "px-4 py-3",
                      i < headers.length - 1 && "border-b border-[#e5e5ea]",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[15px] font-medium text-[#1c1c1e]">
                          {h.title}
                          {h.isDefault && (
                            <span className="ml-2 text-[12px] font-normal text-[#007aff]">默认</span>
                          )}
                        </p>
                        <p className="text-[12px] text-[#8e8e93]">{h.taxNo}</p>
                        {(h.bankName || h.email) && (
                          <p className="mt-0.5 truncate text-[12px] text-[#8e8e93]">
                            {[h.bankName, h.email].filter(Boolean).join(" · ")}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2 text-[12px]">
                      <button
                        type="button"
                        className="text-[#007aff]"
                        onClick={() => selectHeader(h)}
                      >
                        使用
                      </button>
                      <button type="button" className="text-[#007aff]" onClick={() => editHeader(h)}>
                        编辑
                      </button>
                      {!h.isDefault && (
                        <button
                          type="button"
                          className="text-[#007aff]"
                          onClick={() => void setHeaderDefault(h.id)}
                        >
                          设默认
                        </button>
                      )}
                      <button
                        type="button"
                        className="text-[#ff3b30]"
                        onClick={() => void deleteHeader(h.id)}
                      >
                        删除
                      </button>
                    </div>
                  </div>
                ))
              )}
            </section>

            {/* 开票记录 */}
            <section className="space-y-2">
              <p className="px-1 text-[13px] font-medium text-[#8e8e93]">开票记录</p>
              {list.length === 0 && (
                <p className="rounded-[12px] bg-white py-6 text-center text-sm text-neutral-500">
                  暂无发票记录
                </p>
              )}
              {list.map((i) => (
                <div key={i.id} className="rounded-[12px] bg-white p-4 text-sm">
                  <p className="font-medium text-[#1c1c1e]">
                    {i.typeLabel || (i.type === "special" ? "专票" : "普票")} ·{" "}
                    {i.statusLabel ||
                      (i.status === "issued" ? "已开具" : i.status === "rejected" ? "已驳回" : "处理中")}
                  </p>
                  <p className="mt-1 text-neutral-600">
                    {i.title} · {yuanLabel(i.amountFen)}
                  </p>
                  <p className="text-[12px] text-neutral-500">
                    {(i.orderIds?.length ? i.orderIds : i.orderId ? [i.orderId] : []).join("、") ||
                      "未关联订单"}
                    {i.email ? ` · ${i.email}` : ""}
                  </p>
                </div>
              ))}
            </section>
          </>
        )}
      </div>
    </PhoneShell>
  );
}

export default function InvoicesPage() {
  return (
    <Suspense
      fallback={
        <PhoneShell title="申请开票">
          <p className="py-10 text-center text-sm text-neutral-500">加载中…</p>
        </PhoneShell>
      }
    >
      <InvoicesInner />
    </Suspense>
  );
}
