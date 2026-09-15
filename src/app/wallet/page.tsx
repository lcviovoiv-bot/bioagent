"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { authHeaders } from "@/lib/client-auth";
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
      <Link href="/" className="text-sm text-sky-400">
        ← 工作台
      </Link>
      <h1 className="mt-4 text-2xl font-semibold">钱包</h1>
      <p className="text-slate-400">
        可用 {((data.wallet?.availableFen ?? 0) / 100).toFixed(2)} · 冻结 {((data.wallet?.frozenFen ?? 0) / 100).toFixed(2)}{" "}
        （1 积分 = ¥1）
      </p>
      <PayPanel onPaid={() => void load()} />
      <ul className="mt-6 space-y-2 text-sm text-slate-300">
        {(data.ledger || []).map((l) => (
          <li key={l.id} className="rounded-lg border border-slate-800 px-3 py-2">
            {l.kind} · {(l.amountFen / 100).toFixed(2)} · {l.note}
          </li>
        ))}
      </ul>
    </div>
  );
}
