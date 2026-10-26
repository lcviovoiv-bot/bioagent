import type { Metadata } from "next";
import { JsonLd } from "@/components/geo/json-ld";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "@/components/theme-provider";
import { LocaleProvider } from "@/lib/i18n";
import { readLocale } from "@/lib/i18n/server";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import { META_DESCRIPTION, META_TITLE, OG_IMAGE, SITE_ORIGIN, SITE_URL } from "@/lib/geo/facts";
import { siteJsonLd } from "@/lib/geo/jsonld";
import "./globals.css";

const SITE_LABEL = `${PRODUCT_NAME_ZH} ${PRODUCT_NAME_EN}`;

export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  title: {
    default: META_TITLE,
    template: `%s · ${SITE_LABEL}`,
  },
  description: META_DESCRIPTION,
  applicationName: SITE_LABEL,
  keywords: [PRODUCT_NAME_ZH, PRODUCT_NAME_EN, "生信分析", "一键式全流程", "国家超算长沙"],
  alternates: { canonical: SITE_URL },
  robots: { index: true, follow: true },
  openGraph: {
    type: "website",
    locale: "zh_CN",
    url: SITE_URL,
    siteName: SITE_LABEL,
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

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await readLocale();
  return (
    <html lang={locale === "en" ? "en" : "zh-CN"} className="h-full" suppressHydrationWarning>
      <body className="min-h-full bg-background text-foreground antialiased">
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
