import Link from "next/link";
import type { Metadata } from "next";
import { Check } from "lucide-react";
import { PublicSite } from "@/components/layout/public-site";
import { EditorialCtaBanner } from "@/components/marketing/editorial-cta-banner";
import { PRODUCT_NAME_EN, SUPPORT_MAILTO } from "@/lib/brand";
import { publicPageMetadata } from "@/lib/geo/facts";
import { cn } from "@/lib/utils";
import { readLocale } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await readLocale()) === "en";
  return publicPageMetadata({
    title: en ? "Pricing" : "定价",
    description: en
      ? `BioAgent (${PRODUCT_NAME_EN}): start free, upgrade to Pro for ¥100/month or ¥1,000/year, team seats and custom enterprise deployment, and top up prepaid balance on the billing page.`
      : `智生云算（${PRODUCT_NAME_EN}）Free 可注册使用，Pro ¥100/月或 ¥1,000/年，支持团队席位与企业私有部署，预付额度可在账单页充值。`,
    path: "/pricing",
  });
}

/** Team seats and Enterprise have no self-serve checkout; the sales CTA goes to the support mailbox. */
const SALES_MAILTO = SUPPORT_MAILTO;

type TierTone = "light" | "accent" | "dark" | "subtle";

type Tier = {
  eyebrow?: string;
  name: string;
  price: string;
  strikePrice?: string;
  period?: string;
  tagline: string;
  includesLabel: string;
  cta: string;
  ctaHref: string;
  primary?: boolean;
  tone: TierTone;
  badge?: string;
  features: string[];
};

const TIERS: Tier[] = [
  {
    eyebrow: "个人",
    name: "免费",
    price: "¥0",
    period: "",
    tagline: "注册后开始使用 BioAgent。",
    includesLabel: "包含：",
    cta: "免费开始",
    ctaHref: "/register",
    tone: "light",
    features: [
      "无需信用卡",
      "包含每日使用限额",
      "LLM 与算力共用每日预算",
      "私密、安全的数据分析工作区，产出成果知识产权归你所有",
      "超出限额后响应可能变慢，使用量过高时暂停至次日",
    ],
  },
  {
    eyebrow: "研究者",
    name: "Pro",
    price: "¥100",
    period: "/月",
    tagline: "面向高强度研究工作的个人计划。",
    includesLabel: "包含免费版全部功能，以及：",
    cta: "升级到 Pro",
    ctaHref: "/upgrade",
    primary: true,
    tone: "accent",
    features: [
      "学术价格：¥50/月（符合条件者）",
      "每日额度为 Free 的 10 倍",
      "更高的并发与后台任务能力",
      "独立研究工作区与优先超算作业调度",
      "API 访问（预付费余额）",
      "随时可取消或切换方案",
    ],
  },
  {
    eyebrow: "实验室与研发团队",
    name: "团队",
    strikePrice: "¥120",
    price: "¥100",
    period: "/席位/月",
    tagline: "为实验室和研发团队提供集中管理。",
    includesLabel: "包含 Pro 全部功能，以及：",
    cta: "联系销售",
    ctaHref: SALES_MAILTO,
    tone: "dark",
    badge: "限时优惠",
    features: [
      "年付：¥83.34/席位/月，¥1,000/席位/年（省 2 个月）",
      "学术席位：¥50/席位/月",
      "集中管理、管理员控制、团队协作",
      "共享项目、云盘与权限",
      "统一团队账单与用量审计",
    ],
  },
  {
    eyebrow: "大型组织",
    name: "企业",
    price: "定制",
    period: "",
    tagline: "在企业与科研机构内安全部署 BioAgent。",
    includesLabel: "包含团队版全部能力，以及：",
    cta: "联系销售",
    ctaHref: SALES_MAILTO,
    tone: "subtle",
    features: [
      "对接企业内部数据、生信工具与自定义流水线",
      "弹性扩展每日用量、高内存/GPU 算力与云盘存储",
      "灵活部署：多租户、单租户专属托管或私有 VPC 部署",
      "数据绝不用于训练模型，提供专属客户支持与 SLA",
    ],
  },
];

