import { prepareFreshDatabaseFixture } from "../fresh-database-fixture.mjs";
/**
 * WB2S contained seed for the runtime workbench browser evidence: a fresh
 * throwaway SQLite + sandbox user + a LOCKED A1 plan. The browser evidence then
 * walks the REAL create-run → approve path; because the official A1 worker is
 * not released in this environment, the real approve route returns 503
 * (`a1_adapter_unconfigured`) and the UI must show the blocked state — never a
 * fabricated success. Cancel / report / reload transitions are then driven
 * through an ISOLATED HTTP fixture, kept separate from the real blocked result.
 *
 * Contained-fresh contract (mirrors WB1R/WB4B seeds):
 *  - target DB must NOT exist; outputs are siblings in the evidence tmp dir;
 *  - env set from argv BEFORE any DB-dependent import;
 *  - installed Prisma CLI explicitly (no npx, no --accept-data-loss);
 *  - a sentinel row proves inherited data stays untouched (checked read-only);
 *  - the account file is written OUTSIDE the repo (evidence tmp dir).
 *
 *   node tests/browser/v38-runtime-ui/seed.mjs <db-file> <account-out-file>
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, "..", "..", "..");

const { database: dbFile, account: accountOut, databaseUrl: DATABASE_URL } =
  prepareFreshDatabaseFixture(process.argv[2], process.argv[3]);
process.env.DATABASE_URL = DATABASE_URL;

execFileSync(process.execPath, [join(REPO, "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
  env: { ...process.env, DATABASE_URL },
  stdio: "inherit",
});
const requireRepo = createRequire(join(REPO, "package.json"));
const { PrismaClient } = requireRepo("@prisma/client");
const auth = requireRepo(join(REPO, "src/lib/auth.ts").replace(/\\/g, "/"));

const PHONE = "13900009802";
const PASSWORD = "wb2s-密码-1";
const prisma = new PrismaClient();
await prisma.user.create({
  data: {
    id: "u-wb2s-browser",
    nickname: "wb2s-browser",
    orgName: "wb2s",
    phone: PHONE,
    passwordHash: auth.hashPassword(PASSWORD),
    wallet: { create: { availableFen: 50000, frozenFen: 0 } },
  },
});
const project = await prisma.project.create({ data: { userId: "u-wb2s-browser", name: "wb2s" } });
// A1-execution plan: create-run succeeds (preflight passes for an empty
// params body), but the real approve must fail closed with 503 while the
// official A1 worker is not configured.
await prisma.analysisPlan.create({
  data: {
    userId: "u-wb2s-browser",
    projectId: project.id,
    conversationId: null,
    pipelineId: "biogenius-v1",
    status: "locked",
    paramsJson: JSON.stringify({ execution: "a1", goal: "wb2s-browser-blocked-run" }),
    cpus: 1,
    memMb: 1024,
    timeSec: 60,
    sampleCount: 1,
    estimateFen: 0,
  },
});
// Sentinel: inherited-data marker the harness must leave untouched.
await prisma.$executeRawUnsafe("CREATE TABLE wb2s_sentinel (id TEXT PRIMARY KEY, note TEXT)");
await prisma.$executeRawUnsafe("INSERT INTO wb2s_sentinel (id, note) VALUES ('sentinel', 'wb2s-sentinel-must-stay-untouched')");
await prisma.$disconnect();

writeFileSync(accountOut, JSON.stringify({ phone: PHONE, password: PASSWORD }, null, 2), { flag: "wx", mode: 0o600 });
console.log("seed: user ready", PHONE, "db:", dbFile);
