import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Preview / computer-use hits this origin; without it Next 16 blocks /_next JS
  // so the shell HTML paints but client components never hydrate.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  serverExternalPackages: ["unpdf", "xlsx", "mammoth"],
};

export default nextConfig;
