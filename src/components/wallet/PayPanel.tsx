"use client";

import { useState } from "react";
import { toDataURL } from "qrcode";
import { authHeaders } from "@/lib/client-auth";
import {
  presentCheckout,
  type CheckoutClientPayload,
  type CheckoutPresentation,
} from "@/lib/payments/checkout-client";
import {
  CHANNEL_LABEL,
  CHANNEL_PLAN,
  PAYMENT_CHANNELS,
  UNIONPAY_INSTRUMENT_LABEL,
  UNIONPAY_INSTRUMENTS,
  type PaymentChannel,
  type UnionPayInstrument,
} from "@/lib/payments/catalog";

const PRESETS = [10000, 50000, 200000];

type Order = {
  id: string;
  channel: string;
  instrument: string;
  amountFen: number;
  status: string;
  note: string;
};

type CreateOrderResponse = {
  error?: string;
  order?: Order;
  checkout?: CheckoutClientPayload;
};

function openCashier(payUrl: string) {
  window.location.assign(payUrl);
}

export function PayPanel({ onPaid }: { onPaid: () => void }) {
  const [amountFen, setAmountFen] = useState(10000);
  const [channel, setChannel] = useState<PaymentChannel>("wechat");
  const [instrument, setInstrument] = useState<UnionPayInstrument>("checkout");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [hint, setHint] = useState("");
  const [pending, setPending] = useState<Order | null>(null);
  const [checkout, setCheckout] = useState<CheckoutClientPayload | null>(null);
  const [qrSrc, setQrSrc] = useState("");
  const view: CheckoutPresentation = presentCheckout(checkout);

  async function createOrder() {
    setBusy(true);
    setError("");
    setHint("");
    setPending(null);
    setCheckout(null);
    setQrSrc("");
    try {
      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          channel,
          instrument: channel === "unionpay" ? instrument : undefined,
          amountFen,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as CreateOrderResponse;
      if (!res.ok) {
        setError(data.error || "下单失败");
        return;
      }
      const next = presentCheckout(data.checkout);
      let image = "";
      if (next.action === "qr" && next.codeUrl) {
        try {
          image = await toDataURL(next.codeUrl, { margin: 1, width: 220, errorCorrectionLevel: "M" });
        } catch {
          setError("二维码生成失败，请重新创建支付单。");
        }
      }
      setPending(data.order ?? null);
      setCheckout(data.checkout ?? null);
      setQrSrc(image);
      setHint(next.hint);
      if (next.error) setError(next.error);
      if (next.action === "redirect" && next.payUrl) {
        openCashier(next.payUrl);
      }
    } finally {
      setBusy(false);
    }
  }

  async function confirmSandbox() {
    if (!pending || !view.showSandboxConfirm) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/payments/${pending.id}/complete`, {
        method: "POST",
        headers: authHeaders(),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || "确认失败");
        return;
      }
      setPending(null);
      setCheckout(null);
      setQrSrc("");
      setHint("已入账，积分到钱包可用余额。");
      onPaid();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-6 rounded-xl border border-border bg-card p-4 shadow-sm">
      <h2 className="text-sm font-medium text-foreground">充值支付</h2>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        1 积分 = ¥1，支付完成后积分自动到账。请选择充值金额与支付方式。
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        {PRESETS.map((fen) => (
          <button
            key={fen}
            type="button"
            onClick={() => setAmountFen(fen)}
            className={
              amountFen === fen
                ? "rounded-lg bg-sky-600 px-3 py-1.5 text-xs text-white"
                : "rounded-lg bg-secondary px-3 py-1.5 text-xs text-secondary-foreground hover:bg-accent"
            }
          >
            {(fen / 100).toFixed(0)} 积分
          </button>
        ))}
      </div>
      <label className="mt-3 block text-xs text-muted-foreground">
        自定义金额（积分）
        <input
          type="number"
          min={1}
          step={1}
          value={amountFen / 100}
          onChange={(e) => setAmountFen(Math.max(1, Math.round(Number(e.target.value) * 100)))}
          className="mt-1 w-40 rounded-lg border border-input bg-background px-2 py-1 text-sm text-foreground"
        />
      </label>

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {PAYMENT_CHANNELS.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => setChannel(id)}
            className={
              channel === id
                ? "rounded-xl border border-sky-500 bg-sky-50 px-3 py-2 text-left dark:bg-sky-500/10"
                : "rounded-xl border border-border bg-background px-3 py-2 text-left hover:border-sky-300 dark:hover:border-sky-700"
            }
          >
            <div className="text-sm text-foreground">{CHANNEL_LABEL[id]}</div>
            <div className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{CHANNEL_PLAN[id].userBlurb}</div>
          </button>
        ))}
      </div>

      {channel === "unionpay" && (
        <div className="mt-3">
          <div className="text-xs text-muted-foreground">选择付款方式</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {UNIONPAY_INSTRUMENTS.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setInstrument(id)}
                className={
                  instrument === id
                    ? "rounded-full bg-sky-600 px-3 py-1 text-xs text-white"
                    : "rounded-full bg-secondary px-3 py-1 text-xs text-secondary-foreground hover:bg-accent"
                }
              >
                {UNIONPAY_INSTRUMENT_LABEL[id]}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-amber-800 dark:text-amber-200/80">
            如需报销，请保留发票与支付凭证（交易时间、卡号后四位、授权号）。
          </p>
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void createOrder()}
          className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm text-white hover:bg-sky-500 disabled:opacity-50"
        >
          {busy ? "处理中…" : "创建支付单"}
        </button>
        {pending?.status === "pending" && view.showSandboxConfirm && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void confirmSandbox()}
            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            沙箱确认到账
          </button>
        )}
        {view.action === "redirect" && view.payUrl && (
          <a
            href={view.payUrl}
            className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm text-white hover:bg-sky-500"
          >
            前往收银台完成支付
          </a>
        )}
      </div>
      {pending && (
        <p className="mt-2 text-xs text-muted-foreground">
          订单 {pending.id} · {(pending.amountFen / 100).toFixed(2)} 积分 ·{" "}
          {CHANNEL_LABEL[pending.channel as PaymentChannel] ?? pending.channel}
        </p>
      )}
      {view.action === "qr" && qrSrc && (
        <div className="mt-3">
          {/* Generated data-URL; next/image does not accept a payment code minted in the browser. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={qrSrc}
            alt="支付二维码"
            width={220}
            height={220}
            className="rounded-lg border border-border bg-white p-2"
          />
        </div>
      )}
      {hint && <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-300">{hint}</p>}
      {error && <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{error}</p>}
    </section>
  );
}
