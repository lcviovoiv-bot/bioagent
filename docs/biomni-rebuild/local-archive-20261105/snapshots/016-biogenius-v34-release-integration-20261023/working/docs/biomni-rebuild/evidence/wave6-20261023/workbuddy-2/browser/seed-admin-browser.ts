/**
 * WB-ADMIN-BROWSER-08 后台控制台浏览器证据的本地隔离种子。
 *
 * 生成一次性 SQLite（prisma/admin-browser-evidence.db），包含：
 *   - 平台超级管理员 admin/admin123（真实登录流）
 *   - 28 用户 / 28 组织 / 组织额度（含 dailyLimitFen=null 与有值两种）/
 *     组织成员 / 项目 / Job / 已结算账单 / 工具调用 / 钱包流水 / 配置变更
 *
 * 仅用于浏览器验收，无模型、无费用、无生产数据。不触碰部署 DATABASE_URL。
 *
 * 运行（worktree 根目录）：
 *   node node_modules/tsx/dist/cli.mjs \
 *     docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-2/browser/seed-admin-browser.ts
 *
 * stdout 输出一行 JSON（写入 seed-output.json）。
 */
import { execSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dbPath = join(process.cwd(), "prisma", "admin-browser-evidence.db").replace(/\\/g, "/");
const dbUrl = `file:${dbPath}`;

process.env.DATABASE_URL = dbUrl;
(process.env as Record<string, string | undefined>).NODE_ENV = "development";
process.env.HPC_ADAPTER = "mock";
process.env.BIOGENIUS_CHAT_LLM = "0";
process.env.BIOGENIUS_AGENT_PIPELINES = "";
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.OBJECT_STORE = "local";
process.env.OBJECT_STORE_UPLOAD_SECRET = "biogenius-admin-browser-evidence";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const ADMIN_USERNAME = "admin";
const ADMIN_PASSWORD = "admin123";
const USER_COUNT = 28;
const ORG_COUNT = 28;

const ORG_NAMES = [
  "Acme Genomics", "Beta Bio", "Cedar Institute", "Delta Therapeutics", "Echo Lab",
  "Foxtrot Bio", "Ginkgo Research", "Helix Works", "Ivy Genetics", "Juniper Biotech",
  "Kappa Med", "Lambda Pharma", "Mu Genomics", "NuBio", "Omicron Health",
  "Pi Precision", "Rho Clinical", "Sigma Bio", "Tau Cell", "Upsilon Genomics",
  "Phi Omics", "Chi Therapeutics", "Psi Research", "Omega Bio", "Alpha Cell",
  "Gamma Gen", "Zeta Med", "Eta Bioscience",
];

function daysAgo(days: number, hour = 9): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  d.setUTCHours(hour, 0, 0, 0);
  return d;
}

