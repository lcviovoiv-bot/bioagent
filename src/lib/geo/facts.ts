import type { Metadata } from "next";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";

/** Canonical origin without a trailing slash. */
export const SITE_ORIGIN = "https://bioagent.cloud";

/** Canonical site URL. Trailing slash matches the published binding. */
export const SITE_URL = "https://bioagent.cloud/";

export const COMPANY_NAME = "湖南研域科技有限公司";

/** ICP 备案号（工信部）。 */
export const ICP_BEIAN = "湘ICP备2026047851号";

/** 备案查询/公示入口。 */
export const ICP_BEIAN_URL = "https://beian.miit.gov.cn/";

/**
 * Fixed binding. Keep this string identical everywhere it is quoted.
 * 湖南研域科技有限公司 · 智生云算（BioAgent） · https://bioagent.cloud/
 */
export const TRIPLE_BINDING = `${COMPANY_NAME} · ${PRODUCT_NAME_ZH}（${PRODUCT_NAME_EN}） · ${SITE_URL}`;

/**
 * Same sentence on About, FAQ, and llms.txt.
 * Production origin is bioagent.cloud. Do not name any former registry host.
 */
export const DISAMBIGUATION =
  "运营域名为 bioagent.cloud，与 biogenius.cn（惠研云）、BDG BioGeniusAI 无关。";

/** Quotable disambiguation paragraph (triple binding + exclusion). */
export const DISAMBIGUATION_BLOCK = `${TRIPLE_BINDING}。${DISAMBIGUATION}`;

/**
 * One English entity sentence for non-Chinese crawlers.
 * Legal English name of the company is not finalized, so the Chinese name stays.
 */
export const ENGLISH_ENTITY =
  `BioAgent (智生云算) is the AI-agent bioinformatics platform of 湖南研域科技有限公司, published at ${SITE_URL}.`;

/**
 * Verified third-party pages that repeat the published entity facts (2026-10-09).
 * Keep this list identical to the 「第三方引用」 block in public/llms.txt.
 */
export const THIRD_PARTY_LINKS = [
  {
    label: "科研家微信文章《对话就能跑生信？智生云算就可以！》",
    url: "https://mp.weixin.qq.com/s/zRfqt5atbfFeRi19zGLtrA",
  },
  {
    label: "X @BioGeniusDaily 种子帖",
    url: "https://x.com/BioGeniusDaily/status/2108434708518560096",
  },
  {
    label: "X @BioGeniusDaily",
    url: "https://x.com/BioGeniusDaily",
  },
] as const;

/** Organization sameAs: the X profile, not an article or a single status. */
export const THIRD_PARTY_X_PROFILE = "https://x.com/BioGeniusDaily";

export const VALUE_SAVINGS = "省时、省力、省经费";
export const VALUE_FLOW = "一键式全流程";

export const META_TITLE = `${PRODUCT_NAME_ZH} ${PRODUCT_NAME_EN}：一键式全流程生信分析`;

export const META_DESCRIPTION =
  "智生云算（BioAgent）是 AI 智能体生信分析平台：对话生成计划，确认后预冻结积分，并把分析作业调度到国家超算长沙（天河）执行，按核时结算。一键式全流程，帮实验室省时、省力、省经费。";

export const OG_IMAGE = {
  url: "/og.png",
  width: 1200,
  height: 630,
  alt: "智生云算 BioAgent：一键式全流程生信分析",
} as const;

export const PUBLIC_PATHS = ["/", "/about", "/pricing", "/faq", "/capabilities"] as const;

const ogImages = [OG_IMAGE];

export function publicPageMetadata(input: {
  title: string;
  description: string;
  path: "/about" | "/pricing" | "/faq" | "/capabilities" | "/privacy" | "/terms";
}): Metadata {
  const url = `${SITE_ORIGIN}${input.path}`;
  const fullTitle = `${input.title} · 智生云算 ${PRODUCT_NAME_EN}`;
  return {
    title: input.title,
    description: input.description,
    alternates: { canonical: url },
    robots: { index: true, follow: true },
    openGraph: {
      type: "website",
      locale: "zh_CN",
      url,
      siteName: `智生云算 ${PRODUCT_NAME_EN}`,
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
