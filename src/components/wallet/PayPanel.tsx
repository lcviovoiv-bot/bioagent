"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, ArrowUpRight, CheckCircle2, CreditCard, RefreshCw, ShieldCheck } from "lucide-react";
import { toDataURL } from "qrcode";
import { authHeaders } from "@/lib/client-auth";
import { presentCheckout, type CheckoutClientPayload } from "@/lib/payments/checkout-client";
import { parseCnyAmount } from "@/lib/payments/amount-input";
import { restoreCheckout, walletOrderStatus, type WalletOrder as Order, type StoredCheckout } from "@/lib/payments/wallet-order-ui";
import { CHANNEL_LABEL, type PaymentChannel } from "@/lib/payments/catalog";

const PRESETS = [100, 500, 2000];
const STORAGE_KEY = "bioagent-wallet-checkout-v1";
const UNKNOWN_KEY = "bioagent-wallet-unknown-request-v1";
type Channel = { id: PaymentChannel; label: string; available: boolean; mode: "live" | "sandbox" | null };
const money = (fen: number) => `¥${(fen / 100).toFixed(2)}`;

export function PayPanel({ onPaid }: { onPaid: () => void }) {
  const [amount, setAmount] = useState("100");
  const [channel, setChannel] = useState<PaymentChannel | "">("");
  const [channels, setChannels] = useState<Channel[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [checkout, setCheckout] = useState<StoredCheckout | null>(null);
  const [qrSrc, setQrSrc] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [checkedAfterUncertain, setCheckedAfterUncertain] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const requestLock = useRef(false);
  const refreshGeneration = useRef(0);
  const currentOwner = useRef("");
  const focused = useRef(true);
  const onPaidRef = useRef(onPaid);
  onPaidRef.current = onPaid;
  const selected = orders.find((order) => order.id === selectedId) ?? null;
  const activeCheckout = restoreCheckout(selected, checkout, ownerId);
  const view = presentCheckout(activeCheckout);
  const parsed = parseCnyAmount(amount);
  const selectedChannel = channels.find((item) => item.id === channel && item.available);
  const hasPending = orders.some((order) => order.status === "pending");

  const refresh = useCallback(async () => {
    if (!focused.current) return null;
    setError("");
    const generation = ++refreshGeneration.current;
    try {
      const res = await fetch("/api/payments", { headers: authHeaders(), cache: "no-store" });
      const result = await res.json().catch(() => ({})) as { ownerId?: string; orders?: Order[]; channels?: Channel[]; error?: string };
      if (!res.ok || typeof result.ownerId !== "string" || !result.ownerId || !Array.isArray(result.orders) || !Array.isArray(result.channels)) throw new Error(result.error || "订单暂时无法读取，请稍后重试。");
      if (generation !== refreshGeneration.current) return null;
      currentOwner.current = result.ownerId;
      setOwnerId(result.ownerId);
      let saved: StoredCheckout | null = null;
      try {
        const value = sessionStorage.getItem(STORAGE_KEY);
        if (value) {
          const parsed = JSON.parse(value) as StoredCheckout;
          if (parsed.ownerId === result.ownerId) saved = parsed;
          else sessionStorage.removeItem(STORAGE_KEY);
        }
      } catch { /* Invalid cached checkout is ignored. */ }
      setCheckout(saved);
      setOrders(result.orders);
      setChannels(result.channels);
      setChannel((current) => result.channels!.some((item) => item.id === current && item.available) ? current : result.channels!.find((item) => item.available)?.id ?? "");
      setSelectedId((current) => result.orders!.some((order) => order.id === current) ? current : result.orders!.find((order) => order.status === "pending")?.id ?? result.orders![0]?.id ?? "");
      return result.orders;
    } catch (e) {
      if (generation === refreshGeneration.current) {
        currentOwner.current = ""; setOwnerId(""); setCheckout(null); setQrSrc("");
        setOrders([]); setChannels([]); setChannel(""); setSelectedId("");
        setError(e instanceof Error ? e.message : "订单暂时无法读取，请稍后重试。");
      }
      return null;
    } finally { if (generation === refreshGeneration.current) setLoading(false); }
  }, []);

  useEffect(() => {
    try { if (sessionStorage.getItem(UNKNOWN_KEY)) setUncertain(true); } catch { /* no-op */ }
    const invalidate = () => {
      ++refreshGeneration.current; currentOwner.current = ""; setOwnerId("");
      setCheckout(null); setQrSrc(""); setOrders([]); setChannels([]); setChannel(""); setSelectedId(""); setCheckedAfterUncertain(false); setLoading(true);
    };
    const onBlur = () => { focused.current = false; invalidate(); };
    const onFocus = () => { if (document.hidden) return; focused.current = true; invalidate(); void refresh(); };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "zs_userId" || event.key === "zs_token" || event.key === null) { invalidate(); if (focused.current) void refresh(); }
    };
    const onVisibility = () => { if (document.hidden) onBlur(); else onFocus(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur); window.addEventListener("focus", onFocus); window.addEventListener("storage", onStorage);
    focused.current = !document.hidden;
    if (focused.current) void refresh();
    return () => { document.removeEventListener("visibilitychange", onVisibility); window.removeEventListener("blur", onBlur); window.removeEventListener("focus", onFocus); window.removeEventListener("storage", onStorage); ++refreshGeneration.current; };
  }, [refresh]);

  useEffect(() => {
    let alive = true;
    setQrSrc("");
    if (view.action === "qr" && view.codeUrl && selected?.status === "pending") {
      void toDataURL(view.codeUrl, { margin: 1, width: 220, errorCorrectionLevel: "M" })
        .then((src) => { if (alive) setQrSrc(src); })
        .catch(() => { if (alive) setError("二维码暂时无法显示，请刷新本页或核对订单状态。"); });
    }
    return () => { alive = false; };
  }, [view.action, view.codeUrl, selected?.status]);

  async function createOrder() {
    if (!parsed.ok || !selectedChannel || !ownerId || busy || requestLock.current || uncertain || (hasPending && !acknowledged)) return;
    const requestOwner = ownerId, generation = refreshGeneration.current;
    requestLock.current = true; setCheckedAfterUncertain(false);
    try { sessionStorage.setItem(UNKNOWN_KEY, "1"); } catch { /* Keep the in-memory guard if storage is unavailable. */ }
    setBusy(true); setError(""); setNotice("");
    try {
      const res = await fetch("/api/payments", { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: JSON.stringify({ channel, amountFen: parsed.amountFen }) });
      const result = await res.json().catch(() => ({})) as { error?: string; ownerId?: string; order?: Order; checkout?: CheckoutClientPayload };
      if (!res.ok || !result.order || !result.checkout) {
        setUncertain(true); setCheckedAfterUncertain(false);
        await refresh();
        setError(result.error || "订单创建结果暂不确定，请先刷新订单，避免重复支付。");
        return;
      }
      if (result.ownerId !== requestOwner || generation !== refreshGeneration.current || currentOwner.current !== requestOwner) {
        setUncertain(true); setCheckedAfterUncertain(false); setError("会话已变化，请刷新订单并核对后继续。"); return;
      }
      const order = result.order;
      const saved: StoredCheckout = { ownerId: requestOwner, orderId: order.id, channel: order.channel, amountFen: order.amountFen, mode: order.paymentMode ?? null, checkout: result.checkout };
      setOrders((current) => [order, ...current.filter((item) => item.id !== order.id)]);
      setSelectedId(order.id); setCheckout(saved); setAcknowledged(false);
      try { sessionStorage.removeItem(UNKNOWN_KEY); sessionStorage.setItem(STORAGE_KEY, JSON.stringify(saved)); } catch { /* Status remains available from the server. */ }
      setNotice("订单已创建，请按下方方式完成支付。实际到账以订单状态为准。");
    } catch {
      setUncertain(true); setCheckedAfterUncertain(false);
      setError("连接中断，订单可能已创建。请先刷新订单并核对，避免重复支付。");
    } finally { requestLock.current = false; setBusy(false); }
  }

  async function checkStatus() {
    setBusy(true); setNotice("");
    const updated = await refresh();
    if (updated) {
      if (uncertain) setCheckedAfterUncertain(true);
      const current = updated.find((order) => order.id === selectedId);
      if (current?.status === "paid") { setNotice("订单已支付，余额已请求刷新。"); onPaidRef.current(); }
      else setNotice("已刷新平台订单状态；支付平台回调可能有延迟。");
    }
    setBusy(false);
  }

  async function openCashier() {
    if (!selected || !view.payUrl || !ownerId) return;
    const expectedOwner = ownerId, expectedOrder = selected.id, expectedUrl = view.payUrl;
    setBusy(true);
    const updated = await refresh();
    const current = updated?.find((order) => order.id === expectedOrder);
    if (currentOwner.current === expectedOwner && current?.status === "pending" && restoreCheckout(current, checkout, expectedOwner)?.payUrl === expectedUrl) window.location.assign(expectedUrl);
    else setError("会话或订单状态已变化，请重新核对后支付。");
    setBusy(false);
  }

  async function confirmSandbox() {
    if (!selected || selected.status !== "pending" || !view.showSandboxConfirm || busy) return;
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/payments/${encodeURIComponent(selected.id)}/complete`, { method: "POST", headers: authHeaders() });
      const body = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok) throw new Error(body.error || "测试确认未完成，请刷新订单状态。");
      await refresh(); onPaidRef.current(); setNotice("测试订单已确认，请以订单状态与余额为准。");
    } catch (e) { setError(e instanceof Error ? e.message : "确认结果不确定，请刷新订单状态。"); }
    finally { setBusy(false); }
  }

  return (
    <section className="mt-7 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]" aria-label="充值与订单">
      <div className="space-y-5 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7">
        <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Add funds</p><h2 className="mt-2 text-xl font-semibold">充值账户</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">选择金额与支付方式，完成支付后以平台订单状态为准。</p></div>
        <fieldset disabled={busy || uncertain} className="space-y-3"><legend className="mb-3 text-sm font-medium">充值金额 <span className="font-normal text-muted-foreground">人民币</span></legend>
          <div className="grid grid-cols-3 gap-2">{PRESETS.map((value) => <button key={value} type="button" onClick={() => setAmount(String(value))} aria-pressed={amount === String(value)} className={`rounded-xl border px-3 py-3 text-sm font-semibold transition-colors ${amount === String(value) ? "border-primary bg-primary/5 text-primary" : "border-border bg-background hover:border-primary/50"}`}>¥{value.toLocaleString("zh-CN")}</button>)}</div>
          <label className="block text-xs text-muted-foreground">其他金额（¥1.00–¥50,000.00）<input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" autoComplete="off" placeholder="输入人民币金额" className="mt-2 h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary" /></label>
          {!parsed.ok && amount !== "" && <p className="text-xs text-destructive">{parsed.error}</p>}
        </fieldset>
        <fieldset disabled={busy || uncertain}><legend className="mb-3 text-sm font-medium">支付方式</legend>
          {loading ? <p className="text-sm text-muted-foreground">正在检查支付方式…</p> : <div className="grid gap-2 sm:grid-cols-2">{channels.map((item) => <button key={item.id} type="button" disabled={!item.available} onClick={() => setChannel(item.id)} aria-pressed={channel === item.id} className={`flex items-center justify-between rounded-xl border px-4 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${channel === item.id && item.available ? "border-primary bg-primary/5" : "border-border bg-background"}`}><span className="flex items-center gap-2 text-sm font-medium"><CreditCard className="h-4 w-4" />{item.label}</span><span className="text-xs text-muted-foreground">{!item.available ? "暂不可用" : item.mode === "sandbox" ? "测试模式" : "已配置"}</span></button>)}</div>}
          {!loading && !channels.some((item) => item.available) && <p className="mt-3 text-sm text-muted-foreground">当前没有可用的充值方式，请稍后再试。</p>}
          {selectedChannel?.mode === "sandbox" && <p className="mt-3 rounded-lg bg-amber-500/10 p-3 text-xs leading-5 text-amber-800 dark:text-amber-200">当前为测试模式，不会进行真实支付。</p>}
        </fieldset>
        {hasPending && <label className="flex items-start gap-2 rounded-xl bg-amber-500/10 p-3 text-xs leading-5 text-amber-900 dark:text-amber-100"><input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} className="mt-1" />已有待支付订单。创建新订单不会取消旧订单；我已核对并确认需要新建。</label>}
        <button type="button" disabled={busy || loading || uncertain || !parsed.ok || !selectedChannel || (hasPending && !acknowledged)} onClick={() => void createOrder()} className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "处理中…" : "创建充值订单"}<ArrowUpRight className="h-4 w-4" /></button>
        {uncertain && <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-5"><p>上次请求结果不确定。请刷新订单并核对；新订单可能已创建。</p><button type="button" disabled={!checkedAfterUncertain} onClick={() => { try { sessionStorage.removeItem(UNKNOWN_KEY); } catch { /* no-op */ } setUncertain(false); }} className="mt-2 font-medium underline underline-offset-4 disabled:cursor-not-allowed disabled:opacity-50">我已刷新并核对订单，继续操作</button></div>}
        <p className="flex items-start gap-2 text-xs leading-5 text-muted-foreground"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />订单状态由服务端记录。返回页面或跳转成功本身不代表付款成功。</p>
      </div>
      <aside className="rounded-2xl border border-border bg-card p-5 shadow-sm lg:sticky lg:top-6" aria-label="订单摘要">
        <div className="flex items-center justify-between gap-2"><h2 className="text-base font-semibold">订单摘要</h2><button type="button" onClick={() => void checkStatus()} disabled={busy} className="inline-flex items-center gap-1 text-xs font-medium text-primary disabled:opacity-50"><RefreshCw className="h-3.5 w-3.5" />刷新状态</button></div>
        {orders.length > 1 && <label className="mt-4 block text-xs text-muted-foreground">选择订单<select value={selectedId} onChange={(e) => setSelectedId(e.target.value)} className="mt-2 h-10 w-full rounded-lg border border-input bg-background px-2 text-sm text-foreground">{orders.map((order) => <option key={order.id} value={order.id}>{walletOrderStatus(order.status)} · {order.id.slice(-10)}</option>)}</select></label>}
        {selected ? <div className="mt-5 space-y-3 text-sm">
          <div className="flex justify-between gap-4"><span className="text-muted-foreground">订单状态</span><span className={selected.status === "paid" ? "font-medium text-emerald-600" : "font-medium"}>{walletOrderStatus(selected.status)}{selected.paymentMode === "sandbox" ? " · 测试" : ""}</span></div>
          <div className="flex justify-between gap-4"><span className="text-muted-foreground">支付方式</span><span>{CHANNEL_LABEL[selected.channel as PaymentChannel] ?? selected.channel}</span></div>
          <div className="break-all text-xs text-muted-foreground">订单号 {selected.id}</div>
          <div className="border-t border-border pt-4"><p className="text-xs text-muted-foreground">订单金额</p><p className="mt-1 text-3xl font-semibold tabular-nums">{selected.currency === "CNY" ? money(selected.amountFen) : "币种待核对"}</p></div>
          {selected.status === "paid" && <p className="flex items-center gap-2 text-xs text-emerald-600"><CheckCircle2 className="h-4 w-4" />平台已记录支付</p>}
          {selected.status === "paid" && selected.id.startsWith("cpo_") && <p className="text-xs leading-5 text-muted-foreground">此类充值的线上开票暂未接通，请保留订单号。</p>}
          {selected.status === "pending" && view.action === "qr" && qrSrc && <div><p className="mb-2 text-center text-xs text-muted-foreground">请使用对应支付应用扫描二维码</p><div className="flex justify-center rounded-xl bg-white p-3"><img src={qrSrc} alt="支付二维码" width={200} height={200} /></div></div>}
          {selected.status === "pending" && view.action === "redirect" && view.payUrl && <button type="button" disabled={busy} onClick={() => void openCashier()} className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50">前往收银台<ArrowUpRight className="h-4 w-4" /></button>}
          {selected.status === "pending" && view.showSandboxConfirm && <button type="button" disabled={busy} onClick={() => void confirmSandbox()} className="h-10 w-full rounded-xl border border-primary px-3 text-sm font-medium text-primary disabled:opacity-50">确认测试到账</button>}
          {selected.status === "pending" && !activeCheckout && <p className="rounded-lg bg-muted p-3 text-xs leading-5 text-muted-foreground">订单状态已恢复。原收银信息在当前页面不可用；请勿重复付款，先刷新状态。当前不支持取消或重新打开该订单的收银台。</p>}
          {selected.status === "pending" && activeCheckout && view.action === "none" && <p className="text-xs leading-5 text-destructive">{view.error || view.hint || "当前订单没有可用收银方式"}。请先刷新订单状态，避免重复支付。</p>}
          {selected.status === "pending" && activeCheckout && <p className="text-xs leading-5 text-muted-foreground">收银信息仅保存在当前浏览器会话中。请在支付后刷新订单状态。</p>}
        </div> : <div className="mt-5 space-y-3 text-sm">
          <div className="flex justify-between gap-4"><span className="text-muted-foreground">订单状态</span><span>{loading ? "读取中" : "尚未创建"}</span></div>
          <div className="flex justify-between gap-4"><span className="text-muted-foreground">支付方式</span><span>{selectedChannel?.label ?? "未选择"}</span></div>
          <div className="border-t border-border pt-4"><p className="text-xs text-muted-foreground">预计应付</p><p className="mt-1 text-3xl font-semibold tabular-nums">{parsed.ok ? money(parsed.amountFen) : "—"}</p></div>
          <p className="text-xs leading-5 text-muted-foreground">创建后以服务端订单金额为准。</p>
        </div>}
        {notice && <p role="status" className="mt-4 text-xs leading-5 text-emerald-700 dark:text-emerald-300">{notice}</p>}
        {error && <p role="alert" className="mt-4 flex gap-2 text-xs leading-5 text-destructive"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>}
      </aside>
    </section>
  );
}