const TIERS_EN: Tier[] = [
  {
    eyebrow: "Individual",
    name: "Free",
    price: "¥0",
    period: "",
    tagline: "Start using BioAgent at no cost.",
    includesLabel: "Includes:",
    cta: "Get started",
    ctaHref: "/register",
    tone: "light",
    features: [
      "No credit card required",
      "Includes a daily usage allowance",
      "LLM and compute share the daily allowance",
      "Private, secure workspace — you own the IP of everything you generate",
      "Responses may slow down after the limit; heavy usage pauses until the next day",
    ],
  },
  {
    eyebrow: "Researchers",
    name: "Pro",
    price: "¥100",
    period: "/month",
    tagline: "For individual researchers running intensive work.",
    includesLabel: "Everything on Free, plus:",
    cta: "Upgrade to Pro",
    ctaHref: "/upgrade",
    primary: true,
    tone: "accent",
    features: [
      "Academic price: ¥50/month for eligible researchers",
      "10x the Free plan's daily allowance",
      "Higher concurrency and background work",
      "A dedicated research workspace with priority HPC access",
      "API access with prepaid balance",
      "Cancel anytime",
    ],
  },
  {
    eyebrow: "Labs & startups",
    name: "Team",
    strikePrice: "¥120",
    price: "¥100",
    period: "/seat/month",
    tagline: "Centralized management for labs and R&D teams.",
    includesLabel: "Everything on Pro, plus:",
    cta: "Contact our team",
    ctaHref: SALES_MAILTO,
    tone: "dark",
    badge: "Limited time discount",
    features: [
      "Annual: ¥83.34/seat/month, ¥1,000/seat/year (2 months free)",
      "Academic seat: ¥50/seat/month",
      "Centralized administration and team collaboration",
      "Shared projects, drive and permissions",
      "Unified billing and organization audit logs",
    ],
  },
  {
    eyebrow: "Organizations",
    name: "Enterprise",
    price: "Custom",
    period: "",
    tagline: "Deploy BioAgent securely across your organization.",
    includesLabel: "Everything on Team, plus:",
    cta: "Contact sales",
    ctaHref: SALES_MAILTO,
    tone: "subtle",
    features: [
      "Integrations with internal data, tools, and workflows",
      "Expandable daily usage, compute, and storage",
      "Flexible deployment: multi-tenant, single-tenant, or private VPC",
      "Zero training on your data with dedicated engineering support",
    ],
  },
];

