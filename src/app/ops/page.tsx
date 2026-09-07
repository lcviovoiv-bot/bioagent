"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";

type Order = {
  id: string;
  status: string;
  statusLabel: string;
  kind: string;
  total: string;
  items: { name: string }[];
};

type Doc = { id: string; file: string; title: string; preview: string };

export default function OpsPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");

  function load() {
    fetch("/api/ops")
      .then((r) => r.json())
      .then(setOrders);
    fetch("/api/knowledge")
      .then((r) => r.json())
      .then(setDocs);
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

  async function addDoc() {
    const res = await fetch("/api/knowledge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, body }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "保存失败");
      return;
    }
    toast.success("已写入知识库，客服下一句就会检索到");
    setTitle("");
    setBody("");
    load();
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8 p-6">
      <section>
        <h1 className="text-[28px] font-bold tracking-[-0.03em]">履约工作台</h1>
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
                    <Button className="pressable rounded-full bg-[#007aff]" onClick={() => act(o.id, "ship")}>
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
      </section>

      <section>
        <h2 className="text-lg font-semibold">知识库</h2>
        <p className="mt-1 text-sm text-neutral-500">
          粘贴 Markdown 或纯文本。也可直接把 .md 放到仓库 <code>data/knowledge/</code>。客服会按内容回答政策/取样等问题。
        </p>
        <div className="mt-3 space-y-2 rounded-xl border bg-white p-4">
          <Input placeholder="标题，例如：色谱柱保养须知" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Textarea
            rows={8}
            placeholder="正文。可含取样要求、报价口径、品牌手册摘要等。"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <Button className="pressable rounded-full bg-[#007aff]" onClick={addDoc} disabled={!title.trim() || !body.trim()}>
            写入知识库
          </Button>
        </div>
        <ul className="mt-3 space-y-2">
          {docs.map((d) => (
            <li key={d.id} className="rounded-lg border bg-white p-3 text-sm">
              <p className="font-medium">{d.title}</p>
              <p className="text-xs text-neutral-400">{d.file}</p>
              <p className="mt-1 text-neutral-600">{d.preview}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
