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
  const tab = pathname.startsWith("/me") ? "me" : pathname.startsWith("/ops") ? "ops" : "chat";

  return (
    <div className="min-h-dvh bg-[#1a1a1a] md:flex md:items-center md:justify-center md:py-6">
      <div className="mx-auto flex h-dvh w-full max-w-[430px] flex-col bg-[#ededed] shadow-2xl md:h-[844px] md:overflow-hidden md:rounded-[2rem] md:border md:border-black/20">
        <header className="flex items-center justify-between bg-[#ededed] px-4 pb-2 pt-[calc(env(safe-area-inset-top)+10px)]">
          <div className="w-16 text-sm text-neutral-500">
            {pathname.startsWith("/me/") ? (
              <Link href="/me" className="text-[#576b95]">
                返回
              </Link>
            ) : extra ? (
              extra
            ) : null}
          </div>
          <h1 className="text-[17px] font-medium">{title}</h1>
          <div className="w-16 text-right text-xs text-[#07c160]">在线</div>
        </header>
        <div className={fill ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "min-h-0 flex-1 overflow-y-auto"}>
          {children}
        </div>
        {!pathname.startsWith("/ops") && (
          <nav className="grid grid-cols-2 border-t border-black/5 bg-white pb-[env(safe-area-inset-bottom)]">
            <Link
              href="/"
              className={cn(
                "flex flex-col items-center gap-0.5 py-2 text-xs",
                tab === "chat" ? "text-[#07c160]" : "text-neutral-500",
              )}
            >
              <MessageCircle className="h-6 w-6" />
              客服
            </Link>
            <Link
              href="/me"
              className={cn(
                "flex flex-col items-center gap-0.5 py-2 text-xs",
                tab === "me" ? "text-[#07c160]" : "text-neutral-500",
              )}
            >
              <UserRound className="h-6 w-6" />
              我的
            </Link>
          </nav>
        )}
      </div>
    </div>
  );
}
