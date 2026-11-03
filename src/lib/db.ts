import { copyFileSync, existsSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";
import { installSqliteAdditiveGuard } from "./sqlite-additive";

/** Demo SQLite URL used when Vercel has no DATABASE_URL (ephemeral only). */
const DEFAULT_SQLITE_URL = "file:./dev.db";

/**
 * On Vercel *runtime*, copy the seeded SQLite into /tmp (only writable path).
 * Never mutate DATABASE_URL during `vercel build` / seed — that would redirect
 * Prisma seed into /tmp while the packaged prisma/dev.db stays empty.
 *
 * Durable production must use Postgres/Neon — this path is demo/ephemeral only.
 */
function isVercelRuntime(): boolean {
  if (process.env.VERCEL !== "1" && !process.env.VERCEL_ENV) return false;
  if (process.env.VERCEL_ENV === "development") return false;
  if (process.env.NEXT_PHASE === "phase-production-build") return false;
  if (process.argv.some((a) => a.includes("prisma/seed") || a.endsWith("seed.ts"))) {
    return false;
  }
  return Boolean(
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.VERCEL_REGION ||
      process.cwd() === "/var/task",
  );
}

function onVercel(): boolean {
  return process.env.VERCEL === "1" || Boolean(process.env.VERCEL_ENV);
}

function candidateSeedPaths(configured: string): string[] {
  const rel = configured.replace(/^file:/, "").replace(/^\.\//, "");
  const cwd = process.cwd();
  return [
    join(cwd, "node_modules", ".prisma", "client", "dev.db"),
    join(cwd, "prisma", "dev.db"),
    rel.startsWith("/") ? rel : join(cwd, "prisma", rel),
    // Prisma resolves relative file: URLs against the schema dir (prisma/).
    rel.startsWith("/") ? rel : join(cwd, rel),
  ];
}

function resolveDatabaseUrl(): string | undefined {
  // Serverless deploys often omit DATABASE_URL; fall back so Prisma can boot
  // against the seeded SQLite bundled via outputFileTracingIncludes.
  const configured =
    process.env.DATABASE_URL?.trim() || (onVercel() ? DEFAULT_SQLITE_URL : undefined);
  if (!configured) return configured;
  if (!configured.startsWith("file:")) return configured;
  if (!isVercelRuntime()) return configured;

  const destAbs = "/tmp/biogenius-demo.db";
  // Never clobber an existing /tmp DB: overwriting wipes sessions written by
  // earlier requests on this warm instance. Seed only when missing.
  if (!existsSync(/*turbopackIgnore: true*/ destAbs)) {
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
  }
  if (existsSync(/*turbopackIgnore: true*/ destAbs)) {
    return `file:${destAbs}`;
  }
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

/**
 * On Vercel *runtime*, copy the seeded SQLite into /tmp (only writable path).
 * Never mutate DATABASE_URL during `vercel build` / seed — that would redirect
 * Prisma seed into /tmp while the packaged prisma/dev.db stays empty.
 *
 * Durable production must use Postgres/Neon — this path is demo/ephemeral only.
 */
function isVercelRuntime(): boolean {
  // Vercel CLI sets VERCEL=1 during local `vercel build` as well; only redirect
  // when a real serverless/runtime signal is present.
  if (process.env.VERCEL !== "1" && !process.env.VERCEL_ENV) return false;
  if (process.env.VERCEL_ENV === "development") return false;
  // Local `vercel build` / `vercel deploy --temporary` build phase:
  if (process.env.NEXT_PHASE === "phase-production-build") return false;
  if (process.argv.some((a) => a.includes("prisma/seed") || a.endsWith("seed.ts"))) {
    return false;
  }
  return Boolean(
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.VERCEL_REGION ||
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
  ];
}

function resolveDatabaseUrl(): string | undefined {
  const configured = process.env.DATABASE_URL;
  if (!configured) return configured;
  if (!configured.startsWith("file:")) return configured;
  if (!isVercelRuntime()) return configured;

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
  if (existsSync(/*turbopackIgnore: true*/ destAbs)) {
    return `file:${destAbs}`;
  }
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

function createPrisma() {
  const client = new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
    ...(databaseUrl
      ? { datasources: { db: { url: databaseUrl } } }
      : {}),
  });
  // Older production files lack AnalysisPlan.species. Add it before the first
  // query. Tests skip this (BIOGENIUS_TEST_MODE); deploy also runs the shell script.
  installSqliteAdditiveGuard(client);
  return client;
}

export const prisma = globalForPrisma.prisma ?? createPrisma();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
