import Link from "next/link";
import type { Metadata } from "next";
import { Check } from "lucide-react";
import { PublicSite } from "@/components/layout/public-site";
import { PRODUCT_NAME_EN } from "@/lib/brand";
import { publicPageMetadata } from "@/lib/geo/facts";
import { cn } from "@/lib/utils";
import { readLocale } from "@/lib/i18n/server";
import { PRO_FREE_DAILY_USAGE_POINT_RATIO, SUBSCRIPTION_POLICY, formatCnyFen, formatDailyUsagePoints } from "@/lib/billing/subscription-policy";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await readLocale()) === "en";
  return publicPageMetadata({
    title: en ? "Pricing" : "定价",
    description: en
      ? `BioAgent (${PRODUCT_NAME_EN}): Free plans can be created now; Pro subscriptions and daily usage points are not open yet; prepaid balance can be topped up on the billing page.`
      : `智生云算（${PRODUCT_NAME_EN}）Free 可注册使用，Pro 订阅与每日用量积分尚未开放；预付额度可在账单页充值。`,
    path: "/pricing",
  });
}

/** Team seats have no self-serve checkout; the sales CTA goes to the sales mailbox. */
const SALES_MAILTO = "mailto:bioagent@mail.grokbot.com";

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
    price: "$0",
    period: "",
    tagline: "注册后开始使用 BioAgent。",
    cta: "免费开始",
    ctaHref: "/register",
    features: [
      "无需信用卡",
      "包含每日使用限额",
      "LLM 与算力共用每日预算",
      "超出限额后响应可能变慢，使用量过高时暂停至次日",
    ],
  },
  {
    name: "Pro",
    price: "$100",
    period: "/月",
    tagline: "面向高强度研究工作的个人计划。",
    cta: "立即开始",
    ctaHref: "/register?plan=pro",
    primary: true,
    features: [
      "学术价格：$50/月（符合条件者）",
      "每日额度为 Free 的 10 倍",
      "更高的并发与后台任务能力",
      "独立研究工作区",
      "API 访问（预付费余额）",
    ],
  },
  {
    name: "团队",
    price: "$100",
    period: "/席位/月",
    tagline: "为实验室和研发团队提供集中管理。",
    cta: "联系销售",
    ctaHref: SALES_MAILTO,
    features: [
      "年付：$83.34/席位/月，$1,000/席位/年（省 2 个月）",
      "学术席位：$50/席位/月",
      "集中管理、管理员控制、团队协作",
      "共享项目、云盘与权限",
    ],
  },
];

const TIERS_EN: Tier[] = [
  {
    name: "Free",
    price: "$0",
    period: "",
    tagline: "Start using BioAgent at no cost.",
    cta: "Get started",
    ctaHref: "/register",
    features: [
      "No credit card required",
      "Includes a daily usage allowance",
      "LLM and compute share the daily allowance",
      "Responses may slow down after the limit; heavy usage pauses until the next day",
    ],
  },
  {
    name: "Pro",
    price: "$100",
    period: "/month",
    tagline: "For individual researchers running intensive work.",
    cta: "Get started",
    ctaHref: "/register?plan=pro",
    primary: true,
    features: [
      "Academic price: $50/month for eligible researchers",
      "10x the Free plan's daily allowance",
      "Higher concurrency and background work",
      "A dedicated research workspace",
      "API access with prepaid balance",
    ],
  },
  {
    name: "Team",
    price: "$100",
    period: "/seat/month",
    tagline: "Centralized management for labs and R&D teams.",
    cta: "Contact sales",
    ctaHref: SALES_MAILTO,
    features: [
      "Annual: $83.34/seat/month, $1,000/seat/year (2 months free)",
      "Academic seat: $50/seat/month",
      "Centralized administration and team collaboration",
      "Shared projects, drive and permissions",
    ],
  },
];

export default async function PricingPage() {
  const en = (await readLocale()) === "en";
  const tiers = en ? TIERS_EN : TIERS;
  return (
    <PublicSite current="pricing">
      <h1 className="text-3xl font-semibold tracking-tight">{en ? "Pricing" : "定价"}</h1>
      <p className="mt-4 leading-relaxed text-muted-foreground">
        {en
          ? `Simple plans for individual researchers and teams. Upgrade, cancel, or change plans at any time.`
          : `面向个人研究者和团队的简单计划。可随时升级、取消或更改计划。`}
      </p>

      <div className="mt-10 grid gap-6 md:grid-cols-3">
        {tiers.map((tier, index) => (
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
            {index === 1 ? (
              <span className="mt-6 inline-flex items-center justify-center rounded-lg border border-input px-4 py-2.5 text-sm text-muted-foreground">{en ? "Subscription not yet available" : "订阅尚未开放"}</span>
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

      <section className="mt-8 rounded-xl border border-border bg-card p-6">
        <h2 className="text-lg font-semibold">{en ? "Separate prepaid balance" : "独立预付额度"}</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {en
            ? "Prepaid funds are separate from the Free/Pro daily allowance. Daily quota exhaustion does not trigger an automatic prepaid purchase. Add funds in Billing when you choose to use prepaid balance."
            : "预付余额与 Free/Pro 订阅日额度分开管理。日额度用完不会自动转为预付扣款；需要使用预付余额时，可在账单页自行充值。"}
        </p>
        <Link href="/wallet" className="mt-4 inline-flex text-sm font-medium underline underline-offset-4 hover:text-foreground">
          {en ? "Open Billing" : "打开账单与充值"}
        </Link>
      </section>

      <p className="mt-10 text-sm text-muted-foreground">
        {en ? "Questions about pricing? See " : "对定价有疑问？查看"}{" "}
        <a href="https://bioagent.cloud/docs/faq" className="font-medium underline underline-offset-4 hover:text-foreground">
          {en ? "pricing FAQ" : "定价常见问题"}
        </a>
        {en ? ", or contact " : "，或联系"}{" "}
        <a href={SALES_MAILTO} className="font-medium underline underline-offset-4 hover:text-foreground">
          bioagent@mail.grokbot.com
        </a>
        。
      </p>
    </PublicSite>
  );
}
