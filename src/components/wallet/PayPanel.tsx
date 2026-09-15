"use client";

import { useState } from "react";
import { authHeaders } from "@/lib/client-auth";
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

export function PayPanel({ onPaid }: { onPaid: () => void }) {
  const [amountFen, setAmountFen] = useState(10000);
  const [channel, setChannel] = useState<PaymentChannel>("wechat");
  const [instrument, setInstrument] = useState<UnionPayInstrument>("checkout");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [hint, setHint] = useState("");
  const [pending, setPending] = useState<Order | null>(null);

  const plan = CHANNEL_PLAN[channel];

  async function createOrder() {
    setBusy(true);
    setError("");
    setHint("");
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
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "下单失败");
        return;
      }
      setPending(data.order);
      setHint(data.checkout?.hint || "");
    } finally {
      setBusy(false);
    }
  }

  async function confirmSandbox() {
    if (!pending) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/payments/${pending.id}/complete`, {
        method: "POST",
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "确认失败");
        return;
      }
      setPending(null);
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
        对接微信支付、支付宝、企业微信、云闪付。云闪付一条银联通道即可使用储蓄卡、信用卡、公务卡，不必按卡种重复入网。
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
            <div className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{CHANNEL_PLAN[id].blurb}</div>
          </button>
        ))}
      </div>

      {channel === "unionpay" && (
        <div className="mt-3">
          <div className="text-xs text-muted-foreground">云闪付付款工具（同一银联商户号）</div>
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
            公务卡是银联标准贷记卡，走云闪付收银台即可。高校报销请保留发票与签购要素（交易时间、卡号后四位、授权号）。单位公务卡可能限制部分 MCC，入网时请向收单机构确认。
          </p>
        </div>
      )}

      <div className="mt-3 rounded-lg border border-border bg-muted/50 p-3 text-[11px] leading-relaxed text-muted-foreground">
        <div>生产产品：{plan.liveProduct}</div>
        <div className="mt-1">PC：{plan.scenes.pc}</div>
        <div className="mt-1">通知：{plan.notifyPath}</div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void createOrder()}
          className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm text-white hover:bg-sky-500 disabled:opacity-50"
        >
          {busy ? "处理中…" : "创建支付单"}
        </button>
        {pending && pending.status === "pending" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void confirmSandbox()}
            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            沙箱确认到账
          </button>
        )}
      </div>
      {pending && (
        <p className="mt-2 text-xs text-muted-foreground">
          订单 {pending.id} · {(pending.amountFen / 100).toFixed(2)} 积分 ·{" "}
          {CHANNEL_LABEL[pending.channel as PaymentChannel] ?? pending.channel}
        </p>
      )}
      {hint && <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-300">{hint}</p>}
      {error && <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{error}</p>}
    </section>
  );
}
