"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUp } from "lucide-react";
import type { ChatCard } from "@/lib/agent/engine";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { IntakeCard } from "@/components/chat/IntakeCard";

type Msg = { id: string; role: "user" | "assistant"; content: string; cards?: ChatCard[] };

const QUICK = ["SEM", "扫描电镜", "乙腈 HPLC", "乙腈比价", "水质重金属", "购物车"];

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

  function appendAssistant(content: string, cards?: ChatCard[]) {
    setMessages((m) => [
      ...m,
      {
        id: crypto.randomUUID(),
        role: "assistant",
        content,
        cards,
      },
    ]);
  }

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
      appendAssistant(data.reply, data.cards);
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
          <div className="rounded-[20px] bg-white/90 p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
            <p className="text-[22px] font-bold tracking-[-0.03em] text-[#1c1c1e]">您好，欢迎光临</p>
            <p className="mt-2 text-[15px] leading-relaxed text-[#3a3a3c]">
              主营试剂耗材与分析测试。试剂可按 CAS 比价；检测项目（如 SEM）通过可配置委托卡片收集需求并上传参考资料后报价。
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {QUICK.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => send(q)}
                  className="pressable rounded-full bg-[#007aff]/10 px-3.5 py-1.5 text-[13px] font-medium text-[#007aff]"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div className={m.role === "user" ? "max-w-[82%]" : "max-w-[86%] space-y-2"}>
              {m.role === "assistant" ? (
                <>
                  {m.content.trim() ? (
                    <div className="rounded-[20px] rounded-bl-md bg-[#e9e9eb] px-3.5 py-2.5 text-[17px] leading-snug whitespace-pre-wrap text-[#1c1c1e]">
                      {m.content}
                    </div>
                  ) : null}
                  {m.cards?.map((c, i) => (
                    <CardBlock
                      key={i}
                      card={c}
                      onAction={send}
                      onOpenOrder={(id) => router.push(`/me/orders/${id}`)}
                      onCards={appendAssistant}
                    />
                  ))}
                </>
              ) : (
                <div className="rounded-[20px] rounded-br-md bg-[#007aff] px-3.5 py-2.5 text-[17px] leading-snug text-white">
                  {m.content}
                </div>
              )}
            </div>
          </div>
        ))}
        {loading && (
          <div className="w-fit rounded-[20px] bg-[#e9e9eb] px-4 py-2 text-[13px] text-[#8e8e93]">正在查询…</div>
        )}
        {error && <div className="text-center text-[13px] text-[#ff3b30]">{error}</div>}
        <div ref={bottom} />
      </div>
      <form
        className="glass flex items-end gap-2 px-3 pt-2 pb-[max(8px,env(safe-area-inset-bottom))]"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          rows={1}
          placeholder="信息"
          className="min-h-[36px] flex-1 resize-none rounded-full border-0 bg-[rgba(120,120,128,0.12)] px-4 py-2 text-[17px] outline-none"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(input);
            }
          }}
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="pressable flex size-9 shrink-0 items-center justify-center rounded-full bg-[#007aff] text-white disabled:opacity-40"
        >
          <ArrowUp className="h-5 w-5" strokeWidth={2.5} />
        </button>
      </form>
    </div>
  );
}

