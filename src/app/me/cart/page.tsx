"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PhoneShell } from "@/components/mini/PhoneShell";
import { Button } from "@/components/ui/button";

type Cart = {
  items: {
    id: string;
    quantity: number;
    amount: string;
    product: {
      id: string;
      sku: string;
      name: string;
      brand: string;
      price: string;
      originalPrice?: string;
      salePrice?: string;
      discountPercent?: number;
    };
  }[];
  count: number;
  subtotal: string;
  freight: string;
  freightNote?: string;
  tax: string;
  total: string;
};

export default function CartPage() {
  const [cart, setCart] = useState<Cart | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function load() {
    const r = await fetch("/api/cart");
    const d = await r.json();
    setCart(d);
  }

  useEffect(() => {
    load().catch(() => setErr("加载失败"));
  }, []);

  async function post(body: object) {
    setBusy(true);
    setErr("");
    try {
      const r = await fetch("/api/cart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "操作失败");
      if (d.cart) setCart(d.cart);
      else setCart(d);
      if (d.quote) router.push("/");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <PhoneShell title="购物车">
      <div className="space-y-3 px-3 pb-10 pt-2">
        {err && <p className="text-center text-[13px] text-[#ff3b30]">{err}</p>}
        {!cart?.items.length && (
          <div className="rounded-[14px] bg-white p-8 text-center text-[15px] text-[#8e8e93]">
            购物车是空的。
            <Link href="/" className="mt-2 block text-[#007aff]">
              去客服比价加购
            </Link>
          </div>
        )}
        {cart?.items.map((i) => (
          <div key={i.id} className="rounded-[14px] bg-white p-4">
            <p className="text-[17px] font-semibold">{i.product.name}</p>
            <p className="text-[13px] text-[#8e8e93]">
              {i.product.brand} · {i.product.sku}
            </p>
            <div className="mt-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="pressable size-7 rounded-full bg-[#f2f2f7]"
                  disabled={busy}
                  onClick={() => post({ action: "update", refId: i.product.id, quantity: i.quantity - 1 })}
                >
                  −
                </button>
                <span className="w-6 text-center tabular-nums">{i.quantity}</span>
                <button
                  type="button"
                  className="pressable size-7 rounded-full bg-[#f2f2f7]"
                  disabled={busy}
                  onClick={() => post({ action: "update", refId: i.product.id, quantity: i.quantity + 1 })}
                >
                  +
                </button>
              </div>
              <div className="text-right">
                {!!i.product.discountPercent && (
                  <p className="text-[12px] text-[#8e8e93] line-through">{i.product.originalPrice}</p>
                )}
                <p className="font-semibold tabular-nums">{i.amount}</p>
              </div>
            </div>
            <button
              type="button"
              className="mt-2 text-[13px] text-[#ff3b30]"
              onClick={() => post({ action: "remove", refId: i.product.id })}
            >
              移除
            </button>
          </div>
        ))}
        {!!cart?.items.length && (
          <div className="rounded-[14px] bg-white p-4">
            <p className="text-[13px] text-[#8e8e93]">
              货价 {cart.subtotal} · 运费 {cart.freight}
              {cart.freightNote ? `（${cart.freightNote}）` : ""} · 税 {cart.tax}
            </p>
            <p className="text-[22px] font-bold tabular-nums">{cart.total}</p>
            <div className="mt-3 flex gap-2">
              <Button className="pressable rounded-full bg-[#007aff]" disabled={busy} onClick={() => post({ action: "checkout" })}>
                结算报价
              </Button>
              <Button variant="secondary" className="pressable rounded-full" disabled={busy} onClick={() => router.push("/")}>
                去客服比价
              </Button>
            </div>
          </div>
        )}
      </div>
    </PhoneShell>
  );
}
