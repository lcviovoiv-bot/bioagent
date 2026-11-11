import type { MetadataRoute } from "next";
import { SITE_ORIGIN } from "@/lib/geo/facts";

const PATHS = ["/", "/docs/introduction", "/pricing", "/faq", "/capabilities"] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date("2026-10-09");
  return PATHS.map((path) => ({
    url: path === "/" ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}${path}`,
    lastModified,
    changeFrequency: path === "/capabilities" ? "weekly" : "monthly",
    priority: path === "/" ? 1 : 0.8,
  }));
}
