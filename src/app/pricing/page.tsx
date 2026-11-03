import Link from "next/link";
import { Check } from "lucide-react";
import { PublicSite } from "@/components/layout/public-site";
import { PRODUCT_NAME_EN } from "@/lib/brand";
import { publicPageMetadata } from "@/lib/geo/facts";
import { cn } from "@/lib/utils";
import { readLocale } from "@/lib/i18n/server";
import { PRO_FREE_DAILY_BUDGET_RATIO, SUBSCRIPTION_POLICY, SUBSCRIPTION_POLICY_ENABLED, formatCnyFen, formatUsageBudget } from "@/lib/billing/subscription-policy";

export const metadata = publicPageMetadata({
  title: "定价",
  description: `智生云算（${PRODUCT_NAME_EN}）Free 与 Pro 订阅按日用量计费；独立预付额度可在账单页充值。`,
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
    tagline: "开箱即用，开始探索智生云算的完整免费能力。",
    cta: "免费开始",
    ctaHref: "/register",
    features: [
      "无需信用卡",
      `每日用量预算：${formatUsageBudget(SUBSCRIPTION_POLICY.plans.free.dailyUsageBudgetFenEquivalent)}`,
      `LLM 与算力共用每日预算；每天 ${SUBSCRIPTION_POLICY.resetAt}（${SUBSCRIPTION_POLICY.resetTimeZone}）重置`,
      `最多 ${SUBSCRIPTION_POLICY.plans.free.concurrentSessionLimit} 个并发会话`,
      `额度耗尽后最多排队 ${SUBSCRIPTION_POLICY.plans.free.pendingQueueCapacity} 个任务；队列满时等到次日重置`,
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
      `每日用量预算：${formatUsageBudget(SUBSCRIPTION_POLICY.plans.pro.dailyUsageBudgetFenEquivalent)}，为 Free 的 ${PRO_FREE_DAILY_BUDGET_RATIO} 倍`,
      `LLM 与算力共用每日预算；每天 ${SUBSCRIPTION_POLICY.resetAt}（${SUBSCRIPTION_POLICY.resetTimeZone}）重置`,
      `最多 ${SUBSCRIPTION_POLICY.plans.pro.concurrentSessionLimit} 个并发会话`,
      `额度耗尽后最多排队 ${SUBSCRIPTION_POLICY.plans.pro.pendingQueueCapacity} 个任务；队列满时等到次日重置`,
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

const TIERS_EN: Tier[] = [
  { ...TIERS[0], name: "Free", tagline: "Explore BioAgent with the free plan.", cta: "Get started", features: ["No credit card required", `Daily usage budget: ${formatCnyFen(SUBSCRIPTION_POLICY.plans.free.dailyUsageBudgetFenEquivalent)} equivalent`, `LLM and compute share the daily budget; resets at ${SUBSCRIPTION_POLICY.resetAt} ${SUBSCRIPTION_POLICY.resetTimeZone}`, `Up to ${SUBSCRIPTION_POLICY.plans.free.concurrentSessionLimit} concurrent sessions`, `Up to ${SUBSCRIPTION_POLICY.plans.free.pendingQueueCapacity} pending tasks; if full, wait for the next daily reset`] },
  { ...TIERS[1], period: "/month", tagline: "A larger daily allowance for research.", features: [`Academic price: ${formatCnyFen(SUBSCRIPTION_POLICY.plans.pro.academicMonthlyPriceFen)}/month for eligible researchers`, `Daily usage budget: ${formatCnyFen(SUBSCRIPTION_POLICY.plans.pro.dailyUsageBudgetFenEquivalent)} equivalent, ${PRO_FREE_DAILY_BUDGET_RATIO} times Free`, `LLM and compute share the daily budget; resets at ${SUBSCRIPTION_POLICY.resetAt} ${SUBSCRIPTION_POLICY.resetTimeZone}`, `Up to ${SUBSCRIPTION_POLICY.plans.pro.concurrentSessionLimit} concurrent sessions`, `Up to ${SUBSCRIPTION_POLICY.plans.pro.pendingQueueCapacity} pending tasks; if full, wait for the next daily reset`] },
  { ...TIERS[2], name: "Enterprise", price: "Custom", tagline: "Secure deployment for your organization.", cta: "Contact our team", features: ["Connect internal data, tools and workflows", "Unlimited daily usage with scalable compute and storage", "Flexible deployment: multi-tenant, single-tenant or customer-hosted VPC", "White-glove onboarding and support", "SSO and role-based access control", "Enterprise-grade encryption and compliance"] },
];

export default async function PricingPage() {
  const en = (await readLocale()) === "en";
  const tiers = en ? TIERS_EN : TIERS;
  return (
    <PublicSite current="pricing">
      <h1 className="text-3xl font-semibold tracking-tight">{en ? "Pricing" : "定价"}</h1>
      <p className="mt-4 leading-relaxed text-muted-foreground">
        {en
          ? `Free and Pro subscriptions are not yet available. These are proposed limits, not active enforcement. The policy is ${SUBSCRIPTION_POLICY_ENABLED ? "enabled" : "disabled"}; prepaid balance is separate and can be added from Billing.`
          : `Free 与 Pro 订阅尚未开放。以下为拟议额度和排队上限，目前尚未执行。每日 ${SUBSCRIPTION_POLICY.resetAt}（${SUBSCRIPTION_POLICY.resetTimeZone}）重置；预付额度独立管理，可在账单页充值。`}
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
