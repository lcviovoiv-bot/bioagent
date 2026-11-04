import { permanentRedirect } from "next/navigation";

/**
 * 旧 `/ops/*` 入口的兼容重定向。
 *
 * 两套后台合并后只有 `/admin`；外部收藏、飞书通知和文档里可能仍指向旧地址。
 * 用 308 永久重定向到新地址，保留子路径（例如 /ops/customers/abc →
 * /admin/customers/abc），未知路径回到总览。
 */
const SECTION_MAP: Record<string, string> = {
  customers: "/admin/customers",
  conversations: "/admin/conversations",
  jobs: "/admin/jobs",
  invoices: "/admin/invoices",
  ledgers: "/admin/ledgers",
  feedback: "/admin/feedback",
  reviews: "/admin/reviews",
  biomni: "/admin/dashboard",
};

export default async function OpsRedirectPage({
  params,
}: {
  params: Promise<{ rest?: string[] }>;
}) {
  const { rest = [] } = await params;
  const [head, ...tail] = rest;
  const base = head && SECTION_MAP[head] ? SECTION_MAP[head] : "/admin/dashboard";
  const suffix = tail.length ? `/${tail.map((part) => encodeURIComponent(part)).join("/")}` : "";
  permanentRedirect(`${base}${suffix}`);
}
