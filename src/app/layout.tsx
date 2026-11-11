import type { Metadata } from "next";
import { JsonLd } from "@/components/geo/json-ld";
import { Toaster } from "@/components/ui/sonner";
import { MaintenanceBanner } from "@/components/runtime/maintenance-banner";
import { EnterpriseNoticeBanner } from "@/components/runtime/enterprise-notice-banner";
import { EuAiActNotice } from "@/components/runtime/eu-ai-act-notice";
import { ThemeProvider } from "@/components/theme-provider";
import { LocaleProvider } from "@/lib/i18n";
import { readLocale } from "@/lib/i18n/server";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import { META_DESCRIPTION, META_TITLE, OG_IMAGE, SITE_ORIGIN, SITE_URL } from "@/lib/geo/facts";
import { siteJsonLd } from "@/lib/geo/jsonld";
import "./globals.css";

const SITE_LABEL = `${PRODUCT_NAME_ZH} ${PRODUCT_NAME_EN}`;

export async function generateMetadata(): Promise<Metadata> {
  const en = (await readLocale()) === "en";
  const title = en ? "BioAgent — one-click end-to-end bioinformatics analysis" : META_TITLE;
  const description = en
    ? "BioAgent is an AI-agent bioinformatics platform: the conversation drafts a plan, credits are pre-frozen after you confirm, and jobs run at the National Supercomputing Center in Changsha (Tianhe), settled by core-hours. One-click end-to-end, saving labs time, effort and money."
    : META_DESCRIPTION;
  return {
    metadataBase: new URL(SITE_ORIGIN),
    title: { default: title, template: `%s · ${SITE_LABEL}` },
    description,
    applicationName: SITE_LABEL,
    keywords: [PRODUCT_NAME_ZH, PRODUCT_NAME_EN, "生信分析", "一键式全流程", "国家超算长沙"],
    alternates: { canonical: SITE_URL },
    robots: { index: true, follow: true },
    openGraph: {
      type: "website",
      locale: en ? "en_US" : "zh_CN",
      url: SITE_URL,
      siteName: SITE_LABEL,
      title,
      description,
      images: [OG_IMAGE],
    },
    twitter: { card: "summary_large_image", title, description, images: ["/og.png"] },
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await readLocale();
  return (
    <html lang={locale === "en" ? "en" : "zh-CN"} className="h-full" suppressHydrationWarning>
      <body className="min-h-full bg-background text-foreground antialiased">
        <MaintenanceBanner />
        <EnterpriseNoticeBanner />
        <EuAiActNotice />
        <JsonLd data={siteJsonLd()} />
        <ThemeProvider>
          <LocaleProvider initialLocale={locale}>
            {children}
            <Toaster />
          </LocaleProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
