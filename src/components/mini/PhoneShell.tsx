"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MessageCircle, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";

export function PhoneShell({
  title,
  children,
  extra,
  fill,
}: {
  title: string;
  children: React.ReactNode;
  extra?: React.ReactNode;
  fill?: boolean;
}) {
  const pathname = usePathname();
  const authPage = pathname === "/login" || pathname === "/register";
  const tab =
    pathname.startsWith("/me") || authPage ? "me" : pathname.startsWith("/ops") ? "ops" : "chat";
  const nested = pathname.startsWith("/me/") || authPage;

  return (
    <div className="min-h-dvh bg-neutral-950 md:flex md:items-center md:justify-center md:py-8">
      <div className="relative mx-auto flex h-dvh w-full max-w-[402px] flex-col overflow-hidden bg-[#f2f2f7] md:h-[844px] md:rounded-[44px] md:border md:border-white/15 md:shadow-[0_40px_80px_rgba(0,0,0,0.45)]">
        <div className="pointer-events-none absolute top-2 left-1/2 z-20 hidden h-[28px] w-[118px] -translate-x-1/2 rounded-full bg-black md:block" />
        <header className="glass relative z-10 flex items-end justify-between px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-2.5 md:pt-11">
          <div className="w-[72px] text-[17px]">
            {nested ? (
              <Link href="/me" className="pressable inline-flex text-[#007aff]">
                ‹ 我的
              </Link>
            ) : extra ? (
              extra
            ) : (
              <span className="text-[13px] font-semibold tracking-wide text-[#34c759]">在线</span>
            )}
          </div>
          <h1 className="text-[17px] font-semibold tracking-[-0.02em] text-[#1c1c1e]">{title}</h1>
          <div className="w-[72px]" />
        </header>
        <div
          className={
            fill
              ? "flex min-h-0 flex-1 flex-col overflow-hidden bg-[#f2f2f7]"
              : "min-h-0 flex-1 overflow-y-auto bg-[#f2f2f7]"
          }
        >
          {children}
        </div>
        {!pathname.startsWith("/ops") && (
          <nav className="glass-tab relative z-10 grid grid-cols-2 pb-[max(8px,env(safe-area-inset-bottom))] pt-1">
            <Link
              href="/"
              className={cn(
                "pressable flex flex-col items-center gap-0.5 py-1 text-[10px] font-medium",
                tab === "chat" ? "text-[#007aff]" : "text-[#8e8e93]",
              )}
            >
              <MessageCircle className="h-[26px] w-[26px]" strokeWidth={tab === "chat" ? 2.2 : 1.7} />
              客服
            </Link>
            <Link
              href="/me"
              className={cn(
                "pressable flex flex-col items-center gap-0.5 py-1 text-[10px] font-medium",
                tab === "me" ? "text-[#007aff]" : "text-[#8e8e93]",
              )}
            >
              <UserRound className="h-[26px] w-[26px]" strokeWidth={tab === "me" ? 2.2 : 1.7} />
              我的
            </Link>
          </nav>
        )}
      </div>
    </div>
  );
}
