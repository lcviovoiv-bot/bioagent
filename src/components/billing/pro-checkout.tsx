"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Check, CheckCircle2, Cpu, Gauge, Loader2, QrCode, Rocket, ShieldCheck, Workflow } from "lucide-react";
import { toDataURL } from "qrcode";
import { authHeaders } from "@/lib/client-auth";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { PRO_PRICE_FEN, type ProCycle } from "@/lib/billing/pro-plans";

type Channel = { id: string; label: string; available: boolean; mode: "live" | "sandbox" | null };
type Order = { id: string; amountFen: number; status: string; channel: string };
type Checkout = {
  mode: "sandbox" | "qr" | "redirect";
  hint: string;
  payUrl?: string;
  codeUrl?: string;
  product?: string;
};
type ProStatus = {
  plan: "free" | "pro";
  active: boolean;
  subscription: { endsAt: string; cycle: ProCycle } | null;
  usage: { points: number; limitPoints: number; percent: number };
};

const FEATURES = [
  { icon: Gauge, zh: "10倍于免费版的每日使用限额", en: "10x the free daily usage allowance" },
  { icon: Workflow, zh: "更多并发会话容量", en: "More concurrent sessions" },
  { icon: Cpu, zh: "HPC作业优先访问", en: "Priority HPC access" },
  { icon: Check, zh: "随时取消", en: "Cancel anytime" },
];

