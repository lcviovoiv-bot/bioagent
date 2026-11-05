/**
 * WB-ACTIVE-UI-08 浏览器证据的本地合成会话种子。
 *
 * 用途：为 Playwright 浏览器证据准备三个「无费用、无模型」的本地 SQLite 会话，
 * 各含一张 pending 澄清卡，分别用于双击去重 / 桌面提交+重载 / 390 宽渲染。
 *
 * 运行（在 worktree 根目录）：
 *   node node_modules/tsx/dist/cli.mjs docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-1/browser/seed-browser.ts \
 *     > docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-1/browser/seed-output.json
 *
 * 输出一行 JSON：{ userId, token, conversations: { doubleclick|desktop|mobile: { conversationId, cardId } } }。
 * 本脚本只写 throwaway 库（prisma/browser-evidence.db），不触碰部署 DATABASE_URL。
 */
import { execSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dbPath = join(process.cwd(), "prisma", "browser-evidence.db").replace(/\\/g, "/");
const dbUrl = `file:${dbPath}`;

process.env.DATABASE_URL = dbUrl;
(process.env as Record<string, string | undefined>).NODE_ENV = "development";
process.env.HPC_ADAPTER = "mock";
process.env.BIOGENIUS_CHAT_LLM = "0";
process.env.BIOGENIUS_AGENT_PIPELINES = "";
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.OBJECT_STORE = "local";
process.env.OBJECT_STORE_UPLOAD_SECRET = "biogenius-browser-evidence";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const USER_ID = "u-browser-evidence";

function cardFor(cardId: string) {
  return {
    kind: "clarification",
    version: 1,
    id: cardId,
    title: "补充分析细节",
    description: "为了推进分析，请确认以下信息。",
    questions: [
      {
        id: "data_source",
        title: "数据来源",
        type: "single",
        required: true,
        allowCustomAnswer: true,
        options: [
          { id: "counts", label: "Counts 矩阵" },
          { id: "fastq", label: "FASTQ 原始数据" },
        ],
      },
      {
        id: "group_column",
        title: "样本分组列",
        type: "single",
        required: true,
        allowCustomAnswer: false,
        options: [
          { id: "tissue", label: "tissue" },
          { id: "age", label: "age" },
        ],
      },
      {
        id: "notes",
        title: "备注",
        type: "text",
        required: false,
        allowCustomAnswer: false,
        options: [],
      },
    ],
  };
}

async function main() {
  mkdirSync(dirname(dbPath), { recursive: true });
  rmSync(dbPath, { force: true });
  rmSync(`${dbPath}-journal`, { force: true });
  writeFileSync(dbPath, "", "utf8");
  // db push 的进度输出重定向到 stderr，保持 stdout 只有最终 JSON 一行。
  const pushOutput = execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: ["ignore", "pipe", "pipe"],
  });
  process.stderr.write(pushOutput.toString());

  // 动态导入：确保上面的 DATABASE_URL 在 @/lib/db 读环境变量之前生效。
  const { prisma } = await import("@/lib/db");
  const { createUserSession } = await import("@/lib/auth");

  await prisma.user.upsert({
    where: { id: USER_ID },
    update: {},
    create: {
      id: USER_ID,
      nickname: "浏览器证据用户",
      orgName: "evidence",
      phone: "13900009999",
      wallet: { create: { availableFen: 50000, frozenFen: 0 } },
    },
  });

  async function seedConversation(tag: string) {
    const conversationId = `conv-browser-${tag}`;
    const cardId = `cl_browser_${tag}`;
    await prisma.conversation.upsert({
      where: { id: conversationId },
      update: {},
      create: { id: conversationId, userId: USER_ID, title: `浏览器澄清证据-${tag}` },
    });
    await prisma.message.upsert({
      where: { id: `msg-browser-assistant-${tag}` },
      update: {},
      create: {
        id: `msg-browser-assistant-${tag}`,
        conversationId,
        role: "assistant",
        content: "要推进差异分析，我需要先确认几个信息。",
        payload: JSON.stringify({
          cards: [cardFor(cardId)],
          mode: "standard",
          clarification: {
            cardId,
            status: "pending",
            topic: "rnaseq_generic",
            askedAt: new Date().toISOString(),
          },
        }),
      },
    });
    return { conversationId, cardId };
  }

  const doubleclick = await seedConversation("doubleclick");
  const desktop = await seedConversation("desktop");
  const mobile = await seedConversation("mobile");

  const token = await createUserSession(USER_ID);
  await prisma.$disconnect();

  const payload = { userId: USER_ID, token, conversations: { doubleclick, desktop, mobile } };
  const outPath = join(dirname(fileURLToPath(import.meta.url)), "seed-output.json");
  writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");
  process.stdout.write(JSON.stringify(payload) + "\n");
}

void main();
