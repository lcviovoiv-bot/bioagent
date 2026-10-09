import { PrismaClient } from "@prisma/client";
import { installSqliteAdditiveGuard } from "./sqlite-additive";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createPrisma() {
  const client = new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });
  // Older production files lack AnalysisPlan.species. Add it before the first
  // query. Tests skip this (BIOGENIUS_TEST_MODE); deploy also runs the shell script.
  installSqliteAdditiveGuard(client);
  return client;
}

export const prisma = globalForPrisma.prisma ?? createPrisma();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
