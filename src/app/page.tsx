import type { Metadata } from "next";
import { BiomniEmailLogin } from "@/components/auth/biomni-email-login";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import {
  META_DESCRIPTION,
  META_TITLE,
  OG_IMAGE,
  SITE_URL,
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
  return <BiomniEmailLogin />;
}
