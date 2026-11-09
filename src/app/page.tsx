import type { Metadata } from "next";
import { LoginPanel } from "@/components/auth/login-panel";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import {
  META_DESCRIPTION,
  META_TITLE,
  OG_IMAGE,
  SITE_URL,
} from "@/lib/geo/facts";
import { readLocale } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await readLocale()) === "en";
  const title = en ? "BioAgent — one-click end-to-end bioinformatics analysis" : META_TITLE;
  const description = en
    ? "BioAgent is an AI-agent bioinformatics platform: the conversation drafts a plan, credits are pre-frozen after you confirm, and jobs run at the National Supercomputing Center in Changsha (Tianhe), settled by core-hours. One-click end-to-end, saving labs time, effort and money."
    : META_DESCRIPTION;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: SITE_URL },
    robots: { index: true, follow: true },
    openGraph: { type: "website", locale: en ? "en_US" : "zh_CN", url: SITE_URL, siteName: `${PRODUCT_NAME_ZH} ${PRODUCT_NAME_EN}`, title, description, images: [OG_IMAGE] },
    twitter: { card: "summary_large_image", title, description, images: ["/og.png"] },
  };
}

export default function HomePage() {
  return <LoginPanel />;
}
