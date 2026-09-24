import type { NextConfig } from "next";

// Ephemeral tunnel hostnames (e.g. Cloudflare quick tunnels) change on every
// restart, so they are supplied through env rather than committed to the repo:
//   ALLOWED_DEV_ORIGINS=foo.trycloudflare.com,bar.example.com
const extraOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  // Preview / computer-use / Cloudflare Tunnel hit these origins; without them
  // Next 16 blocks /_next JS so the shell HTML paints but client never hydrates.
  allowedDevOrigins: ["127.0.0.1", "localhost", ...extraOrigins],
  serverExternalPackages: ["unpdf", "xlsx", "mammoth"],
};

export default nextConfig;
