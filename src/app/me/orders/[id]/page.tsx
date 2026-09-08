"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { PhoneShell } from "@/components/mini/PhoneShell";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/session";
import { toast } from "sonner";

type Order = {
  id: string;
  status: string;
  statusLabel: string;
  total: string;
  freight: string;
  tax: string;
  subtotal: string;
  kind: string;
  items: { name: string; spec: string; quantity: number; amountFen: number }[];
  shipments: { trackingNo: string; carrier: string; status: string }[];
  address: { detail: string; receiver: string } | null;
  resultZip?: {
    name: string;
    uploadedAt: string | null;
    downloadUrl: string;
  } | null;
};

export default function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [order, setOrder] = useState<Order | null>(null);
  const [downloadingResult, setDownloadingResult] = useState(false);

  function load() {
    apiFetch(`/api/orders/${id}`)
      .then((r) => r.json())
      .then(setOrder);
  }

  useEffect(() => {
    load();
  }, [id]);

  async function act(action: string, method?: string) {
    const res = await apiFetch(`/api/orders/${id}`, {
      method: "POST",
      body: JSON.stringify({ action, method }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "操作失败");
      return;
    }
    setOrder(data);
    toast.success("已更新");
  }

  async function downloadResultZip() {
    if (!order?.resultZip?.downloadUrl) return;
    setDownloadingResult(true);
    try {
      const res = await apiFetch(order.resultZip.downloadUrl);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error || "下载失败");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = order.resultZip.name || "测试结果.zip";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("开始下载测试结果");
    } catch {
      toast.error("下载失败");
    } finally {
      setDownloadingResult(false);
    }
  }

  if (!order) {
    return (
      <PhoneShell title="订单详情">
        <p className="p-6 text-center text-sm text-neutral-500">加载中…</p>
      </PhoneShell>
    );
  }

  return (
    <PhoneShell title="订单详情">
      <div className="space-y-3 p-3 pb-10">
        <div className="rounded-xl bg-white p-4">
          <p className="text-[#007aff]">{order.statusLabel}</p>
          <p className="mt-1 text-sm text-neutral-500">{order.id}</p>
        </div>
        {order.address && (
          <div className="rounded-xl bg-white p-4 text-sm">
            <p className="text-neutral-400">收货</p>
            <p>
              {order.address.receiver} {order.address.detail}
            </p>
          </div>
        )}
        <div className="rounded-xl bg-white p-4 text-sm">
          {order.items.map((i) => (
            <div key={i.name} className="flex justify-between py-1">
              <div>
                <p>{i.name}</p>
                <p className="text-xs text-neutral-400">
                  {i.spec} × {i.quantity}
                </p>
              </div>
            </div>
          ))}
          <p className="mt-2 text-neutral-500">商品 {order.subtotal} · 运费 {order.freight} · 税 {order.tax}</p>
          <p className="text-right text-lg font-bold tabular-nums text-[#1c1c1e]">{order.total}</p>
        </div>
        {order.shipments?.[0] && (
          <div className="rounded-xl bg-white p-4 text-sm">
            物流 {order.shipments[0].carrier} {order.shipments[0].trackingNo}
          </div>
        )}
        {(order.kind === "test" || order.kind === "mixed") && (
          <div className="rounded-xl bg-white p-4 text-sm">
            <p className="text-neutral-400">测试结果</p>
            {order.resultZip ? (
              <div className="mt-2 space-y-2">
                <p className="font-medium text-[#1c1c1e]">{order.resultZip.name}</p>
                <Button
                  className="pressable w-full rounded-full bg-[#007aff]"
                  disabled={downloadingResult}
                  onClick={() => void downloadResultZip()}
                >
                  {downloadingResult ? "下载中…" : "下载测试结果"}
                </Button>
              </div>
            ) : (
              <p className="mt-2 text-neutral-500">报告尚未就绪，请稍后再来下载</p>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {order.status === "pending_pay" && (
            <>
              <Button className="pressable rounded-full bg-[#007aff]" onClick={() => act("pay", "wechat")}>
                模拟微信支付
              </Button>
              <Button variant="outline" onClick={() => act("pay", "transfer")}>
                我已转账
              </Button>
            </>
          )}
          {(order.status === "pending_receive" || order.status === "report_ready") && (
            <Button className="pressable rounded-full bg-[#007aff]" onClick={() => act("confirm")}>
              {order.kind === "test" ? "确认报告" : "确认收货"}
            </Button>
          )}
          <Button variant="outline" onClick={() => router.push(`/me/invoices?orderId=${order.id}`)}>
            申请开票
          </Button>
          <Button variant="outline" onClick={() => router.push("/me/after-sales")}>
            申请售后
          </Button>
        </div>
      </div>
    </PhoneShell>
  );
}
