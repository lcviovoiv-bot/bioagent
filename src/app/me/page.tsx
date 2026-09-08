"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PhoneShell } from "@/components/mini/PhoneShell";
import { apiFetch, clearSession, getStoredUserId } from "@/lib/session";
import { ChevronRight, FileText, MapPin, RotateCcw, MessageCircle, ShoppingCart } from "lucide-react";

type Me = {
  authenticated?: boolean;
  user: { nickname: string; orgName: string; department: string; phone?: string } | null;
  counts: Record<string, number>;
  cartCount?: number;
};

const TABS = [
  { key: "pending_pay", label: "待付款" },
  { key: "pending_ship", label: "待发货" },
  { key: "pending_receive", label: "待收货" },
  { key: "completed", label: "已完成" },
];

export default function MePage() {
  const [me, setMe] = useState<Me | null>(null);
  const [err, setErr] = useState("");
  const [loggedIn, setLoggedIn] = useState<boolean | null>(null);

  async function load() {
    const hasSession = Boolean(getStoredUserId());
    setLoggedIn(hasSession);
    if (!hasSession) {
      setMe(null);
      return;
    }
    const r = await apiFetch("/api/me");
    const d = await r.json();
    if (!d.authenticated || !d.user) {
      clearSession();
      setLoggedIn(false);
      setMe(null);
      return;
    }
    setMe(d);
  }

  useEffect(() => {
    load().catch(() => setErr("加载失败"));
  }, []);

  function logout() {
    clearSession();
    setLoggedIn(false);
    setMe(null);
  }

  return (
    <PhoneShell title="我的">
      <div className="space-y-6 px-4 pb-10 pt-2">
        {err && <p className="text-center text-[13px] text-[#ff3b30]">{err}</p>}

        {loggedIn === false && (
          <div className="space-y-4">
            <div>
              <p className="text-[34px] font-bold tracking-[-0.03em] text-[#1c1c1e]">未登录</p>
              <p className="text-[15px] text-[#8e8e93]">登录后查看订单、购物车与地址</p>
            </div>
            <div className="flex gap-3">
              <Link
                href="/login"
                className="pressable flex-1 rounded-[12px] bg-[#007aff] py-3.5 text-center text-[17px] font-semibold text-white"
              >
                登录
              </Link>
              <Link
                href="/register"
                className="pressable flex-1 rounded-[12px] bg-white py-3.5 text-center text-[17px] font-semibold text-[#007aff]"
              >
                注册
              </Link>
            </div>
          </div>
        )}

        {loggedIn === true && (
          <div>
            <p className="text-[34px] font-bold tracking-[-0.03em] text-[#1c1c1e]">{me?.user?.nickname ?? "…"}</p>
            <p className="text-[15px] text-[#8e8e93]">{me?.user?.orgName || "未填写单位"}</p>
            {me?.user?.department ? <p className="text-[13px] text-[#8e8e93]">{me.user.department}</p> : null}
            {me?.user?.phone ? <p className="mt-1 text-[13px] text-[#8e8e93]">{me.user.phone}</p> : null}
            <button
              type="button"
              onClick={logout}
              className="pressable mt-3 text-[15px] text-[#007aff]"
            >
              退出登录
            </button>
          </div>
        )}

        {loggedIn === null && <p className="text-[15px] text-[#8e8e93]">加载中…</p>}

        <section>
          <div className="mb-2 flex items-end justify-between px-1">
            <p className="text-[13px] font-semibold tracking-wide text-[#8e8e93] uppercase">订单</p>
            <Link href={loggedIn ? "/me/orders" : "/login"} className="text-[13px] text-[#007aff]">
              全部
            </Link>
          </div>
          <div className="grid grid-cols-4 overflow-hidden rounded-[14px] bg-white">
            {TABS.map((t, i) => (
              <Link
                key={t.key}
                href={loggedIn ? `/me/orders?status=${t.key}` : "/login"}
                className={`pressable py-3 text-center ${i ? "border-l border-black/5" : ""}`}
              >
                <p className="text-[22px] font-semibold tabular-nums">{loggedIn ? (me?.counts[t.key] ?? 0) : "—"}</p>
                <p className="text-[11px] text-[#8e8e93]">{t.label}</p>
              </Link>
            ))}
          </div>
        </section>
        <section className="overflow-hidden rounded-[14px] bg-white">
          <Item
            href={loggedIn ? "/me/cart" : "/login"}
            icon={<ShoppingCart className="h-5 w-5 text-[#007aff]" />}
            title="试剂耗材购物车"
            sub={loggedIn && me?.cartCount ? `${me.cartCount} 件` : "比价后加购，检测不进车"}
          />
          <Item
            href={loggedIn ? "/me/invoices" : "/login"}
            icon={<FileText className="h-5 w-5 text-[#007aff]" />}
            title="申请开票"
            sub="普票 / 专票"
          />
          <Item
            href={loggedIn ? "/me/addresses" : "/login"}
            icon={<MapPin className="h-5 w-5 text-[#34c759]" />}
            title="地址管理"
            sub="含冷链与危化备注"
          />
          <Item
            href={loggedIn ? "/me/after-sales" : "/login"}
            icon={<RotateCcw className="h-5 w-5 text-[#ff9500]" />}
            title="售后 / 退货"
            sub="试剂规则与检测复测"
          />
          <Item href="/" icon={<MessageCircle className="h-5 w-5 text-[#5856d6]" />} title="联系人工" sub="去客服说明需求即可转接" last />
        </section>
        <p className="text-center text-[13px] text-[#8e8e93]">
          <Link href="/ops">履约工作台</Link>
        </p>
      </div>
    </PhoneShell>
  );
}

function Item({
  href,
  icon,
  title,
  sub,
  last,
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  sub: string;
  last?: boolean;
}) {
  return (
    <Link href={href} className={`pressable flex items-center gap-3 px-4 py-3 ${last ? "" : "border-b border-black/5"}`}>
      {icon}
      <div className="min-w-0 flex-1">
        <p className="text-[17px]">{title}</p>
        <p className="text-[13px] text-[#8e8e93]">{sub}</p>
      </div>
      <ChevronRight className="h-4 w-4 text-[#c7c7cc]" />
    </Link>
  );
}
