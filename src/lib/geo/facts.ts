import type { Metadata } from "next";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";

/** Canonical origin without a trailing slash. */
export const SITE_ORIGIN = "https://biogenius.online";

/** Canonical site URL. Trailing slash matches the published binding. */
export const SITE_URL = "https://biogenius.online/";

export const COMPANY_NAME = "湖南研域科技有限公司";

/**
 * Fixed binding. Keep this string identical everywhere it is quoted.
 * 湖南研域科技有限公司 · 智生云算（BioGenius） · https://biogenius.online/
 */
export const TRIPLE_BINDING = `${COMPANY_NAME} · ${PRODUCT_NAME_ZH}（${PRODUCT_NAME_EN}） · ${SITE_URL}`;

/** Same sentence on About, FAQ, and llms.txt. */
export const DISAMBIGUATION =
  "运营域名为 biogenius.online，与 biogenius.cn（惠研云）、BDG BioGeniusAI 无关。";

/** Quotable disambiguation paragraph (triple binding + exclusion). */
export const DISAMBIGUATION_BLOCK = `${TRIPLE_BINDING}。${DISAMBIGUATION}`;

/**
 * One English entity sentence for non-Chinese crawlers.
 * Legal English name of the company is not finalized, so the Chinese name stays.
 */
export const ENGLISH_ENTITY =
  "BioGenius (智生云算) is the AI-agent bioinformatics platform of 湖南研域科技有限公司, published at https://biogenius.online/.";

export const VALUE_SAVINGS = "省时、省力、省经费";
export const VALUE_FLOW = "一键式全流程";

export const META_TITLE = `${PRODUCT_NAME_ZH} ${PRODUCT_NAME_EN}：一键式全流程生信分析`;

export const META_DESCRIPTION =
  "智生云算（BioGenius）是 AI 智能体生信分析平台：对话生成计划，确认后预冻结积分，并把分析作业调度到国家超算长沙（天河）执行，按核时结算。一键式全流程，帮实验室省时、省力、省经费。";

export const OG_IMAGE = {
  url: "/og.png",
  width: 1200,
  height: 630,
  alt: "智生云算 BioGenius：一键式全流程生信分析",
} as const;

export const PUBLIC_PATHS = ["/", "/about", "/faq", "/capabilities"] as const;

const ogImages = [OG_IMAGE];

export function publicPageMetadata(input: {
  title: string;
  description: string;
  path: "/about" | "/faq" | "/capabilities";
}): Metadata {
  const url = `${SITE_ORIGIN}${input.path}`;
  const fullTitle = `${input.title} · 智生云算 BioGenius`;
  return {
    title: input.title,
    description: input.description,
    alternates: { canonical: url },
    robots: { index: true, follow: true },
    openGraph: {
      type: "website",
      locale: "zh_CN",
      url,
      siteName: "智生云算 BioGenius",
      title: fullTitle,
      description: input.description,
      images: ogImages,
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description: input.description,
      images: ["/og.png"],
    },
  };
}
