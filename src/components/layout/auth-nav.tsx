"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { T } from "@/lib/i18n";
import { TOKEN_KEY, USER_KEY } from "@/lib/client-auth";
import { readLocal } from "@/lib/safe-storage";

/**
 * 公开顶栏右侧的登录态入口。仅在客户端挂载后读取 localStorage 登录态，
 * 避免 SSR/水合阶段渲染出「登录/注册」的闪变：
 * - 已登录：显示「进入工作台」
 * - 未登录：显示「登录」+「注册试用」
 */
export function AuthNav({ home = false }: { home?: boolean }) {
  const [ready, setReady] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);

  useEffect(() => {
    const uid = readLocal(USER_KEY);
    const token = readLocal(TOKEN_KEY);
    setLoggedIn(Boolean(uid && token));
    setReady(true);
  }, []);

  // 未挂载前渲染占位，避免布局跳动（宽度与两个链接近似）。
  if (!ready) {
    return (
      <span
        aria-hidden
        className="inline-flex h-8 w-28 items-center gap-3 text-muted-foreground"
      />
    );
  }

  if (loggedIn) {
    return (
      <Link
        href="/new"
        className="rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:bg-[var(--accent-hover)]"
      >
        <T>{"进入工作台"}</T>
      </Link>
    );
  }

  return (
    <>
      <Link
        href={home ? "#signin" : "/login"}
        className="text-muted-foreground hover:text-foreground"
      >
        <T>{"登录"}</T>
      </Link>
      <Link
        href="/register"
        className="rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:bg-[var(--accent-hover)]"
      >
        <T>{"注册试用"}</T>
      </Link>
    </>
  );
}
