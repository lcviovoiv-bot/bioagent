import { copyFileSync, existsSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";

/**
 * On Vercel, the filesystem is read-only except /tmp. Ship a seeded SQLite
 * next to the Prisma client (always NFT-traced) and copy to /tmp per cold start.
 * Durable production must use Postgres/Neon — this path is demo/ephemeral only.
 */
function isServerlessRuntime(): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.VERCEL_ENV ||
      process.cwd() === "/var/task",
  );
}

function candidateSeedPaths(configured: string): string[] {
  const rel = configured.replace(/^file:/, "").replace(/^\.\//, "");
  const cwd = process.cwd();
  return [
    join(cwd, "node_modules", ".prisma", "client", "dev.db"),
    join(cwd, "prisma", "dev.db"),
    rel.startsWith("/") ? rel : join(cwd, "prisma", rel),
    join(cwd, "..", "node_modules", ".prisma", "client", "dev.db"),
  ];
}

function resolveDatabaseUrl(): string | undefined {
  const configured = process.env.DATABASE_URL;
  if (!configured) return configured;
  if (!configured.startsWith("file:")) return configured;
  if (!isServerlessRuntime()) return configured;

  const destAbs = "/tmp/biogenius-demo.db";
  // Always refresh from the immutable seed so cold starts see demo users.
  for (const sourceAbs of candidateSeedPaths(configured)) {
    try {
      if (existsSync(/*turbopackIgnore: true*/ sourceAbs)) {
        copyFileSync(/*turbopackIgnore: true*/ sourceAbs, destAbs);
        break;
      }
    } catch {
      // try next candidate
    }
  }
  if (existsSync(/*turbopackIgnore: true*/ destAbs)) {
    return `file:${destAbs}`;
  }
  // Last resort: open traced seed read-only if present (may fail on writes).
  for (const sourceAbs of candidateSeedPaths(configured)) {
    if (existsSync(/*turbopackIgnore: true*/ sourceAbs)) {
      return `file:${sourceAbs}`;
    }
  }
  return configured;
}

const databaseUrl = resolveDatabaseUrl();
if (databaseUrl) {
  process.env.DATABASE_URL = databaseUrl;
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
