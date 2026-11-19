import Link from "next/link";
import { BrandLogo } from "@/components/brand/brand-mark";
import { AuthNav } from "@/components/layout/auth-nav";
import { PublicMenu } from "@/components/layout/public-menu";
import { CookieConsent } from "@/components/consent/cookie-consent";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import { COMPANY_NAME, ICP_BEIAN, ICP_BEIAN_URL } from "@/lib/geo/facts";
import { SUPPORT_MAILTO } from "@/lib/brand";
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
  /** Homepage uses a wider frame so marketing and the auth panel sit side by side. */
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
          {/* 小屏收进汉堡面板：这一排链接在 390px 会折成三行，挤在 logo 下面。
              桌面端仍是一行，由 lg 断点切换，两边的链接来自同一份 LINKS。 */}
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
              <T>{"工作台"}</T></Link>
            {/* 登录态由客户端组件读取 localStorage 决定：已登录显示「进入工作台」，
                未登录显示「登录 / 注册试用」，避免已登录用户仍在营销页看到注册入口。 */}
            <AuthNav home={current === "home"} />
          </nav>
        </div>
      </header>
      <main className={`mx-auto w-full flex-1 px-5 ${mainWidth}`}>{children}</main>
      <footer className="border-t border-border">
        <div className={`mx-auto flex w-full ${frame} flex-col gap-3 px-5 py-8 text-sm leading-relaxed text-muted-foreground`}>
          <nav aria-label="页脚" className="flex flex-wrap gap-x-4 gap-y-2">
            <Link href="/" className="hover:text-foreground">
              <T>{"首页"}</T></Link>
            {LINKS.map((link) => (
              <Link key={link.href} href={link.href} className="hover:text-foreground">
                <T>{link.label}</T>
              </Link>
            ))}
            <Link href="/blog" className="hover:text-foreground">
              <T>{"博客"}</T></Link>
            <Link href="/lab" className="hover:text-foreground">
              <T>{"实验室"}</T></Link>
            <Link href="/privacy" className="hover:text-foreground">
              <T>{"隐私政策"}</T></Link>
            <Link href="/terms" className="hover:text-foreground">
              <T>{"服务条款"}</T></Link>
            <a href={SUPPORT_MAILTO} className="hover:text-foreground">
              <T>{"邮件"}</T></a>
          </nav>
          <p>© {COMPANY_NAME}</p>
          <p>
            <a
              href={ICP_BEIAN_URL}
              target="_blank"
              rel="noreferrer"
              className="hover:text-foreground"
            >
              {ICP_BEIAN}
            </a>
          </p>
        </div>
      </footer>
      {/* Cookie 告知只挂在公开页面：工作台的输入区在底部，常驻横幅会压住它。
          文案走 LocaleProvider，英文界面得到的是英文控件名（Accept All / Decline …），
          否则运行时核对会把中文按钮名当成「缺控件」。 */}
      <CookieConsent />
    </div>
  );
}
