import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Preview / computer-use / Cloudflare Tunnel hit these origins; without them
  // Next 16 blocks /_next JS so the shell HTML paints but client never hydrates.
  allowedDevOrigins: [
    "127.0.0.1",
    "localhost",
    "*.trycloudflare.com",
    "penny-modes-earrings-ton.trycloudflare.com",
  ],
  serverExternalPackages: ["unpdf", "xlsx", "mammoth"],
};

export default nextConfig;
