"use client";

import { useEffect, useState } from "react";
import { PhoneShell } from "@/components/mini/PhoneShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";

type Row = { id: string; status: string; reply: string; reason: string; orderId: string };
type Order = { id: string; statusLabel: string };

export default function AfterSalesPage() {
  const [list, setList] = useState<Row[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderId, setOrderId] = useState("");
  const [reason, setReason] = useState("");
  const [opened, setOpened] = useState(false);
  const [batchNo, setBatchNo] = useState("");

  useEffect(() => {
    fetch("/api/after-sales")
      .then((r) => r.json())
      .then(setList);
    fetch("/api/orders")
      .then((r) => r.json())
      .then((os: Order[]) => {
        setOrders(os);
        if (os[0]) setOrderId(os[0].id);
      });
  }, []);

  async function submit() {
    const res = await fetch("/api/after-sales", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId, reason, opened, batchNo }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "失败");
      return;
    }
    toast.success("已提交");
    setList((l) => [data, ...l]);
  }

  return (
    <PhoneShell title="售后 / 退货">
      <div className="space-y-3 p-3 pb-10">
        <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
          未开封 7 日内可退；已开封试剂默认不可退，质量问题请填批次号。检测服务请申请复测/异议。
        </p>
        <div className="space-y-2 rounded-xl bg-white p-4 text-sm">
          {orders.length === 0 && (
            <p className="text-neutral-500">
              暂无订单，请先到客服下单。
            </p>
          )}
          <select className="w-full rounded border p-2" value={orderId} onChange={(e) => setOrderId(e.target.value)}>
            {orders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.id} {o.statusLabel}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={opened} onChange={(e) => setOpened(e.target.checked)} />
            已开封
          </label>
          {opened && <Input placeholder="批次号" value={batchNo} onChange={(e) => setBatchNo(e.target.value)} />}
          <Textarea placeholder="原因" value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button className="pressable rounded-full bg-[#007aff]" onClick={submit} disabled={!orderId}>
            提交申请
          </Button>
        </div>
        {list.length === 0 && <p className="text-center text-sm text-neutral-500">暂无售后单</p>}
        {list.map((r) => (
          <div key={r.id} className="rounded-xl bg-white p-4 text-sm">
            <p>
              {r.orderId} · {r.status}
            </p>
            <p className="text-neutral-600">{r.reply || r.reason}</p>
          </div>
        ))}
      </div>
    </PhoneShell>
  );
}
