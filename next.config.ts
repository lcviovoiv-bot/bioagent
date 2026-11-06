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
  "/about",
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
  // Captured upstream uses root-level task/app routes; keep the captured URL.
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/new", destination: "/workbench/new" },
        { source: "/files", destination: "/workbench/files" },
        { source: "/pipelines", destination: "/workbench/pipelines" },
        { source: "/skills", destination: "/workbench/skills" },
        { source: "/skills/:id", destination: "/workbench/skills/:id" },
        { source: "/whats-new", destination: "/workbench/whats-new" },
      ],
    };
  },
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