async function main() {
  mkdirSync(dirname(dbPath), { recursive: true });
  rmSync(dbPath, { force: true });
  rmSync(`${dbPath}-journal`, { force: true });
  writeFileSync(dbPath, "", "utf8");
  const pushOutput = execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: ["ignore", "pipe", "pipe"],
  });
  process.stderr.write(pushOutput.toString());

  // 动态导入：确保上面的 DATABASE_URL 在 @/lib/db 读环境变量之前生效。
  const { prisma } = await import("@/lib/db");
  const { hashPassword } = await import("@/lib/auth");

  // 1. 超级管理员（真实登录流用）。
  const admin = await prisma.adminUser.upsert({
    where: { username: ADMIN_USERNAME },
    update: {},
    create: { id: "adm-browser-evidence", username: ADMIN_USERNAME, passwordHash: hashPassword(ADMIN_PASSWORD), role: "super", active: true },
  });

  // 2. 用户（28 个，用于 users 分页 + dashboard 计数）。
  for (let i = 1; i <= USER_COUNT; i++) {
    const id = `user-${String(i).padStart(3, "0")}`;
    await prisma.user.upsert({
      where: { id },
      update: {},
      create: {
        id,
        nickname: `用户${i}`,
        orgName: ORG_NAMES[(i - 1) % ORG_NAMES.length],
        phone: `13900${String(i).padStart(6, "0")}`,
        createdAt: daysAgo(i % 10),
        wallet: { create: { availableFen: 10000 + i * 100, frozenFen: 0 } },
      },
    });
  }

  // 3. 组织 + 成员（28 个，用于 enterprise-orgs 分页与搜索）。
  for (let i = 1; i <= ORG_COUNT; i++) {
    const id = `org-${String(i).padStart(3, "0")}`;
    const ownerUserId = `user-${String(i).padStart(3, "0")}`;
    await prisma.organization.upsert({
      where: { id },
      update: {},
      create: {
        id,
        name: ORG_NAMES[i - 1],
        slug: `org-${i}`,
        ownerUserId,
        status: i % 7 === 0 ? "inactive" : "active",
        createdAt: daysAgo(i % 9),
      },
    });
    await prisma.organizationMember.upsert({
      where: { organizationId_userId: { organizationId: id, userId: ownerUserId } },
      update: {},
      create: { organizationId: id, userId: ownerUserId, role: "owner", status: "active" },
    });
  }

  // 3b. 组织额度（倒序写入，使 org-001/org-002 的 updatedAt 最新 → 落在 organization-plans 第 1 页）。
  //     额度：org-001 为 null（未设日上限），其余有值；org-002=5000 分便于断言整分换算。
  for (let i = ORG_COUNT; i >= 1; i--) {
    const id = `org-${String(i).padStart(3, "0")}`;
    await prisma.organizationEntitlement.upsert({
      where: { organizationId: id },
      update: {},
      create: {
        organizationId: id,
        timezone: "Asia/Shanghai",
        dailyLimitFen: i === 1 ? null : i * 2500,
        maxConcurrent: 4,
        maxCpuCores: 32,
        maxMemoryMb: 131072,
      },
    });
    await prisma.organizationUsageWindow.upsert({
      where: { organizationId_windowKey: { organizationId: id, windowKey: "2026-10-23" } },
      update: {},
      create: {
        organizationId: id,
        windowKey: "2026-10-23",
        timezone: "Asia/Shanghai",
        reservedFen: i * 300,
        consumedFen: i * 120,
        activeCount: 1,
      },
    });
  }

  // 4. 项目 + Job（跨最近 7 天，供 dashboard 趋势 / queue / reports 使用）。
  const pipelines = ["rnaseq-diff", "variant-call", "scrnaseq", "chipseq"];
  const statuses = ["queued", "planning", "running", "completed", "completed", "failed", "completed"];
  for (let i = 1; i <= 12; i++) {
    const userId = `user-${String((i % USER_COUNT) + 1).padStart(3, "0")}`;
    const projectId = `proj-${String(i).padStart(3, "0")}`;
    await prisma.project.upsert({
      where: { id: projectId },
      update: {},
      create: { id: projectId, userId, name: `项目${i}`, species: "human", genomeBuild: "GRCh38" },
    });
    const jobId = `job-${String(i).padStart(3, "0")}`;
    const createdAt = daysAgo(i % 7, 6 + (i % 10));
    await prisma.job.upsert({
      where: { id: jobId },
      update: {},
      create: {
        id: jobId,
        userId,
        projectId,
        pipelineId: pipelines[i % pipelines.length],
        adapter: "mock",
        status: statuses[i % statuses.length],
        cpus: 8,
        memMb: 32768,
        timeSec: 1800,
        createdAt,
        startedAt: new Date(createdAt.getTime() + 60_000),
      },
    });
  }

  // 5. 已结算账单（dashboard「已实际扣款」指标）。
  for (const [idx, status] of ["settled", "forfeit"].entries()) {
    const jobId = `job-${String(idx + 1).padStart(3, "0")}`;
    const job = await prisma.job.findUnique({ where: { id: jobId }, select: { userId: true } });
    await prisma.taskBill.upsert({
      where: { jobId },
      update: {},
      create: {
        jobId,
        userId: job!.userId,
        estimateFen: 5000,
        frozenFen: 5000,
        actualFen: idx === 0 ? 4200 : 5000,
        status,
        billingAuthority: "local",
      },
    });
  }

  // 6. 工具调用（tool-calls 状态分面 + dashboard 计数）。
  for (let i = 1; i <= 8; i++) {
    const runId = `run-${String(i).padStart(3, "0")}`;
    await prisma.agentToolInvocation.upsert({
      where: { runId_callId: { runId, callId: `call-${i}` } },
      update: {},
      create: {
        runId,
        callId: `call-${i}`,
        toolName: i % 2 === 0 ? "star.align" : "r.deseq2",
        status: i % 4 === 0 ? "failed" : "completed",
        argsDigest: "sha256-synthetic",
        startedAt: daysAgo(i % 5),
        endedAt: daysAgo(i % 5, 10),
      },
    });
  }

  // 7. 钱包流水（credits 金额语义）。
  for (let i = 1; i <= 6; i++) {
    const userId = `user-${String((i % USER_COUNT) + 1).padStart(3, "0")}`;
    await prisma.walletLedger.upsert({
      where: { id: `ledger-${i}` },
      update: {},
      create: {
        id: `ledger-${i}`,
        userId,
        kind: i % 2 === 0 ? "charge" : "freeze",
        amountFen: i * 1000,
        availableAfterFen: 10000,
        frozenAfterFen: 0,
        createdAt: daysAgo(i % 6),
      },
    });
  }

  // 8. 配置变更（changelogs / model-routing 记录）。
  await prisma.platformConfigChange.upsert({
    where: { requestId: "req-browser-evidence-1" },
    update: {},
    create: {
      namespace: "model-routing",
      key: "provider.default",
      requestId: "req-browser-evidence-1",
      version: 3,
      beforeJson: "{}",
      afterJson: "{}",
      reason: "browser evidence",
      adminUserId: admin.id,
    },
  });

  await prisma.$disconnect();

  const payload = {
    admin: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    counts: { users: USER_COUNT, organizations: ORG_COUNT },
    dbUrl,
  };
  const outPath = join(dirname(fileURLToPath(import.meta.url)), "seed-output.json");
  writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");
  process.stdout.write(JSON.stringify(payload) + "\n");
}

void main();
