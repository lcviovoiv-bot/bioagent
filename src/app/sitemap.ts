import type { MetadataRoute } from "next";
import { SITE_ORIGIN } from "@/lib/geo/facts";

const PAGES = [
  { path: "/", priority: 1, changeFrequency: "monthly" },
  { path: "/docs/introduction", priority: 0.8, changeFrequency: "monthly" },
  { path: "/pricing", priority: 0.8, changeFrequency: "monthly" },
  { path: "/faq", priority: 0.8, changeFrequency: "monthly" },
  { path: "/capabilities", priority: 0.8, changeFrequency: "weekly" },
  // 营销/用例页低于定价等转化页；research 与 careers 更新频率更低。
  { path: "/use-cases", priority: 0.7, changeFrequency: "monthly" },
  { path: "/enterprise", priority: 0.7, changeFrequency: "monthly" },
  { path: "/research", priority: 0.6, changeFrequency: "monthly" },
  { path: "/careers", priority: 0.6, changeFrequency: "monthly" },
] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date("2026-10-09");
  return PAGES.map((page) => ({
    url: page.path === "/" ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}${page.path}`,
    lastModified,
    changeFrequency: page.changeFrequency,
    priority: page.priority,
  }));
}
