"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PhoneShell } from "@/components/mini/PhoneShell";
import { ChevronRight, FileText, MapPin, RotateCcw, FlaskConical } from "lucide-react";

type Me = {
  user: { nickname: string; orgName: string; department: string };
  counts: Record<string, number>;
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

  useEffect(() => {
    fetch("/api/me")
      .then((r) => r.json())
      .then(setMe)
      .catch(() => setErr("加载失败"));
  }, []);

  return (
    <PhoneShell title="我的">
      <div className="space-y-3 p-3 pb-8">
        {err && <p className="text-center text-sm text-red-500">{err}</p>}
        <div className="rounded-xl bg-gradient-to-br from-[#07c160] to-[#06ad56] p-4 text-white">
          <p className="text-lg font-medium">{me?.user.nickname ?? "加载中…"}</p>
          <p className="mt-1 text-sm text-white/90">{me?.user.orgName}</p>
          <p className="text-xs text-white/80">{me?.user.department}</p>
        </div>
        <div className="rounded-xl bg-white p-3 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <p className="font-medium">我的订单</p>
            <Link href="/me/orders" className="flex items-center text-xs text-neutral-400">
              全部 <ChevronRight className="h-4 w-4" />
            </Link>
          </div>
          <div className="grid grid-cols-4 text-center">
            {TABS.map((t) => (
              <Link key={t.key} href={`/me/orders?status=${t.key}`} className="py-2">
                <p className="text-lg font-semibold">{me?.counts[t.key] ?? 0}</p>
                <p className="text-xs text-neutral-500">{t.label}</p>
              </Link>
            ))}
          </div>
        </div>
        <div className="overflow-hidden rounded-xl bg-white shadow-sm">
          <Item href="/me/invoices" icon={<FileText className="h-5 w-5 text-[#07c160]" />} title="申请开票" sub="普票 / 专票" />
          <Item href="/me/addresses" icon={<MapPin className="h-5 w-5 text-[#07c160]" />} title="地址管理" sub="含冷链与危化备注" />
          <Item href="/me/after-sales" icon={<RotateCcw className="h-5 w-5 text-[#07c160]" />} title="售后 / 退货" sub="试剂规则与检测复测" />
          <Item href="/" icon={<FlaskConical className="h-5 w-5 text-[#07c160]" />} title="联系人工" sub="去客服说明需求即可转接" />
        </div>
        <p className="text-center text-xs text-neutral-400">
          <Link href="/ops" className="underline">
            履约工作台（内部）
          </Link>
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
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  sub: string;
}) {
  return (
    <Link href={href} className="flex items-center gap-3 border-b border-black/5 px-4 py-3 last:border-0">
      {icon}
      <div className="flex-1">
        <p>{title}</p>
        <p className="text-xs text-neutral-400">{sub}</p>
      </div>
      <ChevronRight className="h-4 w-4 text-neutral-300" />
    </Link>
  );
}
