"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ShoppingCart } from "lucide-react";
import { apiFetch, getStoredUserId } from "@/lib/session";

export function CartButton() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!getStoredUserId()) {
      setCount(0);
      return;
    }
    apiFetch("/api/me")
      .then((r) => r.json())
      .then((d) => setCount(Number(d.cartCount || 0)))
      .catch(() => setCount(0));
  }, []);

  return (
    <Link href="/me/cart" className="pressable relative inline-flex items-center text-[#007aff]">
      <ShoppingCart className="h-5 w-5" />
      {count > 0 && (
        <span className="absolute -top-1.5 -right-2 min-w-4 rounded-full bg-[#ff3b30] px-1 text-center text-[10px] font-semibold text-white">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
}
