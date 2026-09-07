"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Send } from "lucide-react";
import type { ChatCard } from "@/lib/agent/engine";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

type Msg = { id: string; role: "user" | "assistant"; content: string; cards?: ChatCard[] };

const QUICK = ["乙腈 HPLC", "水质重金属", "查订单", "申请开票", "售后政策"];

export function ChatView() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [cid, setCid] = useState<string>("");
  const bottom = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    const saved = localStorage.getItem("kx_cid") || "";
    setCid(saved);
  }, []);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  async function send(text: string) {
    const query = text.trim();
    if (!query || loading) return;
    setError("");
    setInput("");
    const userMsg: Msg = { id: crypto.randomUUID(), role: "user", content: query };
    setMessages((m) => [...m, userMsg]);
    setLoading(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, conversation_id: cid }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "发送失败");
      if (data.conversation_id) {
        setCid(data.conversation_id);
        localStorage.setItem("kx_cid", data.conversation_id);
      }
      setMessages((m) => [
        ...m,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: data.reply,
          cards: data.cards,
        },
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "网络异常");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {messages.length === 0 && (
          <div className="rounded-xl bg-white p-4 text-sm text-neutral-600 shadow-sm">
            <p className="font-medium text-neutral-900">科析智能客服</p>
            <p className="mt-2 leading-relaxed">
              按 CAS、货号或检测项目说话即可。我可以报价、下单、查进度、开票和登记售后。无需逛商城。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {QUICK.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => send(q)}
                  className="rounded-full border border-[#07c160]/40 bg-[#07c160]/5 px-3 py-1 text-xs text-[#07c160]"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div
              className={
                m.role === "user"
                  ? "max-w-[82%] rounded-lg bg-[#95ec69] px-3 py-2 text-[15px] leading-relaxed text-neutral-900"
                  : "max-w-[82%] space-y-2"
              }
            >
              {m.role === "assistant" ? (
                <>
                  <div className="rounded-lg bg-white px-3 py-2 text-[15px] leading-relaxed whitespace-pre-wrap shadow-sm">
                    {m.content}
                  </div>
                  {m.cards?.map((c, i) => (
                    <CardBlock key={i} card={c} onAction={send} onOpenOrder={(id) => router.push(`/me/orders/${id}`)} />
                  ))}
                </>
              ) : (
                m.content
              )}
            </div>
          </div>
        ))}
        {loading && (
          <div className="rounded-lg bg-white px-3 py-2 text-sm text-neutral-500 shadow-sm">
            正在查询目录 / 知识库…
          </div>
        )}
        {error && <div className="text-center text-xs text-red-500">{error}，已可重试或换种说法。</div>}
        <div ref={bottom} />
      </div>
      <form
        className="flex items-end gap-2 border-t border-black/5 bg-[#f7f7f7] px-3 py-2"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          rows={1}
          placeholder="CAS / 货号 / 检测项目 / 订单号"
          className="min-h-[40px] flex-1 resize-none rounded-md border-0 bg-white px-3 py-2 text-[15px] outline-none ring-1 ring-black/5"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(input);
            }
          }}
        />
        <Button type="submit" size="icon" className="bg-[#07c160] hover:bg-[#06ad56]" disabled={loading}>
          <Send className="h-4 w-4" />
        </Button>
      </form>
    </div>
  );
}

