"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

type Order = {
  id: string;
  status: string;
  statusLabel: string;
  kind: string;
  total: string;
  items: { name: string }[];
};

export default function OpsPage() {
  const [orders, setOrders] = useState<Order[]>([]);

  function load() {
    fetch("/api/ops")
      .then((r) => r.json())
      .then(setOrders);
  }
  useEffect(() => {
    load();
  }, []);

  async function act(orderId: string, action: string) {
    const res = await fetch("/api/ops", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId, action }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error);
      return;
    }
    toast.success("已推进");
    load();
  }

  return (
    <div className="mx-auto max-w-3xl p-6">
      <h1 className="text-xl font-semibold">履约工作台</h1>
      <p className="mt-1 text-sm text-neutral-500">把待发货标为已发货，或推进检测收样/出报告。</p>
      <div className="mt-4 space-y-3">
        {orders.map((o) => (
          <div key={o.id} className="rounded-xl border bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium">
                  {o.id} · {o.statusLabel}
                </p>
                <p className="text-sm text-neutral-500">
                  {o.items.map((i) => i.name).join("、")} · {o.total}
                </p>
              </div>
              <div className="flex gap-2">
                {o.status === "pending_ship" && (
                  <Button className="bg-[#07c160]" onClick={() => act(o.id, "ship")}>
                    发货
                  </Button>
                )}
                {o.status === "awaiting_sample" && (
                  <Button onClick={() => act(o.id, "receive_sample")}>收样并开始检测</Button>
                )}
                {o.status === "in_testing" && (
                  <Button onClick={() => act(o.id, "finish_test")}>出报告</Button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
