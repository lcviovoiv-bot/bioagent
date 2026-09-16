"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { authHeaders } from "@/lib/client-auth";
import { PageNav } from "@/components/page-nav";
import { PayPanel } from "@/components/wallet/PayPanel";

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
      <div className="mt-3">
        <Link
          href="/invoices"
          className="inline-flex rounded-lg bg-sky-700 px-3 py-1.5 text-sm text-white hover:bg-sky-600"
        >
          开票
        </Link>
      </div>
      <PayPanel onPaid={() => void load()} />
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
