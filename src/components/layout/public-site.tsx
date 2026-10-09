import Image from "next/image";
import Link from "next/link";
import { COMPANY_NAME, DISAMBIGUATION_BLOCK } from "@/lib/geo/facts";

const LINKS = [
  { href: "/about", id: "about", label: "关于" },
  { href: "/faq", id: "faq", label: "常见问题" },
  { href: "/capabilities", id: "capabilities", label: "能力目录" },
] as const;

export type PublicPageId = "home" | (typeof LINKS)[number]["id"];

export function PublicSite({
  current,
  children,
}: {
  current: PublicPageId;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4">
          <Link href="/" className="inline-flex items-center">
            <Image
              src="/biogenius-horizontal.svg"
              alt="智生云算 BioGenius"
              width={176}
              height={50}
              unoptimized
              priority
              className="h-8 w-auto"
            />
          </Link>
          <nav aria-label="公开页面" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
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
                  {link.label}
                </Link>
              );
            })}
            <Link href="/workbench" className="text-muted-foreground hover:text-foreground">
              工作台
            </Link>
            <Link href="/login" className="text-muted-foreground hover:text-foreground">
              登录
            </Link>
            <Link
              href="/register"
              className="rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:bg-[var(--accent-hover)]"
            >
              注册试用
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-5 py-12">{children}</main>
      <footer className="border-t border-border">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-5 py-8 text-sm leading-relaxed text-muted-foreground">
          <nav aria-label="页脚" className="flex flex-wrap gap-x-4 gap-y-2">
            <Link href="/" className="hover:text-foreground">
              首页
            </Link>
            {LINKS.map((link) => (
              <Link key={link.href} href={link.href} className="hover:text-foreground">
                {link.label}
              </Link>
            ))}
          </nav>
          <p>{DISAMBIGUATION_BLOCK}</p>
          <p>© {COMPANY_NAME}</p>
        </div>
      </footer>
    </div>
  );
}
