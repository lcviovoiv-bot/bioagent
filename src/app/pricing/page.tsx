import Link from "next/link";
import { Check } from "lucide-react";
import { PublicSite } from "@/components/layout/public-site";
import { PRODUCT_NAME_EN } from "@/lib/brand";
import { publicPageMetadata } from "@/lib/geo/facts";
import { cn } from "@/lib/utils";
import { readLocale } from "@/lib/i18n/server";
import { PRO_FREE_DAILY_USAGE_POINT_RATIO, SUBSCRIPTION_POLICY, formatCnyFen, formatDailyUsagePoints } from "@/lib/billing/subscription-policy";

export const metadata = publicPageMetadata({
  title: "定价",
  description: `智生云算（${PRODUCT_NAME_EN}）Free 可注册使用，Pro 订阅与每日用量积分尚未开放；预付额度可在账单页充值。`,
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
    price: formatCnyFen(SUBSCRIPTION_POLICY.plans.free.monthlyPriceFen),
    tagline: "注册后开始使用智生云算。",
    cta: "免费开始",
    ctaHref: "/register",
    features: [
      "无需信用卡",
      `每日额度：${formatDailyUsagePoints(SUBSCRIPTION_POLICY.plans.free.dailyUsagePoints)}`,
      `LLM 与算力共用每日预算；每天 ${SUBSCRIPTION_POLICY.resetAt}（${SUBSCRIPTION_POLICY.resetTimeZone}）重置`,
      `最多 ${SUBSCRIPTION_POLICY.plans.free.concurrentSessionLimit} 个并发会话`,
      `订阅积分不是钱包余额；额度耗尽后最多排队 ${SUBSCRIPTION_POLICY.plans.free.pendingQueueCapacity} 个任务，队列满时等到次日重置`,
    ],
  },
  {
    name: "Pro",
    price: formatCnyFen(SUBSCRIPTION_POLICY.plans.pro.monthlyPriceFen),
    period: "/月",
    tagline: "以每日额度支持更高强度的研究工作。",
    cta: "立即开始",
    ctaHref: "/register?plan=pro",
    primary: true,
    features: [
      `学术价格：${formatCnyFen(SUBSCRIPTION_POLICY.plans.pro.academicMonthlyPriceFen)}/月（符合条件者）`,
      `每日额度：${formatDailyUsagePoints(SUBSCRIPTION_POLICY.plans.pro.dailyUsagePoints)}，为 Free 的 ${PRO_FREE_DAILY_USAGE_POINT_RATIO} 倍`,
      `LLM 与算力共用每日预算；每天 ${SUBSCRIPTION_POLICY.resetAt}（${SUBSCRIPTION_POLICY.resetTimeZone}）重置`,
      `最多 ${SUBSCRIPTION_POLICY.plans.pro.concurrentSessionLimit} 个并发会话`,
      `订阅积分不是钱包余额；额度耗尽后最多排队 ${SUBSCRIPTION_POLICY.plans.pro.pendingQueueCapacity} 个任务，队列满时等到次日重置`,
    ],
  },
  {
    name: "企业",
    price: "定制",
    tagline: "部署与集成需求按实际情况评估。",
    cta: "联系我们的团队",
    ctaHref: "/about",
    features: ["联系我们评估部署和集成需求。"],
  },
];

const TIERS_EN: Tier[] = [
  { ...TIERS[0], name: "Free", tagline: "Explore BioAgent with the free plan.", cta: "Get started", features: ["No credit card required", `Daily allowance: ${SUBSCRIPTION_POLICY.plans.free.dailyUsagePoints} subscription usage points`, "Subscription usage points are not wallet credits", `LLM and compute share the daily allowance; resets at ${SUBSCRIPTION_POLICY.resetAt} ${SUBSCRIPTION_POLICY.resetTimeZone}`, `Up to ${SUBSCRIPTION_POLICY.plans.free.concurrentSessionLimit} concurrent sessions`, `Up to ${SUBSCRIPTION_POLICY.plans.free.pendingQueueCapacity} pending tasks; if full, wait for the next daily reset`] },
  { ...TIERS[1], period: "/month", tagline: "A larger daily allowance for research.", features: [`Academic price: ${formatCnyFen(SUBSCRIPTION_POLICY.plans.pro.academicMonthlyPriceFen)}/month for eligible researchers`, `Daily allowance: ${SUBSCRIPTION_POLICY.plans.pro.dailyUsagePoints} subscription usage points, ${PRO_FREE_DAILY_USAGE_POINT_RATIO} times Free`, "Subscription usage points are not wallet credits", `LLM and compute share the daily allowance; resets at ${SUBSCRIPTION_POLICY.resetAt} ${SUBSCRIPTION_POLICY.resetTimeZone}`, `Up to ${SUBSCRIPTION_POLICY.plans.pro.concurrentSessionLimit} concurrent sessions`, `Up to ${SUBSCRIPTION_POLICY.plans.pro.pendingQueueCapacity} pending tasks; if full, wait for the next daily reset`] },
  { ...TIERS[2], name: "Enterprise", price: "Custom", tagline: "Custom deployment and integration needs are evaluated with your organization.", cta: "Contact our team", features: ["Contact us to discuss deployment and integration requirements"] },
];

export default async function PricingPage() {
  const en = (await readLocale()) === "en";
  const tiers = en ? TIERS_EN : TIERS;
  return (
    <PublicSite current="pricing">
      <h1 className="text-3xl font-semibold tracking-tight">{en ? "Pricing" : "定价"}</h1>
      <p className="mt-4 leading-relaxed text-muted-foreground">
        {en
          ? `Free registration is available. Pro subscription and subscription usage points are not yet active. These values are proposed defaults; prepaid balance is separate and can be added from Billing.`
          : `Free 可注册使用；Pro 订阅和订阅用量积分尚未启用。以下为拟议默认值，目前不会执行额度或排队限制。预付余额独立管理，可在账单页充值。`}
      </p>

      <div className="mt-10 grid gap-6 md:grid-cols-2">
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

      <p className="mt-5 text-sm leading-relaxed text-muted-foreground">
        {en
          ? `Subscription usage points are a separate meter: 5 points record 1 fen-equivalent of combined LLM and compute usage. They are not wallet cash or wallet credits and do not change the existing wallet conversion.`
          : `订阅用量积分是独立计量单位：5 积分记 1 分的 LLM 与算力用量等值，不是钱包现金或钱包积分，也不改变现有钱包积分兑换比例。`}
      </p>

      <p className="mt-10 text-sm text-muted-foreground">
        {en ? "Questions about pricing? See " : "对定价有疑问？查看"}{" "}
        <Link href="/faq" className="font-medium underline underline-offset-4 hover:text-foreground">
          {en ? "pricing FAQ" : "定价常见问题"}
        </Link>
        {en ? ", or contact " : "，或联系"}{" "}
        <a href="mailto:bioagent@mail.grokbot.com" className="font-medium underline underline-offset-4 hover:text-foreground">
          bioagent@mail.grokbot.com
        </a>
        。
      </p>
    </PublicSite>
  );
}
