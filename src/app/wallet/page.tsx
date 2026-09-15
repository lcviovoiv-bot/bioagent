"use client";

import { useEffect, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import { PageNav } from "@/components/page-nav";

export default function WalletPage() {
  const [data, setData] = useState<{
    wallet?: { availableFen: number; frozenFen: number };
    ledger?: { id: string; kind: string; amountFen: number; note: string; createdAt: string }[];
  }>({});

  async function load() {
    setData(await fetch("/api/wallet", { headers: authHeaders() }).then((r) => r.json()));
  }
  useEffect(() => {
    load();
  }, []);

  return (
    <div className="mx-auto max-w-3xl px-6 py-8">
      <PageNav />
      <h1 className="mt-4 text-2xl font-semibold">钱包</h1>
      <p className="text-muted-foreground">
        可用 {((data.wallet?.availableFen ?? 0) / 100).toFixed(2)} · 冻结 {((data.wallet?.frozenFen ?? 0) / 100).toFixed(2)}{" "}
        （1 积分 = ¥1）
      </p>
      <button
        type="button"
        className="mt-3 rounded-lg bg-secondary px-3 py-1.5 text-sm text-secondary-foreground hover:bg-accent"
        onClick={async () => {
          await fetch("/api/wallet", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...authHeaders() },
            body: JSON.stringify({ amountFen: 10000 }),
          });
          await load();
        }}
      >
        演示充值 100 积分
      </button>
      <ul className="mt-6 space-y-2 text-sm text-foreground/80">
        {(data.ledger || []).map((l) => (
          <li key={l.id} className="rounded-lg border border-border bg-card px-3 py-2">
            {l.kind} · {(l.amountFen / 100).toFixed(2)} · {l.note}
          </li>
        ))}
      </ul>
    </div>
  );
}
