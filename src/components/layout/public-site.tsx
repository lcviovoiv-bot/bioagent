import Link from "next/link";
import { BrandLogo } from "@/components/brand/brand-mark";
import { AuthNav } from "@/components/layout/auth-nav";
import { PublicMenu } from "@/components/layout/public-menu";
import { CookieConsent } from "@/components/consent/cookie-consent";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH, SUPPORT_MAILTO } from "@/lib/brand";
import { COMPANY_NAME, ICP_BEIAN, ICP_BEIAN_URL } from "@/lib/geo/facts";
import { T } from "@/lib/i18n";

const LINKS = [
  { href: "/use-cases", id: "use-cases", label: "用例" },
  { href: "/enterprise", id: "enterprise", label: "企业" },
  { href: "/research", id: "research", label: "科研" },
  { href: "/careers", id: "careers", label: "招聘" },
  { href: "/docs", id: "docs", label: "文档" },
  { href: "/docs/introduction", id: "about", label: "关于" },
  { href: "/pricing", id: "pricing", label: "定价" },
  { href: "/capabilities", id: "capabilities", label: "能力目录" },
  { href: "https://bioagent.cloud/docs/faq", id: "faq", label: "常见问题" },
] as const;

export type PublicPageId = "home" | (typeof LINKS)[number]["id"] | "privacy" | "terms";

/** 桌面端「工作台」是独立一格，小屏收进面板后要跟着进去，否则手机上只剩登录入口。 */
const MOBILE_LINKS = [...LINKS, { href: "/new", id: "workbench", label: "工作台" }];

export function PublicSite({
  current,
  wide = false,
  children,
}: {
  current: PublicPageId;
  /** Homepage and gallery/pricing pages use a wider frame. */
  wide?: boolean;
  children: React.ReactNode;
}) {
  const frame = wide ? "max-w-6xl" : "max-w-5xl";
  const mainWidth = wide ? "max-w-6xl py-8 lg:py-10" : "max-w-3xl py-12";
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="border-b border-border">
        <div className={`mx-auto flex w-full ${frame} items-center justify-between gap-x-6 gap-y-3 px-5 py-4`}>
          <Link href="/" className="inline-flex items-center" aria-label={`${PRODUCT_NAME_ZH} ${PRODUCT_NAME_EN}`}>
            <BrandLogo size={32} wordmarkClassName="text-xl" />
          </Link>
          <div className="flex items-center gap-2 lg:hidden">
            <AuthNav home={current === "home"} />
            <PublicMenu links={MOBILE_LINKS} current={current} />
          </div>
          <nav aria-label="公开页面" className="hidden flex-wrap items-center gap-x-4 gap-y-2 text-sm lg:flex">
            {LINKS.map((link) => {
              const active = current === link.id;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={
                    active
                      ? "font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }
                >
                  <T>{link.label}</T>
                </Link>
              );
            })}
            <Link href="/new" className="text-muted-foreground hover:text-foreground">
              <T>{"工作台"}</T>
            </Link>
            <AuthNav home={current === "home"} />
          </nav>
        </div>
      </header>
      <main className={`mx-auto w-full flex-1 px-5 ${mainWidth}`}>{children}</main>

      {/* 1:1 Biomni 4-column editorial footer */}
      <footer className="mt-16 border-t border-border bg-[#F9FAFB]/80">
        <div className={`mx-auto grid w-full ${frame} gap-10 px-5 py-12 text-sm text-muted-foreground md:grid-cols-[1.5fr_1fr_1fr_1fr]`}>
          <div className="space-y-3">
            <Link href="/" className="inline-flex items-center">
              <BrandLogo size={26} wordmarkClassName="text-base" />
            </Link>
            <p className="max-w-xs text-xs leading-relaxed">
              <T>{"面向生物学家的协作式 AI 智能体，让每一次科研发现更可靠、更高效。"}</T>
            </p>
            <div className="space-y-1 pt-2 text-xs">
              <p>© {COMPANY_NAME}</p>
              <p>
                <a href={ICP_BEIAN_URL} target="_blank" rel="noreferrer" className="hover:text-foreground">
                  {ICP_BEIAN}
                </a>
              </p>
            </div>
          </div>

          <nav aria-label="页脚产品" className="space-y-2.5 text-xs">
            <p className="font-semibold text-foreground"><T>{"产品"}</T></p>
            <ul className="space-y-2">
              <li><Link href="/" className="hover:text-foreground"><T>{"首页"}</T></Link></li>
              <li><Link href="/new" className="hover:text-foreground"><T>{"工作台"}</T></Link></li>
              <li><Link href="/use-cases" className="hover:text-foreground"><T>{"用例"}</T></Link></li>
              <li><Link href="/enterprise" className="hover:text-foreground"><T>{"企业"}</T></Link></li>
              <li><Link href="/capabilities" className="hover:text-foreground"><T>{"能力目录"}</T></Link></li>
              <li><Link href="/pricing" className="hover:text-foreground"><T>{"定价"}</T></Link></li>
              <li><Link href="/lab" className="hover:text-foreground"><T>{"实验室"}</T></Link></li>
            </ul>
          </nav>

          <nav aria-label="页脚资源" className="space-y-2.5 text-xs">
            <p className="font-semibold text-foreground"><T>{"资源"}</T></p>
            <ul className="space-y-2">
              <li><Link href="/docs" className="hover:text-foreground"><T>{"文档"}</T></Link></li>
              <li><Link href="/docs/whats-new" className="hover:text-foreground"><T>{"更新日志"}</T></Link></li>
              <li><Link href="/docs/introduction" className="hover:text-foreground"><T>{"关于"}</T></Link></li>
              <li><Link href="/research" className="hover:text-foreground"><T>{"科研"}</T></Link></li>
              <li><Link href="/blog" className="hover:text-foreground"><T>{"博客"}</T></Link></li>
              <li><Link href="/careers" className="hover:text-foreground"><T>{"招聘"}</T></Link></li>
              <li><Link href="https://bioagent.cloud/docs/faq" className="hover:text-foreground"><T>{"常见问题"}</T></Link></li>
            </ul>
          </nav>

          <nav aria-label="页脚合规" className="space-y-2.5 text-xs">
            <p className="font-semibold text-foreground"><T>{"合规与联系"}</T></p>
            <ul className="space-y-2">
              <li><Link href="/terms" className="hover:text-foreground"><T>{"服务条款"}</T></Link></li>
              <li><Link href="/privacy" className="hover:text-foreground"><T>{"隐私政策"}</T></Link></li>
              <li><a href={SUPPORT_MAILTO} className="hover:text-foreground"><T>{"邮件"}</T></a></li>
            </ul>
          </nav>
        </div>
      </footer>
      <CookieConsent />
    </div>
  );
}
