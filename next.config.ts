import type { NextConfig } from "next";

// Ephemeral tunnel hostnames (e.g. Cloudflare quick tunnels) change on every
// restart, so they are supplied through env rather than committed to the repo:
//   ALLOWED_DEV_ORIGINS=foo.trycloudflare.com,bar.example.com
const extraOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

// Public HTML and crawler files may be cached at the edge. Authenticated
// surfaces are noindex. There is no sitewide noindex.
const PUBLIC_CACHE_CONTROL = "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400";

const PUBLIC_SOURCES = [
  "/",
  "/faq",
  "/capabilities",
  "/robots.txt",
  "/llms.txt",
  "/sitemap.xml",
  "/og.png",
];

const PRIVATE_SOURCES = [
  "/api/:path*",
  "/ops",
  "/ops/:path*",
  "/admin",
  "/admin/:path*",
  "/wallet",
  "/wallet/:path*",
  "/jobs/:path*",
  "/invoices",
  "/invoices/:path*",
  "/account",
  "/account/:path*",
  "/login",
  "/register",
  "/forgot-password",
  "/workbench",
  "/workbench/:path*",
];

const nextConfig: NextConfig = {
  // Preview / computer-use / Cloudflare Tunnel hit these origins; without them
  // Next 16 blocks /_next JS so the shell HTML paints but client never hydrates.
  allowedDevOrigins: ["127.0.0.1", "localhost", ...extraOrigins],
  // pdf-parse/pdfjs-dist pull canvas DOM APIs; keep them external so chat
  // routes do not evaluate DOMMatrix at module load on Vercel Node.
  serverExternalPackages: ["unpdf", "xlsx", "mammoth", "pdf-parse", "pdfjs-dist"],
  // Keep seeded SQLite available to serverless functions (demo / ephemeral only).
  outputFileTracingIncludes: {
    "/api/agent-runs/*/artifacts/archive": [
      "./src/lib/agent/runtime/artifact-archive-worker.cjs",
      "./node_modules/jszip/dist/jszip.min.js",
    ],
    "/**": [
      "./prisma/dev.db",
      "./prisma/schema.prisma",
      "./node_modules/.prisma/client/dev.db",
      "./src/lib/plan/plot_figures.py",
    ],
    // Docs bodies are read with fs at request time, so they are invisible to
    // Next's static trace. Scope them to the docs route only.
    "/docs": [
      "./docs/biomni-rebuild/phylo-lab-docs/**/*.md",
      "./docs/biomni-rebuild/phylo-lab-docs-zh/**/*.md",
    ],
    "/docs/:path*": [
      "./docs/biomni-rebuild/phylo-lab-docs/**/*.md",
      "./docs/biomni-rebuild/phylo-lab-docs-zh/**/*.md",
    ],
  },
  outputFileTracingExcludes: {
    "/**": [
      "./upstream/biomaster/BioMaster/**",
      "./vendor/biogenius/doc/**",
      "./deploy/**",
      "./tests/**",
      "./data/demo/*.fastq",
    ],
  },
  async redirects() {
    // 旧 IA 兼容：/workbench/* 是 Biomni 改版前的路径，同一套视图已迁到顶层路由。
    // 统一 308 到新路径，避免同一页面存在两份 URL；app/t/projects 仍留在 /workbench 下。
    return [
      // /about 已下线，内容并入文档中心的产品介绍：旧 URL 保留 308，外链与收录不断。
      { source: "/about", destination: "/docs/introduction", permanent: true },
      { source: "/capabilities", destination: "/new", permanent: true },
      { source: "/capabilities/:id", destination: "/new", permanent: true },
      { source: "/workbench", destination: "/new", permanent: true },
      { source: "/workbench/new", destination: "/new", permanent: true },
      { source: "/workbench/files", destination: "/files", permanent: true },
      { source: "/workbench/pipelines", destination: "/pipelines", permanent: true },
      { source: "/workbench/skills", destination: "/skills", permanent: true },
      { source: "/workbench/skills/:id", destination: "/skills/:id", permanent: true },
      { source: "/workbench/settings", destination: "/settings", permanent: true },
      { source: "/workbench/settings/profile", destination: "/settings?section=profile", permanent: true },
      { source: "/workbench/settings/personalization", destination: "/settings?section=personalization", permanent: true },
      { source: "/workbench/settings/privacy", destination: "/settings?section=privacy", permanent: true },
      { source: "/workbench/settings/connectors", destination: "/settings?section=connectors", permanent: true },
      { source: "/workbench/settings/integrations", destination: "/settings?section=integrations", permanent: true },
      { source: "/workbench/settings/team", destination: "/settings?section=team", permanent: true },
      { source: "/workbench/settings/team/join", destination: "/settings?section=team", permanent: true },
      { source: "/workbench/settings/team/new", destination: "/settings?section=team", permanent: true },
      { source: "/workbench/whats-new", destination: "/new", permanent: true },
      { source: "/biomni", destination: "/lab", permanent: true },
      { source: "/blog/biomni-lab-api", destination: "/blog/bioagent-lab-api", permanent: true },
      { source: "/blog/biomni-tuso", destination: "/blog/bioagent-tuso", permanent: true },
      { source: "/blog/biomni-everywhere", destination: "/blog/bioagent-everywhere", permanent: true },
      { source: "/blog/biomni-lab-x-genecards-grounded-biomedical-agentic-queries-powered-by-comprehensive-integrated-biomedical-knowledge-base", destination: "/blog/bioagent-lab-x-genecards-grounded-biomedical-agentic-queries-powered-by-comprehensive-integrated-biomedical-knowledge-base", permanent: true },
      { source: "/blog/how-the-biomni-agent-uses-high-performance-computing-for-biology", destination: "/blog/how-the-bioagent-agent-uses-high-performance-computing-for-biology", permanent: true },
      { source: "/blog/ginkgo-biomni-lab-biomni-democratizes-rapid-interpretation-of-complex-transcriptomic-and-cell-painting-data", destination: "/blog/ginkgo-bioagent-lab-bioagent-democratizes-rapid-interpretation-of-complex-transcriptomic-and-cell-painting-data", permanent: true },
    ];
  },
  async headers() {
    return [
      ...PUBLIC_SOURCES.map((source) => ({
        source,
        headers: [
          { key: "Cache-Control", value: PUBLIC_CACHE_CONTROL },
          { key: "X-Robots-Tag", value: "index, follow" },
        ],
      })),
      ...PRIVATE_SOURCES.map((source) => ({
        source,
        headers: [{ key: "X-Robots-Tag", value: "noindex" }],
      })),
    ];
  },
};

export default nextConfig;
