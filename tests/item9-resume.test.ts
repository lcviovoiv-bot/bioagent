/**
 * 对齐报告第 ⑨ 项 · 长任务断点续传补验（2026-11-27）。
 *
 * 判据：长任务的事件流中断后，客户端带 `Last-Event-ID` 重连能续传——
 * 事件不丢、不重，任务终态正确，且「重连」这个动作本身不产生副作用
 * （不新增事件、不新派发 run、不动计费/钱包）。
 *
 * 复用 tests/agent-events-resume.test.ts 的夹具形态（temp SQLite + 真 ReadableStream），
 * 但**不改动**那个文件（本轮文件范围只含 tests/item9-*.test.ts）。原有测试已覆盖
 * 单次 Last-Event-ID 续传；这里补的是「跨页 + 中途断开 + 副作用为零」的组合。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const dbDirectory = mkdtempSync(join(tmpdir(), "item9-resume-"));
const dbPath = join(dbDirectory, "resume.db");
const dbUrl = `file:${dbPath.replaceAll("\\", "/")}`;

process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.DATABASE_URL = dbUrl;
process.env.SESSION_SECRET = "item9-resume-session-secret";
process.env.BIOMNI_CONTROL_PROXY = "0";
// 让终态 run 的轮询足够快，测试不会因为默认 500ms 轮询而超时。
process.env.BIOMNI_EVENT_POLL_MS = "10";

const OWNER = "u-item9-resume";
const RUN = "run-item9-resume";
const TOTAL = 250; // > pageSize(100)，必然跨页

let appPrisma: typeof import("../src/lib/db").prisma;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let SESSION_COOKIE: typeof import("../src/lib/auth").SESSION_COOKIE;
let GET: typeof import("../src/app/api/agent-runs/[id]/events/route").GET;
let sessionToken = "";

before(async () => {
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });
  ({ prisma: appPrisma } = await import("../src/lib/db"));
  ({ createUserSession, SESSION_COOKIE } = await import("../src/lib/auth"));
  ({ GET } = await import("../src/app/api/agent-runs/[id]/events/route"));

  await appPrisma.user.create({ data: { id: OWNER, nickname: OWNER, orgName: "item9", phone: "13900009401" } });
  const project = await appPrisma.project.create({ data: { userId: OWNER, name: "item9-resume" } });
  await appPrisma.agentRun.create({
    data: {
      id: RUN,
      userId: OWNER,
      projectId: project.id,
      status: "completed",
      engineVersion: "v1",
      idempotencyKey: "ik-item9-resume",
      inputHash: "b".repeat(64),
    },
  });
  // 前 249 条 progress，最后一条 completed 终态；夹一些同时间戳，验证同刻排序。
  const sameTs = new Date("2026-11-27T10:00:00.000Z");
  for (let seq = 1; seq <= TOTAL; seq += 1) {
    const terminal = seq === TOTAL;
    await appPrisma.agentRunEvent.create({
      data: {
        runId: RUN,
        seq,
        type: terminal ? "completed" : "progress",
        payloadJson: JSON.stringify({ step: seq }),
        ...(seq % 7 === 0 ? { createdAt: sameTs } : {}),
      },
    });
  }
  await createUserSession(OWNER).then((token) => { sessionToken = token; });
});

after(async () => {
  await appPrisma?.$disconnect().catch(() => undefined);
  await rm(dbDirectory, { recursive: true, force: true });
});

function request(lastEventId?: string): Request {
  const headers = new Headers();
  headers.set("cookie", `${SESSION_COOKIE}=${encodeURIComponent(sessionToken)}`);
  if (lastEventId !== undefined) headers.set("last-event-id", lastEventId);
  return new Request(`http://localhost/api/agent-runs/${RUN}/events`, { headers });
}

interface Frame { id: string; event: string; data: string }

/** 最小 SSE 解析器：只收集带 id+event 的业务帧（忽略 retry/keepalive）。 */
class Reader {
  frames: Frame[] = [];
  private buffer = "";
  private decoder = new TextDecoder();
  private done = false;
  private reader: ReadableStreamDefaultReader<Uint8Array>;

  constructor(response: Response) {
    this.reader = response.body!.getReader();
  }

  get isDone() { return this.done; }

  async pump(): Promise<boolean> {
    if (this.done) return true;
    const read = await this.reader.read().catch(() => ({ done: true, value: undefined as unknown as Uint8Array }));
    if (read.done) { this.flush(); this.done = true; return true; }
    this.buffer += this.decoder.decode(read.value, { stream: true });
    const parts = this.buffer.split("\n\n");
    this.buffer = parts.pop() ?? "";
    for (const part of parts) this.parse(part);
    return false;
  }

