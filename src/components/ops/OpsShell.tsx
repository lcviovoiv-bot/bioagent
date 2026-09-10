"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ClipboardList,
  Database,
  Download,
  FlaskConical,
  LayoutDashboard,
  PackageSearch,
  Percent,
  Search,
  ShieldAlert,
  ShieldCheck,
  Tags,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { OpsSectionId } from "@/components/ops/types";
import type { OpsSessionAdmin } from "@/lib/ops-session";
import { adminCanAccess } from "@/lib/ops-session";

const NAV: {
  id: OpsSectionId;
  label: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}[] = [
  {
    id: "orders",
    label: "订单管理",
    keywords: "订单管理 履约 订单 发货 收样 出报告 待付款 已付款 已发货 已完成 orders",
    icon: ClipboardList,
  },
  {
    id: "users",
    label: "用户管理",
    keywords: "用户 客户 账号 nickname org phone users 林研",
    icon: Users,
  },
  {
    id: "knowledge",
    label: "数据库",
    keywords: "数据库 知识库 文档 上传 粘贴 knowledge 试剂 分析测试 分类 品牌 产品表",
    icon: Database,
  },
  {
    id: "catalog",
    label: "商品目录",
    keywords: "商品 目录 导入 阿拉丁 catalog cas sku",
    icon: PackageSearch,
  },
  {
    id: "chem-hazard",
    label: "危化目录",
    keywords: "危化 易制毒 易制爆 剧毒 特控 IECSC chem hazard cas 目录",
    icon: ShieldAlert,
  },
  {
    id: "discounts",
    label: "品牌折扣",
    keywords: "品牌 折扣 优惠 discount",
    icon: Percent,
  },
  {
    id: "sem",
    label: "检测委托配置",
    keywords: "检测 委托 SEM 配置 intake",
    icon: FlaskConical,
  },
  {
    id: "pricing",
    label: "检测报价",
    keywords: "检测报价 配置 SEM 选项 priceFen intake pricing",
    icon: Tags,
  },
  {
    id: "test-orders",
    label: "测试清单",
    keywords: "测试清单 测试单 下载 委托 quote checklist",
    icon: Download,
  },
  {
    id: "overview",
    label: "概览",
    keywords: "概览 overview 总览",
    icon: LayoutDashboard,
  },
  {
    id: "admins",
    label: "管理员账号",
    keywords: "管理员 子管理员 权限 admin ops login",
    icon: ShieldCheck,
  },
];

