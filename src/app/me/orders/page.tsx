"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PhoneShell } from "@/components/mini/PhoneShell";
import { apiFetch } from "@/lib/session";
import { Suspense } from "react";

type Order = { id: string; statusLabel: string; total: string; items: { name: string }[]; kind: string };

const FILTERS = [
  { key: "all", label: "全部" },
  { key: "pending_pay", label: "待付款" },
  { key: "pending_ship", label: "待发货" },
  { key: "pending_receive", label: "待收货" },
  { key: "completed", label: "已完成" },
];

function OrdersInner() {
  const sp = useSearchParams();
  const status = sp.get("status") || "all";
  const [orders, setOrders] = useState<Order[] | null>(null);

  useEffect(() => {
    apiFetch(`/api/orders?status=${status === "all" ? "" : status}`)
      .then((r) => r.json())
      .then(setOrders);
  }, [status]);

  return (
    <PhoneShell title="我的订单">
      <div className="flex gap-2 overflow-x-auto px-3 py-2">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={f.key === "all" ? "/me/orders" : `/me/orders?status=${f.key}`}
            className={`pressable shrink-0 rounded-full px-3 py-1.5 text-[13px] ${status === f.key ? "bg-[#1c1c1e] text-white" : "bg-white text-[#1c1c1e]"}`}
          >
            {f.label}
          </Link>
        ))}
      </div>
      <div className="space-y-2 px-3 pb-8">
        {orders && orders.length === 0 && (
          <div className="rounded-xl bg-white p-8 text-center text-sm text-neutral-500">
            该状态下暂无订单。
            <Link href="/" className="mt-2 block text-[#007aff]">
              去找客服下单
            </Link>
          </div>
        )}
        {orders?.map((o) => (
          <Link key={o.id} href={`/me/orders/${o.id}`} className="pressable block rounded-[14px] bg-white p-4">
            <div className="flex justify-between text-sm">
              <span>{o.id}</span>
              <span className="text-[#007aff]">{o.statusLabel}</span>
            </div>
            <p className="mt-2 text-neutral-600">{o.items.map((i) => i.name).join("、")}</p>
            <p className="mt-1 text-right text-[17px] font-semibold tabular-nums">{o.total}</p>
          </Link>
        ))}
      </div>
    </PhoneShell>
  );
}

export default function OrdersPage() {
  return (
    <Suspense>
      <OrdersInner />
    </Suspense>
  );
}
