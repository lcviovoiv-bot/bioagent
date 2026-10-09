import type { Metadata } from "next";
import { JsonLd } from "@/components/geo/json-ld";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "@/components/theme-provider";
import { META_DESCRIPTION, META_TITLE, OG_IMAGE, SITE_ORIGIN, SITE_URL } from "@/lib/geo/facts";
import { siteJsonLd } from "@/lib/geo/jsonld";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  title: {
    default: META_TITLE,
    template: "%s · 智生云算 BioGenius",
  },
  description: META_DESCRIPTION,
  applicationName: "智生云算 BioGenius",
  keywords: ["智生云算", "BioGenius", "生信分析", "一键式全流程", "国家超算长沙"],
  alternates: { canonical: SITE_URL },
  robots: { index: true, follow: true },
  openGraph: {
    type: "website",
    locale: "zh_CN",
    url: SITE_URL,
    siteName: "智生云算 BioGenius",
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

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className="h-full" suppressHydrationWarning>
      <body className="min-h-full bg-background text-foreground antialiased">
        <JsonLd data={siteJsonLd()} />
        <ThemeProvider>
          {children}
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  );
}