function CardBlock({
  card,
  onAction,
  onOpenOrder,
}: {
  card: ChatCard;
  onAction: (t: string) => void;
  onOpenOrder: (id: string) => void;
}) {
  if (card.kind === "products") {
    return (
      <div className="space-y-2">
        {card.items.map((p) => (
          <div key={p.id} className="rounded-lg bg-white p-3 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-medium">{p.name}</p>
                <p className="text-xs text-neutral-500">
                  {p.brand} · {p.sku}
                  {p.cas ? ` · CAS ${p.cas}` : ""}
                </p>
              </div>
              <p className="text-[#fa5151]">{p.price}</p>
            </div>
            <p className="mt-1 text-xs text-neutral-600">
              {p.spec} · 库存 {p.stock} · {p.leadDays} 天货期
            </p>
            <div className="mt-2 flex flex-wrap gap-1">
              {p.coldChain && <Badge variant="secondary">冷链</Badge>}
              {p.hazardous && <Badge variant="destructive">危化</Badge>}
            </div>
            <div className="mt-2 flex gap-2">
              <Button size="sm" className="bg-[#07c160] hover:bg-[#06ad56]" onClick={() => onAction(`给 ${p.sku} 报价 1 瓶`)}>
                加入报价
              </Button>
              <Button size="sm" variant="outline" onClick={() => onAction(`要 ${p.sku} 的 COA`)}>
                COA
              </Button>
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (card.kind === "tests") {
    return (
      <div className="space-y-2">
        {card.items.map((t) => (
          <div key={t.id} className="rounded-lg bg-white p-3 shadow-sm">
            <div className="flex justify-between">
              <p className="font-medium">{t.name}</p>
              <p className="text-[#fa5151]">{t.price}</p>
            </div>
            <p className="text-xs text-neutral-500">{t.method}</p>
            <p className="mt-1 text-xs">周期 {t.turnaroundDays} 工作日 · {t.sampleReq}</p>
            <Button
              size="sm"
              className="mt-2 bg-[#07c160] hover:bg-[#06ad56]"
              onClick={() => onAction(`给检测项目 ${t.code} 报价`)}
            >
              委托报价
            </Button>
          </div>
        ))}
      </div>
    );
  }
  if (card.kind === "quote") {
    const q = card.quote;
    return (
      <div className="rounded-lg bg-white p-3 shadow-sm">
        <p className="font-medium">报价单 {q.id.slice(0, 8)}</p>
        <ul className="mt-2 space-y-1 text-sm">
          {q.items.map((i) => (
            <li key={i.refId}>
              {i.name} × {i.quantity} {i.amount}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-neutral-600">
          运费 {q.freight} · 税 {q.tax}
        </p>
        <p className="text-lg font-semibold text-[#fa5151]">{q.total}</p>
        <Button size="sm" className="mt-2 bg-[#07c160]" onClick={() => onAction("下单")}>
          确认下单
        </Button>
      </div>
    );
  }
  if (card.kind === "order") {
    const o = card.order;
    return (
      <div className="rounded-lg bg-white p-3 shadow-sm">
        <p className="font-medium">{o.id}</p>
        <p className="text-sm text-[#07c160]">{o.statusLabel}</p>
        <p className="text-[#fa5151]">{o.total}</p>
        <Button size="sm" variant="outline" className="mt-2" onClick={() => onOpenOrder(o.id)}>
          订单详情
        </Button>
        {o.status === "pending_pay" && (
          <Button size="sm" className="mt-2 ml-2 bg-[#07c160]" onClick={() => onAction(`微信支付 ${o.id}`)}>
            去支付
          </Button>
        )}
      </div>
    );
  }
  if (card.kind === "orders") {
    return (
      <div className="space-y-2">
        {card.orders.map((o) => (
          <button
            key={o.id}
            type="button"
            className="block w-full rounded-lg bg-white p-3 text-left shadow-sm"
            onClick={() => onOpenOrder(o.id)}
          >
            <p className="text-sm font-medium">{o.id}</p>
            <p className="text-xs text-neutral-500">
              {o.statusLabel} · {o.total}
            </p>
          </button>
        ))}
      </div>
    );
  }
  if (card.kind === "doc") {
    return (
      <a href={card.url} className="block rounded-lg bg-white p-3 text-sm text-[#576b95] shadow-sm" target="_blank">
        下载 {card.name} {card.docKind.toUpperCase()}
      </a>
    );
  }
  if (card.kind === "pay") {
    return (
      <div className="rounded-lg bg-white p-3 text-sm shadow-sm">
        <p>应付 {card.total}</p>
        <p className="mt-1 text-xs text-neutral-500">{card.bank}</p>
        <div className="mt-2 flex gap-2">
          <Button size="sm" className="bg-[#07c160]" onClick={() => onAction(`微信支付 ${card.orderId}`)}>
            模拟微信支付
          </Button>
          <Button size="sm" variant="outline" onClick={() => onAction(`我已转账 ${card.orderId}`)}>
            我已转账
          </Button>
        </div>
      </div>
    );
  }
  if (card.kind === "handoff") {
    return (
      <div className="rounded-lg bg-amber-50 p-3 text-sm">
        工单 {card.ticketId}：{card.message}
      </div>
    );
  }
  return null;
}
