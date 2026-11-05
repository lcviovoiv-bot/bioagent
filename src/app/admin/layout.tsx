import type { Metadata } from "next";
import { cookies } from "next/headers";
import { OPS_COOKIE, SUPER_ADMIN_ROLE, resolveAdminToken } from "@/lib/auth";
import { AdminShell } from "@/components/admin/admin-shell";
import { AdminLogin } from "@/components/admin/admin-login";

export const metadata: Metadata = {
  title: "管理后台 · BioAgent",
  robots: { index: false, follow: false },
};

// 后台布局按请求读取管理员会话，不能静态预渲染。
export const dynamic = "force-dynamic";

/**
 * 后台唯一的服务端门禁。
 *
 * 之前 `/admin` 在客户端逐个模块处理 401/403 并内嵌登录表单，`/ops` 又在自己
 * 的页面里再写一遍“请先登录”。现在会话在这里判定一次：
 *   - 没有会话 → 登录屏（保留原 URL，登录后刷新即进入目标页）
 *   - 有会话但不是 super → 同一登录屏，提示需要超级管理员
 *   - 有 super 会话 → 统一外壳 + 页面
 *
 * 只取后台那枚 cookie 并按值解析，不再把所有 cookie 拼成 `cookie` 头塞进自造的
 * Request：`cookies()` 交出的值已经解码，任何带中文的 cookie（`%E4%B8%AD` 之类）
 * 回填进请求头都会抛 ByteString TypeError，整页 500。
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const store = await cookies();
  const admin = await resolveAdminToken(store.get(OPS_COOKIE)?.value);

  if (!admin) return <AdminLogin />;
  if (admin.role !== SUPER_ADMIN_ROLE) return <AdminLogin forbidden />;

  return <AdminShell admin={{ username: admin.username, role: admin.role }}>{children}</AdminShell>;
}