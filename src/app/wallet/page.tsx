"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownLeft, LockKeyhole, WalletCards } from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { PageNav } from "@/components/page-nav";
import { PayPanel } from "@/components/wallet/PayPanel";

type WalletData = {
  wallet?: { availableFen: number; frozenFen: number };
  ledger?: { id: string; kind: string; amountFen: number; note: string; createdAt: string }[];
};
const money = (fen: number) => `¥${(fen / 100).toFixed(2)}`;

export default function WalletPage() {
  const [data, setData] = useState<WalletData | null>(null);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const focused = useRef(true);
  const load = useCallback(async () => {
    if (!focused.current) return;
    const current = ++generation.current;
    try {
      const response = await fetch("/api/wallet", { headers: authHeaders(), cache: "no-store" });
      if (!response.ok) throw new Error("余额暂时无法读取，请稍后重试。");
      const next = await response.json() as WalletData;
      if (!next.wallet || !Number.isSafeInteger(next.wallet.availableFen) || !Number.isSafeInteger(next.wallet.frozenFen)) throw new Error("余额暂时无法读取，请稍后重试。");
      if (current !== generation.current) return;
      setData(next);
      setError("");
    } catch {
      if (current !== generation.current) return;
      setData(null);
      setError("余额暂时无法读取，请稍后重试。");
    }
  }, []);
  useEffect(() => {
    const invalidate = () => { ++generation.current; setData(null); setError(""); };
    const onBlur = () => { focused.current = false; invalidate(); };
    const onFocus = () => { if (document.hidden) return; focused.current = true; invalidate(); void load(); };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "zs_userId" || event.key === "zs_token" || event.key === null) { invalidate(); if (focused.current) void load(); }
    };
    const onVisibility = () => { if (document.hidden) onBlur(); else onFocus(); };
    window.addEventListener("blur", onBlur); window.addEventListener("focus", onFocus); window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisibility);
    focused.current = !document.hidden;
    if (focused.current) void load();
    return () => { ++generation.current; window.removeEventListener("blur", onBlur); window.removeEventListener("focus", onFocus); window.removeEventListener("storage", onStorage); document.removeEventListener("visibilitychange", onVisibility); };
  }, [load]);

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-7 sm:px-6 lg:px-8">
      <PageNav />
      <header className="mb-7 mt-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">BioAgent · Wallet</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">预付额度与充值</h1>
          <p className="mt-2 text-sm text-muted-foreground">预付余额与 Free / Pro 订阅日额度分开管理。充值使用人民币支付。</p>
        </div>
        <a href="/invoices" className="text-sm font-medium text-primary underline-offset-4 hover:underline">查看发票与账单 →</a>
      </header>
      <section aria-label="预付余额" className="grid overflow-hidden rounded-2xl border border-border bg-card shadow-sm sm:grid-cols-2">
        <div className="p-6 sm:p-7">
          <div className="flex items-center gap-2 text-sm text-muted-foreground"><WalletCards className="h-4 w-4" />账户钱包可用余额</div>
          <div className="mt-3 text-3xl font-semibold tabular-nums tracking-tight">{data?.wallet ? money(data.wallet.availableFen) : "—"}</div>
          <p className="mt-2 text-xs text-muted-foreground">人民币预付余额；独立于订阅日额度。</p>
        </div>
        <div className="border-t border-border bg-muted/30 p-6 sm:border-l sm:border-t-0 sm:p-7">
          <div className="flex items-center gap-2 text-sm text-muted-foreground"><LockKeyhole className="h-4 w-4" />冻结余额</div>
          <div className="mt-3 text-3xl font-semibold tabular-nums tracking-tight">{data?.wallet ? money(data.wallet.frozenFen) : "—"}</div>
          <p className="mt-2 text-xs text-muted-foreground">为执行中的任务预留，结算后更新。</p>
        </div>
      </section>
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">当前账本按用户账户记录余额。工作区级 API 预付隔离、余额不足时的 payment_required 响应及充值后的任务续跑尚未接入。</p>
      {error && <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 text-sm text-destructive">{error}<button type="button" onClick={() => void load()} className="underline underline-offset-4">重试</button></div>}
      <PayPanel onPaid={() => void load()} />
      <section className="mt-8" aria-label="账户流水">
        <div className="flex items-center gap-2"><ArrowDownLeft className="h-4 w-4 text-primary" /><h2 className="text-lg font-semibold">最近流水</h2></div>
        {data && !(data.ledger?.length) && <p className="mt-3 rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">暂无账户流水。</p>}
        {!!data?.ledger?.length && <ul className="mt-3 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {data.ledger.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-sm">
            <div><p className="font-medium">{item.note || item.kind}</p><p className="mt-1 text-xs text-muted-foreground">{new Date(item.createdAt).toLocaleString("zh-CN")}</p></div>
            <span className="font-medium tabular-nums">{money(item.amountFen)}</span>
          </li>)}
        </ul>}
      </section>
    </div>
  );
}
