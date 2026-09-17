import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Preview / computer-use hits this origin; without it Next 16 blocks /_next JS
  // so the shell HTML paints but client components never hydrate.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  serverExternalPackages: ["unpdf", "xlsx", "mammoth"],
  // Keep seeded SQLite available to serverless functions (demo / ephemeral only).
  outputFileTracingIncludes: {
    "/**": ["./prisma/dev.db", "./prisma/schema.prisma"],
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
};

export default nextConfig;
