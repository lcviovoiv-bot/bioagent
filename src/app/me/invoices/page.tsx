"use client";

import { useEffect, useState } from "react";
import { PhoneShell } from "@/components/mini/PhoneShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { yuanLabel } from "@/lib/format";

type Inv = { id: string; type: string; title: string; status: string; amountFen: number; email: string };
type Order = { id: string; status: string; total: string };

export default function InvoicesPage() {
  const [list, setList] = useState<Inv[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderId, setOrderId] = useState("");
  const [type, setType] = useState("normal");
  const [email, setEmail] = useState("linyan@demo.edu.cn");

  useEffect(() => {
    fetch("/api/invoices")
      .then((r) => r.json())
      .then(setList);
    fetch("/api/orders")
      .then((r) => r.json())
      .then(setOrders);
  }, []);

  async function submit() {
    const res = await fetch("/api/invoices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId: orderId || undefined, type, email }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "失败");
      return;
    }
    toast.success("已开具（演示）");
    setList((l) => [data, ...l]);
  }

  return (
    <PhoneShell title="申请开票">
      <div className="space-y-3 p-3 pb-10">
        <div className="space-y-2 rounded-xl bg-white p-4 text-sm">
          <p>抬头默认课题组单位，专票使用已登记税号。</p>
          <select
            className="w-full rounded border p-2"
            value={orderId}
            onChange={(e) => setOrderId(e.target.value)}
          >
            <option value="">不关联订单</option>
            {orders
              .filter((o) => o.status !== "pending_pay")
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.id} {o.total}
                </option>
              ))}
          </select>
          <select className="w-full rounded border p-2" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="normal">电子普通发票</option>
            <option value="special">增值税专用发票</option>
          </select>
          <Input value={email} onChange={(e) => setEmail(e.target.value)} />
          <Button className="pressable rounded-full bg-[#007aff]" onClick={submit}>
            提交开票
          </Button>
        </div>
        {list.length === 0 && <p className="text-center text-sm text-neutral-500">暂无发票记录</p>}
        {list.map((i) => (
          <div key={i.id} className="rounded-xl bg-white p-4 text-sm">
            <p>
              {i.type === "special" ? "专票" : "普票"} · {i.status === "issued" ? "已开具" : i.status}
            </p>
            <p className="text-neutral-500">
              {i.title} · {yuanLabel(i.amountFen)} · {i.email}
            </p>
          </div>
        ))}
      </div>
    </PhoneShell>
  );
}