export default async function PricingPage() {
  const en = (await readLocale()) === "en";
  const tiers = en ? TIERS_EN : TIERS;

  return (
    <PublicSite current="pricing" wide>
      {/* Centered Signifier heading matching Biomni /pricing */}
      <div className="mx-auto max-w-2xl text-center">
        <h1 className="font-display text-4xl font-semibold tracking-tight sm:text-5xl">
          {en ? "Pricing" : "定价"}
        </h1>
        <p className="mt-4 text-base leading-relaxed text-muted-foreground">
          {en
            ? "Simple plans for individual researchers, labs, and enterprises. Upgrade, cancel, or change plans at any time."
            : "面向个人研究者、实验室与企业的清晰方案。可随时升级、取消或更改计划。"}
        </p>
      </div>

      {/* 1:1 Biomni 4-column equal-height pricing grid */}
      <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
        {tiers.map((tier) => {
          const isDark = tier.tone === "dark";
          const isAccent = tier.tone === "accent";
          const isSubtle = tier.tone === "subtle";

          return (
            <section
              key={tier.name}
              className={cn(
                "relative flex flex-col rounded-xl border p-6 transition-shadow hover:shadow-md",
                isDark
                  ? "border-[#1f2737] bg-[#1f2737] text-white shadow-sm"
                  : isAccent
                    ? "border-[#4176E6] bg-[#EDF3FE] text-[#0F1115] shadow-sm ring-1 ring-[#4176E6]/25"
                    : isSubtle
                      ? "border-border bg-[#F1F3F5]/80 text-foreground"
                      : "border-border bg-card text-foreground",
              )}
            >
              {tier.badge ? (
                <span className="absolute -top-3 right-4 inline-flex items-center rounded-full bg-[#4176E6] px-3 py-0.5 text-[11px] font-semibold text-white shadow-sm">
                  {tier.badge}
                </span>
              ) : null}

              {tier.eyebrow ? (
                <p
                  className={cn(
                    "text-xs font-medium",
                    isDark ? "text-white/65" : isAccent ? "text-[#2F4C8F]" : "text-muted-foreground",
                  )}
                >
                  {tier.eyebrow}
                </p>
              ) : null}

              <h2 className="mt-1 font-display text-2xl font-semibold tracking-tight">{tier.name}</h2>

              <div className="mt-2 flex flex-wrap items-baseline gap-1.5">
                {tier.strikePrice ? (
                  <span
                    className={cn(
                      "text-lg font-normal line-through tabular-nums",
                      isDark ? "text-white/45" : "text-muted-foreground",
                    )}
                  >
                    {tier.strikePrice}
                  </span>
                ) : null}
                <span className="font-display text-3xl font-semibold tabular-nums">{tier.price}</span>
                {tier.period ? (
                  <span className={cn("text-sm", isDark ? "text-white/75" : "text-muted-foreground")}>
                    {tier.period}
                  </span>
                ) : null}
              </div>

              <p
                className={cn(
                  "mt-3 text-xs leading-relaxed",
                  isDark ? "text-white/75" : isAccent ? "text-[#2E4780]" : "text-muted-foreground",
                )}
              >
                {tier.tagline}
              </p>

              <p
                className={cn(
                  "mt-4 border-b pb-3 text-xs font-medium",
                  isDark
                    ? "border-white/15 text-white/90"
                    : isAccent
                      ? "border-[#4176E6]/20 text-[#1F2737]"
                      : "border-border text-foreground",
                )}
              >
                {tier.includesLabel}
              </p>

              <ul className="mt-4 flex-1 space-y-2.5 text-xs leading-relaxed">
                {tier.features.map((f) => (
                  <li key={f} className="flex items-start gap-2">
                    <Check
                      className={cn(
                        "mt-0.5 h-3.5 w-3.5 shrink-0",
                        isDark ? "text-[#7AAAFF]" : "text-[#4176E6]",
                      )}
                    />
                    <span className={isDark ? "text-white/85" : isAccent ? "text-[#1F2737]" : "text-muted-foreground"}>
                      {f}
                    </span>
                  </li>
                ))}
              </ul>

              <Link
                href={tier.ctaHref}
                className={cn(
                  "mt-6 inline-flex items-center justify-center rounded-lg px-4 py-2.5 text-sm font-medium transition-colors",
                  isDark
                    ? "bg-white text-[#0F1115] hover:bg-white/90"
                    : isAccent
                      ? "bg-[#4176E6] text-white hover:bg-[#2F4C8F]"
                      : "border border-input bg-background text-foreground hover:bg-accent",
                )}
              >
                {tier.cta}
              </Link>
            </section>
          );
        })}
      </div>

      {/* Separate prepaid balance disclosure */}
      <section className="mt-10 rounded-xl border border-border bg-card p-6 sm:flex sm:items-center sm:justify-between sm:gap-8">
        <div>
          <h2 className="text-lg font-semibold">{en ? "Separate prepaid balance" : "独立预付额度"}</h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted-foreground">
            {en
              ? "Prepaid funds are separate from the Free/Pro daily allowance. Daily quota exhaustion does not trigger an automatic prepaid purchase. Add funds in Billing when you choose to use prepaid balance."
              : "预付余额与 Free/Pro 订阅日额度分开管理。日额度用完不会自动转为预付扣款；需要使用预付余额时，可在账单页自行充值。"}
          </p>
        </div>
        <Link
          href="/wallet"
          className="mt-4 inline-flex shrink-0 items-center justify-center rounded-lg border border-input bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-accent sm:mt-0"
        >
          {en ? "Open Billing" : "打开账单与充值"}
        </Link>
      </section>

      <p className="mt-10 text-center text-sm text-muted-foreground">
        {en ? "Questions about pricing? See " : "对定价有疑问？查看"}{" "}
        <a
          href="https://bioagent.cloud/docs/pricing-faq"
          className="font-medium text-foreground underline underline-offset-4 hover:text-primary"
        >
          {en ? "Pricing FAQ" : "定价常见问题"}
        </a>
        {en ? ", or contact " : "，或联系"}{" "}
        <a
          href={SALES_MAILTO}
          className="font-medium text-foreground underline underline-offset-4 hover:text-primary"
        >
          bioagent@mail.grokbot.com
        </a>
        。
      </p>

      <EditorialCtaBanner
        headline={en ? "Try the new way biologists work" : "开启全新的生命科研工作方式"}
        ctaLabel={en ? "Start for free" : "免费开始使用"}
        ctaHref="/register"
        secondaryLabel={en ? "Open workbench" : "进入工作台"}
        secondaryHref="/new"
      />
    </PublicSite>
  );
}