export function OpsShell({
  active,
  onNavigate,
  children,
  admin,
  onLogout,
}: {
  active: OpsSectionId;
  onNavigate: (id: OpsSectionId) => void;
  children: React.ReactNode;
  admin?: OpsSessionAdmin | null;
  onLogout?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);

  const allowedNav = useMemo(() => {
    if (!admin) return NAV;
    return NAV.filter((item) => adminCanAccess(admin, item.id));
  }, [admin]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allowedNav;
    return allowedNav.filter(
      (item) =>
        item.label.toLowerCase().includes(q) || item.keywords.toLowerCase().includes(q),
    );
  }, [query, allowedNav]);

  function select(id: OpsSectionId) {
    onNavigate(id);
    setMobileOpen(false);
  }

  const activeLabel =
    allowedNav.find((n) => n.id === active)?.label ??
    NAV.find((n) => n.id === active)?.label ??
    "履约后台";

  const footerName = admin?.username || "研域履约";
  const footerSub =
    admin?.role === "super" ? "超级管理员" : admin ? "子管理员" : "后台管理";

  return (
    <div className="flex min-h-dvh bg-white text-[#1c1c1e]">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-[240px] shrink-0 flex-col border-r border-black/[0.06] bg-[#f7f7f7] md:flex">
        <div className="px-3 pt-4 pb-2">
          <Link
            href="/me"
            className="pressable inline-flex items-center gap-1.5 rounded-[7px] px-2 py-1.5 text-[13px] text-neutral-600 hover:bg-black/[0.04]"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={1.8} />
            返回
          </Link>
        </div>

        <div className="px-3 pb-3">
          <label className="relative block">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索设置"
              className="h-8 w-full rounded-[7px] border-0 bg-black/[0.05] pr-3 pl-8 text-[13px] outline-none placeholder:text-neutral-400 focus:bg-white focus:ring-1 focus:ring-black/10"
            />
          </label>
        </div>

        <nav className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-4">
          {filtered.length === 0 ? (
            <p className="px-3 py-2 text-[13px] text-neutral-400">无匹配项</p>
          ) : (
            filtered.map((item) => {
              const Icon = item.icon;
              const selected = item.id === active;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => select(item.id)}
                  className={cn(
                    "pressable flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-left text-[13.5px] transition-colors",
                    selected
                      ? "bg-black/[0.07] font-medium text-[#1c1c1e]"
                      : "text-neutral-700 hover:bg-black/[0.04]",
                  )}
                >
                  <Icon className="h-[18px] w-[18px] shrink-0 opacity-80" strokeWidth={1.7} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })
          )}
        </nav>

        <div className="mt-auto border-t border-black/[0.06] px-3 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-neutral-800 text-[11px] font-semibold tracking-tight text-white">
              {(footerName.slice(0, 2) || "KX").toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium">{footerName}</p>
              <p className="truncate text-[11px] text-neutral-500">{footerSub}</p>
            </div>
          </div>
          {onLogout ? (
            <button
              type="button"
              onClick={onLogout}
              className="pressable mt-2 w-full rounded-[7px] px-2 py-1.5 text-left text-[12.5px] text-neutral-500 hover:bg-black/[0.04] hover:text-neutral-800"
            >
              退出登录
            </button>
          ) : null}
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar + collapsible nav */}
        <div className="border-b border-black/[0.06] bg-[#f7f7f7] md:hidden">
          <div className="flex items-center justify-between gap-2 px-3 py-2.5">
            <Link
              href="/me"
              className="pressable inline-flex items-center gap-1 rounded-[7px] px-1.5 py-1 text-[13px] text-[#007aff]"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={1.8} />
              返回
            </Link>
            <button
              type="button"
              className="pressable rounded-[7px] bg-black/[0.06] px-3 py-1.5 text-[13px] font-medium"
              onClick={() => setMobileOpen((v) => !v)}
            >
              {activeLabel}
              <span className="ml-1 text-neutral-400">{mobileOpen ? "▴" : "▾"}</span>
            </button>
            {onLogout ? (
              <button
                type="button"
                onClick={onLogout}
                className="pressable text-[12px] text-neutral-500"
              >
                退出
              </button>
            ) : (
              <span className="w-12" />
            )}
          </div>

          {mobileOpen && (
            <div className="space-y-2 border-t border-black/[0.06] px-3 py-3">
              <label className="relative block">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索设置"
                  className="h-8 w-full rounded-[7px] border-0 bg-black/[0.05] pr-3 pl-8 text-[13px] outline-none placeholder:text-neutral-400"
                />
              </label>
              <div className="flex flex-wrap gap-1.5">
                {filtered.map((item) => {
                  const selected = item.id === active;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => select(item.id)}
                      className={cn(
                        "rounded-[7px] px-2.5 py-1.5 text-[12.5px]",
                        selected
                          ? "bg-black/[0.1] font-medium"
                          : "bg-white text-neutral-600",
                      )}
                    >
                      {item.label}
                    </button>
                  );
                })}
                {filtered.length === 0 && (
                  <p className="text-[13px] text-neutral-400">无匹配项</p>
                )}
              </div>
            </div>
          )}

          {!mobileOpen && (
            <div className="flex gap-1 overflow-x-auto px-3 pb-2.5">
              {allowedNav.map((item) => {
                const selected = item.id === active;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => select(item.id)}
                    className={cn(
                      "shrink-0 rounded-[7px] px-2.5 py-1.5 text-[12.5px]",
                      selected
                        ? "bg-black/[0.1] font-medium"
                        : "bg-white/80 text-neutral-600",
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <main className="min-h-0 flex-1 overflow-y-auto bg-white">
          <div className="mx-auto w-full max-w-6xl px-5 py-8 sm:px-8 sm:py-10">{children}</div>
        </main>
      </div>
    </div>
  );
}
