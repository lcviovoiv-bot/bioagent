import { copyFileSync, existsSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";

/**
 * On Vercel, the filesystem is read-only except /tmp. Ship a seeded SQLite
 * from the build output and copy it once per cold start for demo/ephemeral use.
 * Durable production must switch DATABASE_URL to Postgres/Neon — do not claim
 * this path is multi-instance durable.
 *
 * Prisma SQLite `file:./dev.db` is resolved relative to `prisma/schema.prisma`.
 */
function resolveDatabaseUrl(): string | undefined {
  const configured = process.env.DATABASE_URL;
  if (!configured) return configured;
  if (!configured.startsWith("file:")) return configured;
  if (!process.env.VERCEL) return configured;

  const sourceRel = configured.replace(/^file:/, "").replace(/^\.\//, "");
  const sourceAbs = sourceRel.startsWith("/")
    ? sourceRel
    : join(process.cwd(), "prisma", sourceRel);
  const destAbs = "/tmp/biogenius-demo.db";
  try {
    if (existsSync(sourceAbs)) {
      copyFileSync(sourceAbs, destAbs);
    }
  } catch {
    // Keep configured URL; Prisma will surface the real error.
  }
  if (existsSync(destAbs)) {
    return `file:${destAbs}`;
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
