import type { Metadata } from "next";
import Link from "next/link";
import { LoginPanel } from "@/components/auth/login-panel";
import { PublicSite } from "@/components/layout/public-site";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import {
  ENGLISH_ENTITY,
  META_DESCRIPTION,
  META_TITLE,
  OG_IMAGE,
  SITE_URL,
  TRIPLE_BINDING,
} from "@/lib/geo/facts";

export const metadata: Metadata = {
  title: { absolute: META_TITLE },
  description: META_DESCRIPTION,
  alternates: { canonical: SITE_URL },
  robots: { index: true, follow: true },
  openGraph: {
    type: "website",
    locale: "zh_CN",
    url: SITE_URL,
    siteName: `${PRODUCT_NAME_ZH} ${PRODUCT_NAME_EN}`,
    title: META_TITLE,
    description: META_DESCRIPTION,
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: META_TITLE,
    description: META_DESCRIPTION,
    images: ["/og.png"],
  },
};

export default function HomePage() {
  return (
    <PublicSite current="home" wide>
      <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(22rem,26rem)] lg:gap-12">
        <article>
          <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
            智生云算（{PRODUCT_NAME_EN}）
          </h1>
          <p className="mt-4 text-lg leading-relaxed text-foreground">
            一键式全流程生信分析，帮课题组省时、省力、省经费。
          </p>
          <p className="mt-4 leading-relaxed text-muted-foreground">
            智生云算（{PRODUCT_NAME_EN}）是湖南研域科技有限公司的 AI 智能体生信分析平台。对话提出需求，系统给出可确认的分析计划，确认后才预冻结积分，并把分析作业调度到国家超算长沙（天河）执行，结束后按实际核时结算。
          </p>
          <p className="mt-4 leading-relaxed text-muted-foreground">
            课题组里最耗时间的，往往不是「想做什么分析」，而是：脚本谁写、环境谁配、机时怎么排、账单怎么对。下完数据还要自己找脚本、申请机时、盯日志、出图，再回头对不上这次到底花了多少算力。工具和流水线一散，中间任一步卡住，整周进度就漂着。
          </p>
          <p className="mt-4 leading-relaxed text-muted-foreground">
            智生云算把这条链路收成一键式全流程：对话说清需求，核对计划后再一键确认。少配环境、少在排队和排错里耗掉一周，是省力和省时；确认后预冻结、按实际核时或多退少补，而不是先买死套餐再猜用量，是省经费。先看清要跑什么，再花积分。
          </p>

          <ul className="mt-8 space-y-3 text-sm leading-relaxed">
            <li>
              <span className="font-medium text-foreground">省时。</span>
              <span className="text-muted-foreground"> 计划可见、可改，确认门在算力之前，少在跑到一半才发现参数不对。</span>
            </li>
            <li>
              <span className="font-medium text-foreground">省力。</span>
              <span className="text-muted-foreground"> 少运维脚本和环境，用对话推进转录组等常用分析。</span>
            </li>
            <li>
              <span className="font-medium text-foreground">省经费。</span>
              <span className="text-muted-foreground"> 工作流和账单绑在一起，积分按任务结算，算力成本看得清楚。</span>
            </li>
          </ul>

          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href="/register"
              className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-[var(--accent-hover)]"
            >
              注册试用
            </Link>
            <Link
              href="/capabilities"
              className="rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-muted"
            >
              查看能力目录
            </Link>
            <a
              href="#signin"
              className="rounded-lg px-4 py-2 text-sm font-medium text-sky-700 hover:underline dark:text-sky-400"
            >
              登录
            </a>
          </div>

          <nav aria-label="事实页面" className="mt-10 border-t border-border pt-6">
            <h2 className="text-base font-medium">继续看这三页</h2>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed">
              <li>
                <Link href="/about" className="text-sky-700 hover:underline dark:text-sky-400">
                  关于我们
                </Link>
                <span className="text-muted-foreground">：主体、定位、适合谁，以及同名说明</span>
              </li>
              <li>
                <Link href="/faq" className="text-sky-700 hover:underline dark:text-sky-400">
                  常见问题
                </Link>
                <span className="text-muted-foreground">：计费、天河、试用、人源基因组限制</span>
              </li>
              <li>
                <Link href="/capabilities" className="text-sky-700 hover:underline dark:text-sky-400">
                  能力目录
                </Link>
                <span className="text-muted-foreground">：当前已接通、能出真实结果的分析</span>
              </li>
            </ul>
          </nav>

          <p className="mt-8 text-sm leading-relaxed text-muted-foreground">{TRIPLE_BINDING}</p>
          <p lang="en" className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {ENGLISH_ENTITY}
          </p>
        </article>
        <aside id="signin" aria-label="登录与注册" className="lg:sticky lg:top-6">
          <LoginPanel embedded />
        </aside>
      </div>
    </PublicSite>
  );
}
