import { copyFileSync, existsSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";

/**
 * On Vercel, the filesystem is read-only except /tmp. Ship a seeded SQLite
 * next to the Prisma client (always NFT-traced) and copy to /tmp per cold start.
 * Durable production must use Postgres/Neon — this path is demo/ephemeral only.
 */
function candidateSeedPaths(configured: string): string[] {
  const rel = configured.replace(/^file:/, "").replace(/^\.\//, "");
  const cwd = process.cwd();
  return [
    rel.startsWith("/") ? rel : join(cwd, "prisma", rel),
    join(cwd, "prisma", "dev.db"),
    join(cwd, "node_modules", ".prisma", "client", "dev.db"),
    join(cwd, "..", "node_modules", ".prisma", "client", "dev.db"),
  ];
}

function resolveDatabaseUrl(): string | undefined {
  const configured = process.env.DATABASE_URL;
  if (!configured) return configured;
  if (!configured.startsWith("file:")) return configured;
  if (!process.env.VERCEL) return configured;

  const destAbs = "/tmp/biogenius-demo.db";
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
  return existsSync(/*turbopackIgnore: true*/ destAbs) ? `file:${destAbs}` : configured;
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