const money = (fen: number) =>
  `¥${(fen / 100).toLocaleString("zh-CN", {
    minimumFractionDigits: fen % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;

export function ProCheckout({ initialCycle }: { initialCycle: ProCycle }) {
  const { locale } = useI18n();
  const en = locale === "en";
  const [cycle, setCycle] = useState<ProCycle>(initialCycle);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [channel, setChannel] = useState<string>("");
  const [status, setStatus] = useState<ProStatus | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [qrSrc, setQrSrc] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [paid, setPaid] = useState(false);
  const [unauthorized, setUnauthorized] = useState(false);
  const pollRef = useRef<number | null>(null);

  const amountFen = PRO_PRICE_FEN[cycle];
  const selectedChannel = channels.find((item) => item.id === channel && item.available) ?? null;

  const loadStatus = useCallback(async () => {
    const res = await fetch("/api/pro/subscription", { headers: authHeaders(), cache: "no-store" });
    if (res.status === 401) {
      setUnauthorized(true);
      return null;
    }
    if (!res.ok) return null;
    const data = (await res.json()) as ProStatus;
    setStatus(data);
    if (data.active) setPaid(true);
    return data;
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [paymentRes] = await Promise.all([
          fetch("/api/payments", { headers: authHeaders(), cache: "no-store" }),
          loadStatus(),
        ]);
        if (paymentRes.status === 401) {
          setUnauthorized(true);
          return;
        }
        if (paymentRes.ok) {
          const data = (await paymentRes.json()) as { channels?: Channel[] };
          if (!alive) return;
          const usable = (data.channels ?? []).filter((item) => item.id === "alipay" || item.id === "wechat");
          setChannels(usable);
          setChannel(usable.find((item) => item.available)?.id ?? usable[0]?.id ?? "");
        }
      } catch {
        if (alive) setError(en ? "Unable to load payment methods." : "支付方式加载失败，请刷新重试。");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [en, loadStatus]);

  useEffect(() => {
    let alive = true;
    if (checkout?.mode === "qr" && checkout.codeUrl && order?.status === "pending") {
      void toDataURL(checkout.codeUrl, { margin: 1, width: 220, errorCorrectionLevel: "M" })
        .then((src) => {
          if (alive) setQrSrc(src);
        })
        .catch(() => {
          if (alive) setError(en ? "Unable to render the QR code. Refresh and try again." : "二维码生成失败，请刷新后重试。");
        });
    }
    return () => {
      alive = false;
    };
  }, [checkout?.mode, checkout?.codeUrl, order?.status, en]);

  useEffect(() => {
    if (!order || order.status !== "pending") return;
    const timer = window.setInterval(() => {
      void loadStatus().then((data) => {
        if (data?.active) {
          setPaid(true);
          setNotice(en ? "Pro is active. Your subscription is ready." : "Pro 已开通，订阅立即生效。");
          setOrder((current) => (current ? { ...current, status: "paid" } : current));
        }
      });
    }, 4000);
    pollRef.current = timer;
    return () => window.clearInterval(timer);
  }, [order, loadStatus, en]);

  const priceLabel = useMemo(
    () => (cycle === "annual" ? (en ? "¥83.34 /mo · billed ¥1,000 yearly" : "¥83.34/月 · 年付 ¥1,000") : en ? "¥100 /mo" : "¥100/月"),
    [cycle, en],
  );

  async function createOrder() {
    if (!selectedChannel || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    setPaid(false);
    try {
      const res = await fetch("/api/pro/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ cycle, channel: selectedChannel.id }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        order?: Order;
        checkout?: Checkout;
      };
      if (!res.ok || !data.order || !data.checkout) {
        throw new Error(data.error || (en ? "Unable to create the order." : "订单创建失败，请稍后重试。"));
      }
      setOrder(data.order);
      setCheckout(data.checkout);
      setNotice(
        data.checkout.mode === "qr"
          ? en ? "Scan the QR code to pay. Pro activates after the payment callback." : "请扫码完成支付；支付成功后 Pro 自动开通。"
          : en ? "Continue in the payment window. Pro activates after the callback." : "请在支付页面完成付款；成功后 Pro 自动开通。",
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : en ? "Unable to create the order." : "订单创建失败，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  async function confirmSandbox() {
    if (!order || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/payments/${encodeURIComponent(order.id)}/complete`, {
        method: "POST",
        headers: authHeaders(),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "确认失败");
      }
      await loadStatus();
      setPaid(true);
      setOrder({ ...order, status: "paid" });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "确认失败，请刷新订单状态。");
    } finally {
      setBusy(false);
    }
  }

  if (unauthorized) {
    return (
      <div className="mx-auto max-w-md py-24 text-center">
        <h1 className="text-2xl font-semibold">{en ? "Sign in to upgrade" : "登录后升级到 Pro"}</h1>
        <p className="mt-3 text-sm text-muted-foreground">{en ? "Your subscription is tied to your account." : "订阅与账户绑定，请先登录。"}</p>
        <Link href="/login?next=/upgrade" className="mt-6 inline-flex h-10 items-center rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground">
          {en ? "Sign in" : "去登录"}
        </Link>
      </div>
    );
  }

  if (paid && status?.active) {
    return (
      <div className="mx-auto max-w-xl py-16">
        <div className="rounded-2xl border border-border bg-card p-8 text-center shadow-sm">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <CheckCircle2 className="h-6 w-6" />
          </span>
          <h1 className="mt-5 text-2xl font-semibold">{en ? "Pro is active" : "Pro 已开通"}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {status.subscription
              ? en
                ? `Your Pro term runs until ${new Date(status.subscription.endsAt).toLocaleDateString("en-US")}.`
                : `当前 Pro 有效期至 ${new Date(status.subscription.endsAt).toLocaleDateString("zh-CN")}。`
              : en ? "Your subscription is ready." : "订阅已生效。"}
          </p>
          <div className="mt-6 grid gap-2 sm:grid-cols-2">
            <Link href="/settings?section=billing" className="inline-flex h-10 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">
              {en ? "Back to billing" : "返回用量与账单"}
            </Link>
            <button
              type="button"
              onClick={() => {
                setPaid(false);
                setOrder(null);
                setCheckout(null);
              }}
              className="inline-flex h-10 items-center justify-center rounded-md border border-input px-4 text-sm font-medium hover:bg-accent"
            >
              {en ? "Renew or extend" : "续订 / 延长"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="py-4">
      <Link href="/settings?section=billing" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" />
        {en ? "Back to billing" : "返回用量与账单"}
      </Link>

      <header className="mt-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">BioAgent · Pro</p>
          <h1 className="mt-2 flex items-center gap-2 text-3xl font-semibold tracking-tight">
            <Rocket className="h-6 w-6 text-primary" />
            {en ? "Upgrade to Pro" : "升级到 Pro"}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {en
              ? "Billed in CNY at the same numeric price as the reference: ¥100/month or ¥1,000/year (two months free). Pro activates immediately after payment."
              : "按人民币同额计费：¥100/月，或 ¥1,000/年（送 2 个月）。付款成功后立即开通。"}
          </p>
        </div>
      </header>

      <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(320px,0.9fr)]">
        <section aria-label={en ? "Plan" : "套餐"} className="rounded-2xl border border-border bg-card p-6 shadow-sm">
          <div role="radiogroup" aria-label={en ? "Billing period" : "计费周期"} className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              role="radio"
              aria-checked={cycle === "monthly"}
              onClick={() => {
                setCycle("monthly");
                setOrder(null);
                setCheckout(null);
              }}
              className={cn(
                "relative rounded-xl border px-4 py-3 text-left transition-colors",
                cycle === "monthly" ? "border-primary ring-2 ring-primary bg-primary/5" : "border-border hover:border-foreground/40",
              )}
            >
              <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                <span className={cn("flex h-4 w-4 items-center justify-center rounded-full border", cycle === "monthly" ? "border-foreground" : "border-muted-foreground/50")}>
                  {cycle === "monthly" && <span className="h-2 w-2 rounded-full bg-foreground" />}
                </span>
                {en ? "Monthly" : "按月"}
              </span>
              <span className="mt-1.5 block text-2xl font-bold">
                ¥100<span className="text-sm font-normal text-muted-foreground">{en ? " /mo" : " /月"}</span>
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{en ? "Billed monthly" : "按月计费"}</span>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={cycle === "annual"}
              onClick={() => {
                setCycle("annual");
                setOrder(null);
                setCheckout(null);
              }}
              className={cn(
                "relative rounded-xl border px-4 py-3 text-left transition-colors",
                cycle === "annual" ? "border-primary ring-2 ring-primary bg-primary/5" : "border-border hover:border-foreground/40",
              )}
            >
              <span className="absolute -top-2.5 right-3 rounded-full border border-border bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground">
                {en ? "Best value" : "最超值"}
              </span>
              <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                <span className={cn("flex h-4 w-4 items-center justify-center rounded-full border", cycle === "annual" ? "border-foreground" : "border-muted-foreground/50")}>
                  {cycle === "annual" && <span className="h-2 w-2 rounded-full bg-foreground" />}
                </span>
                {en ? "Yearly" : "按年"}
              </span>
              <span className="mt-1.5 block text-2xl font-bold">
                ¥83.34<span className="text-sm font-normal text-muted-foreground">{en ? " /mo" : " /月"}</span>
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{en ? "¥1,000/year · 2 months free" : "¥1,000/年 · 免费 2 个月"}</span>
            </button>
          </div>

          <ul className="mt-6 space-y-3 text-sm text-foreground/85">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <li key={feature.zh} className="flex items-start gap-3">
                  <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{en ? feature.en : feature.zh}</span>
                </li>
              );
            })}
          </ul>

          {status ? (
            <div className="mt-6 rounded-xl border border-border/70 bg-muted/30 p-4 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">{en ? "Today's usage" : "今日用量"}</span>
                <span className="font-medium tabular-nums">
                  {status.usage.points} / {status.usage.limitPoints} {en ? "points" : "积分"}
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-secondary">
                <div className="h-full bg-primary" style={{ width: `${Math.max(status.usage.percent, 2)}%` }} />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {en
                  ? "Usage is metered from the underlying LLM and compute; five points equal one fen-equivalent. Resets at 00:00 Asia/Shanghai."
                  : "用量按底层 LLM 与算力实际消耗计量，5 积分 = 1 分钱等值用量；每天 00:00（Asia/Shanghai）重置。"}
              </p>
            </div>
          ) : null}
        </section>

        <aside className="rounded-2xl border border-border bg-card p-6 shadow-sm lg:sticky lg:top-6" aria-label={en ? "Order summary" : "订单摘要"}>
          <h2 className="text-lg font-semibold">{en ? "Order summary" : "订单摘要"}</h2>
          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{en ? "Plan" : "套餐"}</dt>
              <dd className="font-medium">BioAgent Pro</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{en ? "Billing" : "计费周期"}</dt>
              <dd className="font-medium">{cycle === "annual" ? (en ? "Yearly" : "按年") : en ? "Monthly" : "按月"}</dd>
            </div>
            <div className="flex justify-between gap-4 border-t border-border pt-3">
              <dt className="text-muted-foreground">{en ? "Due today" : "本次应付"}</dt>
              <dd className="text-xl font-semibold tabular-nums">{money(amountFen)}</dd>
            </div>
          </dl>
          <p className="mt-1 text-xs text-muted-foreground">{priceLabel}</p>

          <h3 className="mt-6 text-sm font-medium">{en ? "Payment method" : "支付方式"}</h3>
          {loading ? (
            <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {en ? "Checking payment methods…" : "正在检查支付方式…"}
            </p>
          ) : channels.length === 0 ? (
            <p className="mt-2 text-sm text-destructive">{en ? "No payment method is available right now." : "当前没有可用的支付方式，请稍后再试。"}</p>
          ) : (
            <div className="mt-2 grid gap-2">
              {channels.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={!item.available || busy || Boolean(order)}
                  aria-pressed={channel === item.id}
                  onClick={() => setChannel(item.id)}
                  className={cn(
                    "flex items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                    channel === item.id && item.available ? "border-primary bg-primary/5" : "border-border bg-background",
                  )}
                >
                  <span className="flex items-center gap-2 text-sm font-medium">
                    <span className="flex h-5 w-5 items-center justify-center rounded bg-muted text-[10px] font-bold text-foreground">
                      {item.id === "alipay" ? "支" : "微"}
                    </span>
                    {item.label}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {!item.available ? (en ? "Unavailable" : "暂不可用") : item.mode === "sandbox" ? (en ? "Test mode" : "测试模式") : en ? "Available" : "可用"}
                  </span>
                </button>
              ))}
            </div>
          )}

          {!order ? (
            <button
              type="button"
              disabled={busy || loading || !selectedChannel}
              onClick={() => void createOrder()}
              className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUpRight className="h-4 w-4" />}
              {en ? "Add payment method and pay" : "添加付款方式并支付"}
            </button>
          ) : null}

          {notice ? <p role="status" className="mt-4 text-xs leading-5 text-emerald-700 dark:text-emerald-300">{notice}</p> : null}
          {error ? <p role="alert" className="mt-4 text-xs leading-5 text-destructive">{error}</p> : null}

          {order && order.status === "pending" ? (
            <div className="mt-4 rounded-xl border border-border/70 bg-background p-3">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{en ? "Order" : "订单"}</span>
                <span className="font-mono">{order.id.slice(-10)}</span>
              </div>
              {checkout?.mode === "qr" && qrSrc ? (
                <div className="mt-3">
                  <p className="mb-2 text-center text-xs text-muted-foreground">{en ? "Scan with the selected app" : "请使用所选支付应用扫码"}</p>
                  <div className="flex justify-center rounded-lg bg-white p-3">
                    {/* eslint-disable-next-line @next/next/no-img-element -- data: QR, no optimizer needed */}
                    <img src={qrSrc} alt={en ? "Payment QR code" : "支付二维码"} width={200} height={200} />
                  </div>
                </div>
              ) : null}
              {checkout?.mode === "redirect" && checkout.payUrl ? (
                <button
                  type="button"
                  onClick={() => checkout.payUrl && window.location.assign(checkout.payUrl)}
                  className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"
                >
                  {en ? "Open payment page" : "前往支付页面"}
                  <ArrowUpRight className="h-4 w-4" />
                </button>
              ) : null}
              {checkout?.mode === "sandbox" ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void confirmSandbox()}
                  className="mt-3 h-10 w-full rounded-md border border-primary px-3 text-sm font-medium text-primary"
                >
                  {en ? "Confirm test payment" : "确认测试到账"}
                </button>
              ) : null}
              {checkout?.mode === "qr" && !qrSrc ? (
                <p className="mt-3 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                  <QrCode className="h-4 w-4" />
                  {en ? "Preparing the QR code…" : "正在生成二维码…"}
                </p>
              ) : null}
              <p className="mt-3 text-[11px] leading-4 text-muted-foreground">
                {en
                  ? "Returning to this page does not by itself mean payment succeeded; the platform order status is authoritative."
                  : "返回本页不代表付款成功，以平台订单状态为准。"}
              </p>
            </div>
          ) : null}

          <p className="mt-4 flex items-start gap-2 text-xs leading-5 text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            {en
              ? "Paid by Alipay or WeChat Pay. This is a one-off term purchase; renewal is manual and never auto-charges."
              : "支持支付宝与微信支付。本次为一次性购买 30/365 天，不会自动续费。"}
          </p>
        </aside>
      </div>
    </div>
  );
}
