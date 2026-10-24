/**
 * WB1R contained seed: fresh throwaway SQLite + sandbox user + locked plan
 * for the multi-turn clarification browser evidence. Contained-fresh contract
 * (mirrors merged WB4B/WB2R seeds):
 *  - target DB must NOT exist; both paths contained in the WB1B evidence tmp;
 *  - env set from argv BEFORE any DB-dependent import;
 *  - installed Prisma CLI explicitly (no npx, no --accept-data-loss);
 *  - a sentinel row proves inherited-data zero-modification (checked by the
 *    harness at the end via read-only sqlite);
 *  - the account file is written OUTSIDE the repo (evidence tmp dir).
 *
 *   node tests/browser/v35-wb1/seed.mjs <db-file> <account-out-file>
 */
import { execFileSync } from "node:child_process";
import { existsSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, "..", "..", "..");

const dbFile = resolve(process.argv[2] ?? "");
const accountOut = resolve(process.argv[3] ?? "");
if (!dbFile || !accountOut) {
  console.error("seed: usage: node seed.mjs <db-file> <account-out-file>");
  process.exit(2);
}
const containmentRoot = resolve(here, "..", "..", "..", "docs", "biomni-rebuild", "evidence", "v37-20261024", "WB1R", "tmp");
for (const [label, target] of [["db", dbFile], ["account", accountOut]]) {
  if (!isAbsolute(target) || !target.startsWith(containmentRoot)) {
    console.error(`seed: ${label} path must stay inside ${containmentRoot}`);
    process.exit(2);
  }
  if (existsSync(target)) {
    console.error(`seed: refusing — ${label} already exists at ${target} (contained-fresh only)`);
    process.exit(2);
  }
}
const rootStat = statSync(containmentRoot);
if (!rootStat.isDirectory()) {
  console.error("seed: containment root is not a directory");
  process.exit(2);
}
for (const target of [dbFile, accountOut]) {
  const rel = relative(containmentRoot, target);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    console.error("seed: path escapes containment");
    process.exit(2);
  }
}

const DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = DATABASE_URL;

execFileSync(process.execPath, [join(REPO, "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
  env: { ...process.env, DATABASE_URL },
  stdio: "inherit",
});
const requireRepo = createRequire(join(REPO, "package.json"));
const { PrismaClient } = requireRepo("@prisma/client");
const auth = requireRepo(join(REPO, "src/lib/auth.ts").replace(/\\/g, "/"));

const PHONE = "13900009801";
const PASSWORD = "wb1b-密码-1";
const prisma = new PrismaClient();
await prisma.user.create({
  data: {
    id: "u-wb1b-browser",
    nickname: "wb1b-browser",
    orgName: "wb1b",
    phone: PHONE,
    passwordHash: auth.hashPassword(PASSWORD),
    wallet: { create: { availableFen: 50000, frozenFen: 0 } },
  },
});
const project = await prisma.project.create({ data: { userId: "u-wb1b-browser", name: "wb1b" } });
await prisma.analysisPlan.create({
  data: { userId: "u-wb1b-browser", projectId: project.id, conversationId: null, pipelineId: "biogenius-v1", status: "locked", paramsJson: "{}", cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, estimateFen: 0 },
});
// Sentinel: inherited-data marker the harness must leave untouched.
await prisma.$executeRawUnsafe("CREATE TABLE wb1r_sentinel (id TEXT PRIMARY KEY, note TEXT)");
await prisma.$executeRawUnsafe("INSERT INTO wb1r_sentinel (id, note) VALUES ('sentinel', 'wb1r-sentinel-must-stay-untouched')");
await prisma.$disconnect();

writeFileSync(accountOut, JSON.stringify({ phone: PHONE, password: PASSWORD }, null, 2));
console.log("seed: user ready", PHONE, "db:", dbFile);
