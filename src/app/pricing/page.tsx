import Link from "next/link";
import { Check } from "lucide-react";
import { PublicSite } from "@/components/layout/public-site";
import { PRODUCT_NAME_EN } from "@/lib/brand";
import { publicPageMetadata } from "@/lib/geo/facts";
import { cn } from "@/lib/utils";

export const metadata = publicPageMetadata({
  title: "定价",
  description:
    `智生云算（${PRODUCT_NAME_EN}）定价：免费版开箱即用，Pro 与团队订阅尚未开放，企业需求请联系我们。`,
  path: "/pricing",
});

type Tier = {
  name: string;
  price: string;
  period?: string;
  tagline: string;
  cta: string;
  ctaHref: string;
  primary?: boolean;
  badge?: string;
  features: string[];
};

const TIERS: Tier[] = [
  {
    name: "免费",
    price: "¥0",
    tagline: "开箱即用，开始探索智生云算的完整免费能力。",
    cta: "免费开始",
    ctaHref: "/register",
    features: [
      "无需信用卡",
      "私密、安全的数据工作区",
      "你生成的所有内容，知识产权归你",
      "支持并发任务与可扩展的算力",
      "支持高性能计算（CPU 与 GPU 作业）",
    ],
  },
  {
    name: "Pro",
    price: "¥100",
    period: "/月",
    tagline: "为研究者解锁更高生产力。",
    cta: "立即开始",
    ctaHref: "/register?plan=pro",
    primary: true,
    badge: "最受欢迎",
    features: [
      "教育邮箱（.edu）规划价格为 ¥50/月",
      "每日用量为免费版的 10 倍",
      "更多并发任务",
      "更高算力与更大内存",
      "HPC 作业优先访问",
      "随时取消",
      "更多能力即将上线",
    ],
  },
  {
    name: "团队",
    price: "¥100",
    period: "/席位/月",
    tagline: "为初创公司与学术实验室加速研究。",
    cta: "立即开始",
    ctaHref: "/register?plan=team",
    badge: "限时折扣",
    features: [
      "集中式管理员工作区与账单",
      "管理团队成员的管理员控制",
      "团队协作功能即将上线",
    ],
  },
  {
    name: "企业",
    price: "定制",
    tagline: "在你的组织内安全部署智生云算。",
    cta: "联系我们的团队",
    ctaHref: "/about",
    features: [
      "接入内部数据、工具与工作流",
      "无限制的每日用量，算力与存储可扩展",
      "灵活部署：多租户、单租户或客户托管 VPC",
      "白手套式上线与支持",
      "SSO 与基于角色的访问控制",
      "企业级加密与合规",
    ],
  },
];

export default function PricingPage() {
  return (
    <PublicSite current="pricing">
      <h1 className="text-3xl font-semibold tracking-tight">定价</h1>
      <p className="mt-4 leading-relaxed text-muted-foreground">
        从免费版开始探索。Pro 与团队订阅尚未开放，以下价格和权益为规划内容；企业需求请联系我们。
      </p>

      <div className="mt-10 grid gap-6 md:grid-cols-2">
        {TIERS.map((tier) => (
          <section
            key={tier.name}
            className={cn(
              "relative flex flex-col rounded-xl border bg-card p-6 shadow-sm",
              tier.primary ? "border-primary ring-2 ring-primary/30" : "border-border",
            )}
          >
            {tier.badge && (
              <span
                className={cn(
                  "absolute -top-3 right-4 inline-flex items-center rounded-full px-3 py-0.5 text-xs font-semibold",
                  tier.primary
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-foreground",
                )}
              >
                {tier.badge}
              </span>
            )}
            <h2 className="text-lg font-semibold">{tier.name}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{tier.tagline}</p>
            <div className="mt-4 flex items-baseline gap-1">
              <span className="text-3xl font-semibold tabular-nums">{tier.price}</span>
              {tier.period && <span className="text-sm text-muted-foreground">{tier.period}</span>}
            </div>
            <ul className="mt-6 flex-1 space-y-2.5 text-sm">
              {tier.features.map((f) => (
                <li key={f} className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <span className="text-muted-foreground">{f}</span>
                </li>
              ))}
            </ul>
            {tier.name === "Pro" || tier.name === "团队" ? (
              <span aria-disabled="true" className="mt-6 inline-flex items-center justify-center rounded-lg border border-input px-4 py-2.5 text-sm text-muted-foreground">订阅尚未开放</span>
            ) : (
            <Link
              href={tier.ctaHref}
              className={cn(
                "mt-6 inline-flex items-center justify-center rounded-lg px-4 py-2.5 text-sm font-medium transition-colors",
                tier.primary
                  ? "bg-primary text-primary-foreground hover:bg-[var(--accent-hover)]"
                  : "border border-input bg-background hover:bg-accent hover:text-accent-foreground",
              )}
            >
              {tier.cta}
            </Link>
            )}
          </section>
        ))}
      </div>

      <p className="mt-10 text-sm text-muted-foreground">
        对定价有疑问？查看{" "}
        <Link href="/faq" className="font-medium underline underline-offset-4 hover:text-foreground">
          定价常见问题
        </Link>
        ，或联系{" "}
        <a href="mailto:bioagent@mail.grokbot.com" className="font-medium underline underline-offset-4 hover:text-foreground">
          bioagent@mail.grokbot.com
        </a>
        。
      </p>
    </PublicSite>
  );
}