function CardBlock({
  card,
  onAction,
  onOpenOrder,
  onCards,
}: {
  card: ChatCard;
  onAction: (t: string) => void;
  onOpenOrder: (id: string) => void;
  onCards: (reply: string, cards: ChatCard[]) => void;
}) {
  if (card.kind === "intake") {
    return <IntakeCard session={card.session} onAction={onAction} onCards={onCards} />;
  }
  if (card.kind === "products") {
    return (
      <div className="space-y-2">
        {card.items.map((p) => (
          <div key={p.id} className="rounded-[18px] bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[17px] font-semibold tracking-[-0.02em]">{p.name}</p>
                <p className="text-[13px] text-[#8e8e93]">
                  {p.brand} · {p.sku}
                  {p.cas ? ` · CAS ${p.cas}` : ""}
                </p>
              </div>
              <div className="text-right">
                {p.discountPercent > 0 ? (
                  <>
                    <p className="text-[12px] text-[#8e8e93] line-through tabular-nums">{p.originalPrice}</p>
                    <p className="text-[17px] font-semibold tabular-nums text-[#ff3b30]">{p.salePrice}</p>
                    <p className="text-[11px] text-[#ff3b30]">折扣 {p.discountPercent}%</p>
                  </>
                ) : (
                  <p className="text-[17px] font-semibold tabular-nums">{p.price}</p>
                )}
              </div>
            </div>
            <p className="mt-1 text-[13px] text-[#3a3a3c]">
              {p.spec} · 库存 {p.stock} · {p.leadDays} 天货期
            </p>
            <div className="mt-2 flex flex-wrap gap-1">
              {p.coldChain && <Badge variant="secondary">冷链</Badge>}
              {p.hazardous && <Badge variant="destructive">危化</Badge>}
              {(p.chemTags || [])
                .filter((t: string) => t !== "危化目录" && t !== "危化")
                .slice(0, 4)
                .map((t: string) => (
                  <Badge key={t} variant="outline">
                    {t}
                  </Badge>
                ))}
            </div>
            <div className="mt-3 flex gap-2">
              <Button size="sm" className="pressable rounded-full bg-[#007aff]" onClick={() => onAction(`给 ${p.sku} 报价 1 瓶`)}>
                下单报价
              </Button>
              <Button size="sm" variant="secondary" className="pressable rounded-full" onClick={() => onAction(`加入购物车 ${p.sku}`)}>
                加入购物车
              </Button>
              {p.cas || p.compareGroup ? (
                <Button
                  size="sm"
                  variant="secondary"
                  className="pressable rounded-full"
                  onClick={() =>
                    onAction(p.cas ? `CAS ${p.cas}${p.packSize ? ` ${p.packSize}` : ""} 比价` : `${p.name} 比价`)
                  }
                >
                  比价
                </Button>
              ) : null}
              <Button size="sm" variant="secondary" className="pressable rounded-full" onClick={() => onAction(`要 ${p.sku} 的 COA`)}>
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
        {card.items.map((t) => {
          const intake = Boolean(t.intakeSchemaId);
          return (
            <div key={t.id} className="rounded-[18px] bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
              <div className="flex justify-between">
                <p className="text-[17px] font-semibold">{t.name}</p>
                <p className="text-[17px] font-semibold tabular-nums">{t.price}</p>
              </div>
              <p className="text-[13px] text-[#8e8e93]">{t.method}</p>
              <p className="mt-1 text-[13px]">
                周期 {t.turnaroundDays} 工作日 · {t.sampleReq}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  className="pressable rounded-full bg-[#007aff]"
                  onClick={() => onAction(intake ? `填写 ${t.code} 委托` : `给检测项目 ${t.code} 报价`)}
                >
                  {intake ? "填写委托要求" : "委托报价"}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className="pressable rounded-full"
                  onClick={() => onAction(`加入购物车 ${t.code}`)}
                >
                  加入购物车
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    );
  }
  if (card.kind === "quote") {
    const q = card.quote;
    return (
      <div className="rounded-[18px] bg-white p-4">
        <p className="text-[13px] font-medium text-[#8e8e93]">报价单</p>
        <ul className="mt-2 space-y-2 text-[15px]">
          {q.items.map((i) => (
            <li key={i.refId}>
              <p>
                {i.name} × {i.quantity}
              </p>
              {i.discountPercent > 0 ? (
                <p className="text-[13px] text-[#8e8e93]">
                  原价 {i.originalAmount} · 折扣 {i.discountPercent}% ·{" "}
                  <span className="font-semibold text-[#ff3b30]">优惠价 {i.amount}</span>
                </p>
              ) : (
                <p className="tabular-nums">{i.amount}</p>
              )}
            </li>
          ))}
        </ul>
        {q.remark ? (
          <p className="mt-2 max-h-24 overflow-y-auto whitespace-pre-wrap text-[12px] leading-relaxed text-[#8e8e93]">
            {q.remark}
          </p>
        ) : null}
        {q.hasDiscount && (
          <p className="mt-2 text-[13px] text-[#8e8e93]">
            原价小计 {q.originalSubtotal} · 优惠后货价 {q.subtotal}
          </p>
        )}
        <p className="mt-2 text-[13px] text-[#8e8e93]">
          运费 {q.freight}
          {q.freightNote ? `（${q.freightNote}）` : ""} · 税 {q.tax}
        </p>
        <p className="text-[22px] font-bold tracking-[-0.03em] tabular-nums">{q.total}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" className="pressable rounded-full bg-[#007aff]" onClick={() => onAction(`下单报价 ${q.id}`)}>
            确认下单
          </Button>
          {q.items.some((i) => i.kind === "test") ? (
            <Button
              size="sm"
              variant="secondary"
              className="pressable rounded-full"
              onClick={() => onAction(`报价加入购物车 ${q.id}`)}
            >
              加入购物车
            </Button>
          ) : null}
        </div>
      </div>
    );
  }
  if (card.kind === "order") {
    const o = card.order;
    return (
      <div className="rounded-[18px] bg-white p-4">
        <p className="text-[13px] text-[#8e8e93]">{o.id}</p>
        <p className="text-[15px] font-semibold text-[#007aff]">{o.statusLabel}</p>
        <p className="text-[20px] font-bold tabular-nums">{o.total}</p>
        <div className="mt-3 flex gap-2">
          <Button size="sm" variant="secondary" className="pressable rounded-full" onClick={() => onOpenOrder(o.id)}>
            详情
          </Button>
          {o.status === "pending_pay" && (
            <Button size="sm" className="pressable rounded-full bg-[#007aff]" onClick={() => onAction(`微信支付 ${o.id}`)}>
              去支付
            </Button>
          )}
        </div>
      </div>
    );
  }
  if (card.kind === "orders") {
    return (
      <div className="overflow-hidden rounded-[18px] bg-white">
        {card.orders.map((o, i) => (
          <button
            key={o.id}
            type="button"
            className={`pressable block w-full px-4 py-3 text-left ${i ? "border-t border-black/5" : ""}`}
            onClick={() => onOpenOrder(o.id)}
          >
            <p className="text-[15px] font-medium">{o.id}</p>
            <p className="text-[13px] text-[#8e8e93]">
              {o.statusLabel} · {o.total}
            </p>
          </button>
        ))}
      </div>
    );
  }
  if (card.kind === "doc") {
    return (
      <a href={card.url} className="block rounded-[18px] bg-white p-4 text-[15px] text-[#007aff]" target="_blank">
        下载 {card.name} {card.docKind.toUpperCase()}
      </a>
    );
  }
  if (card.kind === "pay") {
    return (
      <div className="rounded-[18px] bg-white p-4 text-[15px]">
        <p className="font-semibold">应付 {card.total}</p>
        <p className="mt-1 text-[13px] text-[#8e8e93]">{card.bank}</p>
        <div className="mt-3 flex gap-2">
          <Button size="sm" className="pressable rounded-full bg-[#007aff]" onClick={() => onAction(`微信支付 ${card.orderId}`)}>
            Apple Pay 模拟
          </Button>
          <Button size="sm" variant="secondary" className="pressable rounded-full" onClick={() => onAction(`我已转账 ${card.orderId}`)}>
            我已转账
          </Button>
        </div>
      </div>
    );
  }
  if (card.kind === "compare") {
    const c = card.compare;
    const singlePackUi =
      c.groups.length === 1 &&
      !c.groups[0].ambiguous &&
      (c.groups[0].packGroups?.length || 0) >= 2 &&
      !c.groups[0].packFocused;

    return (
      <div className="space-y-2">
        {c.groups.map((g) => {
          const packCount = g.packGroups?.length || 0;
          const showPackCards = c.groups.length === 1 && !g.ambiguous && packCount >= 2;
          // Unfocused single-reagent search: only 规格价格卡. Pack pinned (比价某规格): brand table (+ packs).
          const showBrandTable = !showPackCards || g.packFocused;
          return (
            <div key={g.query + g.groupKey + (g.cas || "")} className="space-y-2">
              {showPackCards && (
                <div className="rounded-[18px] bg-white p-3 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
                  <p className="px-1 text-[13px] font-medium text-[#8e8e93]">
                    {g.title} · 规格价格
                    {g.cas ? ` · CAS ${g.cas}` : ""}
                    {g.quantity > 1 ? ` × ${g.quantity}` : ""}
                  </p>
                  <p className="mt-0.5 px-1 text-[12px] text-[#8e8e93]">
                    左右对照包装规格，每卡默认推荐该规格最低到岸价品牌
                  </p>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {g.packGroups.map((pg) => {
                      const o = pg.option;
                      const active = g.groupKey === pg.groupKey;
                      return (
                        <div
                          key={pg.groupKey}
                          className={`rounded-[14px] p-3 ${
                            active ? "bg-[#007aff]/10 ring-1 ring-[#007aff]/30" : "bg-[#f2f2f7]"
                          }`}
                        >
                          <p className="text-[15px] font-semibold tracking-[-0.02em]">
                            {pg.packSize || pg.spec || "规格"}
                          </p>
                          <p className="mt-0.5 text-[12px] text-[#8e8e93]">
                            {o.product.brand}
                            {pg.brandCount > 1 ? ` · ${pg.brandCount} 品牌` : ""}
                          </p>
                          <div className="mt-1.5">
                            {o.discountPercent > 0 ? (
                              <>
                                <p className="text-[11px] text-[#8e8e93] line-through tabular-nums">
                                  {o.originalUnitPrice}
                                </p>
                                <p className="text-[16px] font-semibold tabular-nums text-[#ff3b30]">
                                  {o.unitPrice}
                                </p>
                                <p className="text-[11px] text-[#ff3b30]">折扣 {o.discountPercent}%</p>
                              </>
                            ) : (
                              <p className="text-[16px] font-semibold tabular-nums">{o.unitPrice}</p>
                            )}
                          </div>
                          <p className="mt-1 text-[11px] leading-snug text-[#8e8e93]">
                            含运含税 {o.aloneTotal}
                            <br />
                            运费 {o.aloneFreight}
                          </p>
                          <div className="mt-2 flex flex-col gap-1.5">
                            <Button
                              size="sm"
                              className="pressable h-7 w-full rounded-full bg-[#007aff] px-2 text-[12px]"
                              onClick={() => onAction(`下单 ${o.product.sku}`)}
                            >
                              下单
                            </Button>
                            <div className="flex gap-1">
                              <Button
                                size="sm"
                                variant="secondary"
                                className="pressable h-7 flex-1 rounded-full px-1.5 text-[11px]"
                                onClick={() => onAction(`加入购物车 ${o.product.sku}`)}
                              >
                                加购
                              </Button>
                              {pg.brandCount > 1 ? (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  className="pressable h-7 flex-1 rounded-full px-1.5 text-[11px]"
                                  onClick={() =>
                                    onAction(
                                      g.cas
                                        ? `CAS ${g.cas} ${pg.packSize || pg.spec} 比价`
                                        : `${pg.title} ${pg.packSize || pg.spec} 比价`,
                                    )
                                  }
                                >
                                  比价
                                </Button>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  className="pressable h-7 flex-1 rounded-full px-1.5 text-[11px]"
                                  onClick={() => onAction(`选用 ${o.product.sku}`)}
                                >
                                  选用
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {showBrandTable && (
                <div className="rounded-[18px] bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
                  <p className="text-[13px] font-medium text-[#8e8e93]">
                    {showPackCards ? `${g.packSize || "当前规格"} · 品牌比价` : `${g.title} × ${g.quantity}`}
                  </p>
                  {(g.cas || g.packSize) && (
                    <p className="text-[12px] text-[#8e8e93]">
                      {g.cas ? `CAS ${g.cas}` : "无 CAS · 规格组"}
                      {g.packSize ? ` · ${g.packSize}` : ""}
                      {g.ambiguous ? " · 名称对应多个 CAS" : ""}
                    </p>
                  )}
                  {!g.options.length && (
                    <p className="mt-2 text-[13px] text-[#8e8e93]">目录中没有可对比的试剂耗材。</p>
                  )}
                  <div className="mt-2 space-y-2">
                    {g.options.map((o) => (
                      <div key={o.product.id} className="rounded-[14px] bg-[#f2f2f7] px-3 py-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-[15px] font-semibold">
                              {o.product.brand}
                              {o.recommended && (
                                <span className="ml-1 text-[11px] font-medium text-[#34c759]">推荐</span>
                              )}
                            </p>
                            <p className="text-[12px] text-[#8e8e93]">
                              {o.product.sku}
                              {o.product.cas ? ` · CAS ${o.product.cas}` : ""}
                              {o.product.packSize ? ` · ${o.product.packSize}` : ""}
                            </p>
                          </div>
                          <div className="text-right">
                            {o.discountPercent > 0 ? (
                              <>
                                <p className="text-[12px] text-[#8e8e93] line-through tabular-nums">
                                  {o.originalUnitPrice}
                                </p>
                                <p className="text-[15px] font-semibold tabular-nums text-[#ff3b30]">
                                  {o.unitPrice}
                                </p>
                                <p className="text-[11px] text-[#ff3b30]">折扣 {o.discountPercent}%</p>
                              </>
                            ) : (
                              <p className="text-[15px] font-semibold tabular-nums">{o.unitPrice}</p>
                            )}
                          </div>
                        </div>
                        <p className="text-[12px] text-[#8e8e93]">
                          单独下单含运含税 {o.aloneTotal}（运费 {o.aloneFreight}）
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            className="pressable h-7 rounded-full bg-[#007aff] px-3 text-[12px]"
                            onClick={() => onAction(`选用 ${o.product.sku}`)}
                          >
                            选用
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            className="pressable h-7 rounded-full px-3 text-[12px]"
                            onClick={() => onAction(`加入购物车 ${o.product.sku}`)}
                          >
                            加购
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            className="pressable h-7 rounded-full px-3 text-[12px]"
                            onClick={() => onAction(`下单 ${o.product.sku}`)}
                          >
                            下单
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                  {!showPackCards && !!g.related?.length && (
                    <div className="mt-3 rounded-[14px] border border-black/5 px-3 py-2">
                      <p className="text-[12px] text-[#8e8e93]">同 CAS 其他包装（未纳入本次比价）</p>
                      <div className="mt-1 space-y-1">
                        {g.related.map((r) => (
                          <button
                            key={`${r.cas}-${r.packSize}-${r.spec}`}
                            type="button"
                            className="pressable block w-full rounded-[10px] px-1 py-1 text-left text-[12px] text-[#007aff]"
                            onClick={() => onAction(`CAS ${r.cas} ${r.packSize} 比价`)}
                          >
                            {r.packSize || r.spec} · {r.brandCount} 品牌 · 低至 {r.cheapest}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {!singlePackUi && c.combo.lines.length > 0 && (
          <div className="rounded-[18px] bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
            <p className="text-[13px] font-medium text-[#8e8e93]">最优价组合</p>
            <ul className="mt-2 space-y-1 text-[15px]">
              {c.combo.lines.map((l) => (
                <li key={l.refId}>
                  <span>
                    {l.brand} {l.name} × {l.quantity} {l.amount}
                  </span>
                  {!!l.discountPercent && l.originalAmount && (
                    <span className="ml-1 text-[13px] text-[#8e8e93]">
                      （原价 {l.originalAmount}，折扣 {l.discountPercent}%）
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[13px] text-[#8e8e93]">{c.combo.freightNote}</p>
            <p className="text-[13px] text-[#8e8e93]">
              优惠后货价 {c.combo.subtotal} · 运费 {c.combo.freight} · 税 {c.combo.tax}
            </p>
            <p className="text-[22px] font-bold tracking-[-0.03em] tabular-nums">{c.combo.total}</p>
            {c.combo.savingsFen > 0 && (
              <p className="text-[13px] text-[#34c759]">相对高价品牌组合节省 {c.combo.savings}</p>
            )}
            <div className="mt-3 flex gap-2">
              <Button
                size="sm"
                className="pressable rounded-full bg-[#007aff]"
                onClick={() => onAction(c.combo.quote ? `下单报价 ${c.combo.quote.id}` : "下单")}
              >
                确认下单
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="pressable rounded-full"
                onClick={() => onAction("把最优组合加入购物车")}
              >
                加入购物车
              </Button>
            </div>
          </div>
        )}
        {singlePackUi && c.combo.lines.length > 0 && (
          <div className="rounded-[18px] bg-white px-4 py-3 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
            <p className="text-[12px] text-[#8e8e93]">
              参考：按推荐规格到岸价约 {c.combo.total}
              {c.combo.freightNote ? `（${c.combo.freightNote}）` : ""}，点上方规格卡直接下单更准。
            </p>
          </div>
        )}
      </div>
    );
  }
  if (card.kind === "cart") {
    const cart = card.cart;
    return (
      <div className="rounded-[18px] bg-white p-4">
        <p className="text-[13px] font-medium text-[#8e8e93]">购物车</p>
        {!cart.items.length && <p className="mt-2 text-[13px] text-[#8e8e93]">还没有商品</p>}
        <ul className="mt-2 space-y-1 text-[15px]">
          {cart.items.map((i) => {
            if (i.kind === "test" && i.test) {
              return (
                <li key={i.id}>
                  [检测] {i.test.name} × {i.quantity} {i.amount}
                </li>
              );
            }
            if (i.product) {
              return (
                <li key={i.id}>
                  {i.product.brand} {i.product.name} × {i.quantity} {i.amount}
                </li>
              );
            }
            return null;
          })}
        </ul>
        {!!cart.items.length && (
          <>
            <p className="mt-2 text-[13px] text-[#8e8e93]">
              运费 {cart.freight}
              {cart.freightNote ? `（${cart.freightNote}）` : ""} · 税 {cart.tax}
            </p>
            <p className="text-[20px] font-bold tabular-nums">{cart.total}</p>
            <div className="mt-3 flex gap-2">
              <Button size="sm" className="pressable rounded-full bg-[#007aff]" onClick={() => onAction("结算购物车")}>
                结算报价
              </Button>
              {(cart.productCount ?? cart.items.some((i) => i.kind === "product")) ? (
                <Button size="sm" variant="secondary" className="pressable rounded-full" onClick={() => onAction("购物车比价")}>
                  再比价
                </Button>
              ) : null}
            </div>
          </>
        )}
      </div>
    );
  }
  if (card.kind === "handoff") {
    return (
      <div className="rounded-[18px] bg-[#fff3cd] p-4 text-[15px]">
        工单 {card.ticketId}：{card.message}
      </div>
    );
  }
  return null;
}