  async cancel(): Promise<void> {
    try { await this.reader.cancel(); } catch { /* already closed */ }
    this.done = true;
  }

  private parse(part: string) {
    let id = "", event = "", data = "";
    for (const line of part.split("\n")) {
      if (line.startsWith("id: ")) id = line.slice(4);
      else if (line.startsWith("event: ")) event = line.slice(7);
      else if (line.startsWith("data: ")) data += line.slice(6);
    }
    if (id && event) this.frames.push({ id, event, data });
  }

  private flush() { if (this.buffer.trim()) this.parse(this.buffer); this.buffer = ""; }
}

async function drain(response: Response): Promise<Frame[]> {
  const reader = new Reader(response);
  while (!(await reader.pump())) { /* drain */ }
  return reader.frames;
}

describe("长任务断点续传", () => {
  it("中途断开 → Last-Event-ID 重连：事件不丢不重、终态正确、副作用为零", { timeout: 20_000 }, async () => {
    const snapshot = async () => ({
      events: await appPrisma.agentRunEvent.count({ where: { runId: RUN } }),
      runs: await appPrisma.agentRun.count({ where: { userId: OWNER } }),
      jobs: await appPrisma.job.count({ where: { userId: OWNER } }),
      reservations: await appPrisma.organizationUsageReservation.count(),
      windows: await appPrisma.organizationUsageWindow.count(),
      wallet: await appPrisma.userWallet.findUnique({ where: { userId: OWNER } }),
      run: await appPrisma.agentRun.findUniqueOrThrow({ where: { id: RUN } }),
    });
    const before = await snapshot();

    // 第一次连接：只读前 40 帧就断开（模拟网络中断 / 用户切走）。
    const first = new Reader(await GET(request(), { params: Promise.resolve({ id: RUN }) }));
    const deadline = Date.now() + 10_000;
    while (first.frames.length < 40 && !first.isDone && Date.now() < deadline) {
      await first.pump();
    }
    assert.ok(first.frames.length >= 40, `first connection got ${first.frames.length} frames`);
    const partOne = [...first.frames];
    await first.cancel();
    const lastId = partOne.at(-1)!.id;
    assert.equal(Number(lastId), 40, "前 40 帧应按 seq 连续");

    // 第二次连接：带 Last-Event-ID 续传，把剩下的读完（终态 run 会自行关闭）。
    const partTwo = await drain(await GET(request(lastId), { params: Promise.resolve({ id: RUN }) }));

    const ids = [...partOne, ...partTwo].map((f) => Number(f.id));
    assert.equal(ids.length, TOTAL, `事件不丢：期望 ${TOTAL} 帧，实际 ${ids.length}`);
    assert.equal(new Set(ids).size, TOTAL, "事件不重：不得出现重复 seq");
    assert.deepEqual(ids, Array.from({ length: TOTAL }, (_, i) => i + 1), "必须按 seq 严格递增且无缺口");
    assert.equal(partTwo.at(-1)!.event, "completed", "最后一帧应是终态 completed");
    assert.equal(partTwo.filter((f) => f.event === "completed").length, 1, "终态事件只能出现一次");

    // 重连/续传是只读路径：不得新增事件、不得新派发 run/job、不得动计费与钱包。
    const after = await snapshot();
    assert.equal(after.events, before.events, "重连不得写事件");
    assert.equal(after.runs, before.runs, "重连不得新建 run（不重复派发）");
    assert.equal(after.jobs, before.jobs, "重连不得新建 job");
    assert.equal(after.reservations, before.reservations, "重连不得新增额度预留（不重复计费）");
    assert.equal(after.windows, before.windows, "重连不得新增计费窗口");
    assert.deepEqual(after.wallet, before.wallet, "重连不得动钱包余额");
    assert.equal(after.run.status, "completed", "任务终态保持 completed");
    assert.equal(after.run.updatedAt.getTime(), before.run.updatedAt.getTime(), "重连不得因读取而改动 run 行");
  });

  it("续传严格只回放游标之后的事件（游标之前的帧绝不重发）", { timeout: 10_000 }, async () => {
    const frames = await drain(await GET(request("200"), { params: Promise.resolve({ id: RUN }) }));
    const ids = frames.map((f) => Number(f.id));
    assert.deepEqual(ids, Array.from({ length: TOTAL - 200 }, (_, i) => 201 + i));
  });
});
