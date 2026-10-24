/**
 * WB1B browser seed: sandbox user + project + locked plan so the real
 * workbench conversation can run multi-turn against the local dev server.
 * No models, no funds (BIOGENIUS_CHAT_LLM=0 keeps the rule path).
 */
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { PrismaClient } = require("@prisma/client");

const PHONE = "13900009801";
const PASSWORD = "wb1b-密码-1";

if (!process.env.DATABASE_URL?.startsWith("file:")) {
  console.error("seed: DATABASE_URL (file:) required");
  process.exit(1);
}
execSync("npx prisma db push --skip-generate --accept-data-loss", {
  env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
  stdio: "inherit",
});
const prisma = new PrismaClient();
await prisma.user.create({
  data: {
    id: "u-wb1b-browser",
    nickname: "wb1b-browser",
    orgName: "wb1b",
    phone: PHONE,
    passwordHash: require("../../../src/lib/auth").hashPassword(PASSWORD),
    wallet: { create: { availableFen: 50000, frozenFen: 0 } },
  },
});
const project = await prisma.project.create({ data: { userId: "u-wb1b-browser", name: "wb1b" } });
await prisma.analysisPlan.create({
  data: { userId: "u-wb1b-browser", projectId: project.id, conversationId: null, pipelineId: "biogenius-v1", status: "locked", paramsJson: "{}", cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, estimateFen: 0 },
});
await prisma.$disconnect();
writeFileSync(new URL("./seed-output.json", import.meta.url), JSON.stringify({ phone: PHONE, password: PASSWORD }, null, 2));
console.log("seed: user ready", PHONE);
