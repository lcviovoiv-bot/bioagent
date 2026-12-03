/**
 * A5-a kernel chat-quality fixes (Q1 / Q3 / Q4 / Q6) — fixture DB, recorded
 * kernel responses, no provider call and no real model spend.
 *
 * The four-turn regression is the user's reported conversation, replayed
 * against a local fake kernel that records what the platform sent:
 *   1. "你好" — no delivery requirement, no staged inputs, no plotted file;
 *   2. "查看我新上传的数据" + airway_metadata.csv attachment — only that file is
 *      staged, the facts block carries its first five lines;
 *   3. "airway_rawcounts" — the over-limit matrix is reported as
 *      "文件过大，未载入执行环境" instead of being silently skipped;
 *   4. "你确定吗" — no re-plot, no delivery requirement.
 *
 * It also pins the deterministic rules (no model call): attachment-ID-only
 * selection, extension-insensitive filename fallback, the size-limit config,
 * and the platform-owned result-file list with 未生成 labels.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

const repoRoot = process.cwd();
const temp = mkdtempSync(join(tmpdir(), "a5-kernel-chat-"));
const dbPath = join(temp, "a5-kernel.db");
const KERNEL_TOKEN = "k".repeat(40);
const INPUT_LIMIT = 4096;

process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + dbPath.replaceAll("\\", "/");
process.env.SESSION_SECRET = "a5-kernel-chat-fixture";
process.env.BIOMNI_CHAT_LLM = "1";
// The web process resolves one engine config before dispatch even when the
// kernel transport answers the turn; give it a dummy provider so this test
// never needs (or spends on) a real model.
process.env.BIOMNI_SOURCE = "Custom";
process.env.BIOMNI_LLM = "a5-kernel-chat-fixture";
process.env.BIOMNI_CUSTOM_BASE_URL = "http://127.0.0.1:9/v1";
process.env.BIOMNI_CUSTOM_API_KEY = "a5-kernel-chat-fixture-key";
process.env.BIOMNI_A1_KERNEL = "upstream";
process.env.BIOMNI_A1_KERNEL_TOKEN = KERNEL_TOKEN;
process.env.BIOMNI_A1_KERNEL_INPUT_MAX_BYTES = String(INPUT_LIMIT);
delete process.env.BIOMNI_A1_CHAT_URL;
delete process.env.BIOMNI_A1_CHAT_TOKEN;
delete process.env.BIOMNI_AGENT_PROTOCOL;

const PNG_BYTES = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

type KernelFile = { path: string; size: number; mtimeMs: number };

type FakeKernel = {
  url: string;
  inputs: string[];
  inputBytes: Map<string, Buffer>;
  turnQueries: string[];
  files: KernelFile[];
  bytes: Map<string, Buffer>;
  deletes: number;
  close: () => Promise<void>;
};

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** Recorded kernel answers: the response the real model gave for each turn. */
function recordedAnswer(query: string): { reply: string; outputs: string[] } {
  if (query.includes("查看我新上传的数据")) {
    return {
      reply: "已生成 airway_metadata_summary.png；另外提到 airway_ma_plot.png 和输入文件 airway_metadata.csv。",
      outputs: ["airway_metadata_summary.png"],
    };
  }
  if (query.includes("airway_rawcounts")) {
    return { reply: "airway_rawcounts.csv 超过上限，本轮未使用。", outputs: [] };
  }
  if (query.includes("你确定吗")) {
    return { reply: "是的，上一轮的结论没有变化。", outputs: [] };
  }
  if (query.includes("你好")) {
    return { reply: "你好！告诉我你想分析什么。", outputs: [] };
  }
  return { reply: "ok", outputs: [] };
}

async function startFakeKernel(): Promise<FakeKernel> {
  const state: FakeKernel = {
    url: "",
    inputs: [],
    inputBytes: new Map(),
    turnQueries: [],
    files: [],
    bytes: new Map(),
    deletes: 0,
    close: async () => undefined,
  };
  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (req.method === "POST" && url.pathname === "/v1/chat/a1/kernel/input") {
        const body = JSON.parse(await readBody(req)) as { name: string; data: string; offset: number };
        state.inputs.push(body.name);
        const previous = body.offset ? state.inputBytes.get(body.name) : undefined;
        state.inputBytes.set(body.name, Buffer.concat([previous ?? Buffer.alloc(0), Buffer.from(body.data, "base64")]));
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.method === "GET" && url.pathname === "/v1/chat/a1/kernel/files") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ files: state.files }));
        return;
      }
      if (req.method === "GET" && url.pathname === "/v1/chat/a1/kernel/file") {
        const requested = url.searchParams.get("path") || "";
        const bytes = state.bytes.get(requested);
        if (!bytes) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, { "content-type": "image/png", "content-length": String(bytes.length) });
        res.end(bytes);
        return;
      }
      if (req.method === "POST" && url.pathname === "/v1/chat/a1/kernel/turn") {
        const body = JSON.parse(await readBody(req)) as { query?: string; conversationId?: string; turnId?: string };
        const query = String(body.query ?? "");
        state.turnQueries.push(query);
        const answer = recordedAnswer(query);
        for (const name of answer.outputs) {
          state.bytes.set(name, PNG_BYTES);
          state.files.push({ path: name, size: PNG_BYTES.length, mtimeMs: Date.now() });
        }
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" });
        const frame = (event: string, data: unknown) => {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };
        frame("a1", { type: "thinking", round: 0, text: "reading the staged inputs" });
        frame("a1", { type: "solution", round: 1, text: answer.reply });
        frame("reply", { reply: answer.reply });
        frame("done", {
          conversationId: body.conversationId,
          mode: "biomni-a1-kernel",
          turnId: body.turnId,
          rounds: 2,
          reply: answer.reply,
        });
        res.end();
        return;
      }
      if (req.method === "DELETE") {
        state.deletes += 1;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ cancelled: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("fake kernel did not bind");
  state.url = "http://127.0.0.1:" + address.port;
  state.close = () =>
    new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
  return state;
}

let kernel: FakeKernel;
let prisma: typeof import("../src/lib/db").prisma;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let SESSION_COOKIE: typeof import("../src/lib/auth").SESSION_COOKIE;
let transport: typeof import("../src/lib/agent/biomni/a1-kernel-transport");
let artifacts: typeof import("../src/lib/agent/biomni/kernel-artifacts");
let runZhisheng: typeof import("../src/lib/agent/engine").runZhisheng;
let parseAttachmentIds: typeof import("../src/lib/agent/chat-attachments").parseAttachmentIds;

const USER = "u-a5-kernel-chat";
const PROJECT = "p-a5-kernel-chat";
let metaId = "";
let rawId = "";
let demoId = "";
let wideId = "";
let conversationId = "";
let routeConversationId = "";
let sessionToken = "";

async function addProjectFile(input: { name: string; kind: string; bytes: Buffer; createdAt?: Date }): Promise<string> {
  const relPath = [USER, PROJECT, "input", input.name].join("/");
  const full = join(temp, "blobs", ...relPath.split("/"));
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, input.bytes);
  const row = await prisma.projectFile.create({
    data: {
      projectId: PROJECT,
      kind: input.kind,
      name: input.name,
      relPath,
      mime: "text/csv",
      size: BigInt(input.bytes.length),
      sha256: createHash("sha256").update(input.bytes).digest("hex"),
      uploadMethod: "direct",
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    },
  });
  return row.id;
}

const META_CSV = [
  "patient_id,group,age",
  "P1,control,34",
  "P2,control,41",
  "P3,treated,29",
  "P4,treated,52",
  "P5,control,38",
  "P6,treated,47",
].join("\n");

function rawCountsCsv(): string {
  const lines = ["gene,sample_1,sample_2"];
  for (let i = 0; i < 600; i++) lines.push(`GENE${String(i).padStart(4, "0")},${(i % 8) + 1},${(i % 8) + 1}`);
  return lines.join("\n");
}

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbPath).close();
  kernel = await startFakeKernel();
  process.env.BIOMNI_A1_KERNEL = "upstream";
  process.env.BIOMNI_A1_KERNEL_URL = kernel.url;
  process.env.BIOMNI_A1_KERNEL_TOKEN = KERNEL_TOKEN;
  process.env.BIOMNI_A1_KERNEL_INPUT_MAX_BYTES = String(INPUT_LIMIT);

  execFileSync(
    process.execPath,
    [
      join(repoRoot, "node_modules/prisma/build/index.js"),
      "db",
      "push",
      "--skip-generate",
      "--accept-data-loss",
      "--schema",
      join(repoRoot, "prisma/schema.prisma"),
    ],
    { cwd: temp, env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL }, stdio: "pipe", timeout: 120_000 },
  );
  process.chdir(temp);

  ({ prisma } = await import("../src/lib/db"));
  ({ createUserSession, SESSION_COOKIE } = await import("../src/lib/auth"));
  transport = await import("../src/lib/agent/biomni/a1-kernel-transport");
  artifacts = await import("../src/lib/agent/biomni/kernel-artifacts");
  ({ runZhisheng } = await import("../src/lib/agent/engine"));
  ({ parseAttachmentIds } = await import("../src/lib/agent/chat-attachments"));

  // Importing Prisma re-hydrates .env; the fake kernel must win.
  process.env.BIOMNI_A1_KERNEL = "upstream";
  process.env.BIOMNI_A1_KERNEL_URL = kernel.url;
  process.env.BIOMNI_A1_KERNEL_TOKEN = KERNEL_TOKEN;
  process.env.BIOMNI_A1_KERNEL_INPUT_MAX_BYTES = String(INPUT_LIMIT);
  process.env.BIOMNI_CHAT_LLM = "1";
  process.env.BIOMNI_SOURCE = "Custom";
  process.env.BIOMNI_LLM = "a5-kernel-chat-fixture";
  process.env.BIOMNI_CUSTOM_BASE_URL = "http://127.0.0.1:9/v1";
  process.env.BIOMNI_CUSTOM_API_KEY = "a5-kernel-chat-fixture-key";

  await prisma.user.create({
    data: {
      id: USER,
      nickname: USER,
      orgName: "fixture",
      phone: "13900000955",
      wallet: { create: { availableFen: 20000, frozenFen: 0 } },
    },
  });
  await prisma.project.create({ data: { id: PROJECT, userId: USER, name: "fixture" } });
  const conversation = await prisma.conversation.create({
    data: { userId: USER, projectId: PROJECT, title: "a5 kernel chat" },
  });
  conversationId = conversation.id;
  const routeConversation = await prisma.conversation.create({
    data: { userId: USER, projectId: PROJECT, title: "a5 kernel chat route" },
  });
  routeConversationId = routeConversation.id;
  sessionToken = await createUserSession(USER);

  const now = Date.now();
  demoId = await addProjectFile({
    name: "demo_deg.csv",
    kind: "table",
    bytes: Buffer.from("gene,log2fc\nGENE1,1.2\nGENE2,-0.8\n"),
    createdAt: new Date(now - 120_000),
  });
  metaId = await addProjectFile({
    name: "airway_metadata.csv",
    kind: "metadata",
    bytes: Buffer.from(META_CSV),
    createdAt: new Date(now - 60_000),
  });
  rawId = await addProjectFile({
    name: "airway_rawcounts.csv",
    kind: "counts",
    bytes: Buffer.from(rawCountsCsv()),
    createdAt: new Date(now - 30_000),
  });
  wideId = await addProjectFile({
    name: "wide_notes.txt",
    kind: "input",
    bytes: Buffer.from(
      Array.from({ length: 6 }, (_, i) => `${i}:` + "y".repeat(260)).join("\n"),
    ),
  });
});

after(async () => {
  try {
    await prisma?.$disconnect();
  } finally {
    await kernel?.close();
    process.chdir(repoRoot);
    try {
      rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* the OS reclaims the temp dir */
    }
  }
});

function resetKernel(): void {
  kernel.inputs.length = 0;
  kernel.inputBytes.clear();
  kernel.turnQueries.length = 0;
  kernel.files = [];
  kernel.bytes.clear();
  kernel.deletes = 0;
}

function lastTurnQuery(): string {
  const query = kernel.turnQueries.at(-1);
  assert.equal(typeof query, "string");
  return query ?? "";
}

describe("Q3 delivery requirement — deterministic rules, no model call", () => {
  const cases: Array<[string, boolean]> = [
    ["你好", false],
    ["你好，今天怎么样？", false],
    ["你确定吗", false],
    ["继续", false],
    ["查看我新上传的数据", false],
    ["分析这些数据", false],
    ["不要画图", false],
    ["画个火山图", true],
    ["请生成表格", true],
    ["给我 csv 文件", true],
    ["做一个图", true],
    ["导出结果", true],
  ];
  for (const [query, expected] of cases) {
    it(`"${query}" → ${expected}`, () => {
      assert.equal(transport.shouldAppendDeliveryRequirement(query), expected);
    });
  }

  it("any attachment on the turn always appends the requirement", () => {
    assert.equal(transport.shouldAppendDeliveryRequirement("你好", 1), true);
    assert.equal(transport.shouldAppendDeliveryRequirement("你确定吗", 2), true);
  });
});

describe("Q1 input ceiling defaults to the kernel's per-file cap", () => {
  it("defaults to the 64 MiB kernel cap, not Biomni's 1 MiB inline number", () => {
    assert.equal(transport.DEFAULT_KERNEL_INPUT_MAX_BYTES, 64 * 1024 * 1024);
    assert.equal(transport.DEFAULT_KERNEL_INPUT_MAX_BYTES, transport.KERNEL_INPUT_MAX_BYTES);
    assert.equal(transport.kernelInputMaxBytes({}), transport.KERNEL_INPUT_MAX_BYTES);
  });

  it("keeps Biomni's 1 MiB ceiling for inlined content only", () => {
    assert.equal(transport.KERNEL_INLINE_INPUT_MAX_BYTES, 1024 * 1024);
  });

  it("reads BIOMNI_A1_KERNEL_INPUT_MAX_BYTES and falls back on invalid values", () => {
    assert.equal(transport.kernelInputMaxBytes({ BIOMNI_A1_KERNEL_INPUT_MAX_BYTES: "4096" }), 4096);
    for (const invalid of ["", "0", "-5", "abc", "1.5", "9007199254740993"]) {
      assert.equal(
        transport.kernelInputMaxBytes({ BIOMNI_A1_KERNEL_INPUT_MAX_BYTES: invalid }),
        transport.KERNEL_INPUT_MAX_BYTES,
        `invalid value ${JSON.stringify(invalid)}`,
      );
    }
  });

  it("never raises the ceiling above the kernel's own cap", () => {
    const oversized = String(transport.KERNEL_INPUT_MAX_BYTES * 4);
    assert.equal(
      transport.kernelInputMaxBytes({ BIOMNI_A1_KERNEL_INPUT_MAX_BYTES: oversized }),
      transport.KERNEL_INPUT_MAX_BYTES,
    );
  });

  it("parses the attachment-ID list strictly", () => {
    assert.deepEqual(parseAttachmentIds(undefined), []);
    assert.deepEqual(parseAttachmentIds([]), []);
    assert.deepEqual(parseAttachmentIds(["abc_1", "abc_1"]), ["abc_1"]);
    assert.equal(parseAttachmentIds("abc"), null);
    assert.equal(parseAttachmentIds([1]), null);
    assert.equal(parseAttachmentIds(["bad id!"]), null);
    assert.equal(parseAttachmentIds(Array.from({ length: 21 }, (_, i) => `id${i}`)), null);
  });
});

describe("Q1 staging selects exactly this message's attachments", () => {
  it("uses only the attachment IDs even when the query names an older file", async () => {
    resetKernel();
    const staged = await transport.stageKernelProjectFiles(PROJECT, {
      query: "请分析 demo_deg 里的差异基因",
      attachmentIds: [metaId],
      conversationId,
    });
    assert.deepEqual(staged.staged, ["airway_metadata.csv"]);
    assert.deepEqual(staged.skipped, []);
    assert.deepEqual(kernel.inputs, ["airway_metadata.csv"]);
    assert.equal(metaId.length > 0 && demoId.length > 0, true);
  });

  it("falls back to a filename match that ignores the extension", async () => {
    resetKernel();
    const staged = await transport.stageKernelProjectFiles(PROJECT, { query: "airway_metadata", conversationId });
    assert.deepEqual(staged.staged, ["airway_metadata.csv"]);
    assert.deepEqual(kernel.inputs, ["airway_metadata.csv"]);
  });

  it("never falls back to the project's newest uploads", async () => {
    resetKernel();
    const staged = await transport.stageKernelProjectFiles(PROJECT, { query: "cloud_disk_probe", conversationId });
    assert.deepEqual(staged.staged, []);
    assert.deepEqual(staged.skipped, []);
    assert.deepEqual(kernel.inputs, []);
  });

  it("reports an oversized attachment instead of silently skipping it", async () => {
    resetKernel();
    const staged = await transport.stageKernelProjectFiles(PROJECT, { attachmentIds: [rawId], conversationId });
    assert.deepEqual(staged.staged, []);
    assert.deepEqual(kernel.inputs, []);
    assert.equal(staged.maxBytes, INPUT_LIMIT);
    assert.equal(staged.skipped.length, 1);
    assert.equal(staged.skipped[0].name, "airway_rawcounts.csv");
    assert.equal(staged.skipped[0].reason, "too_large");

    const facts = transport.describeSkippedKernelInputs(staged.skipped, staged.maxBytes);
    assert.match(facts, /文件过大，未载入执行环境/);
    const notice = transport.formatSkippedKernelInputNotice(staged.skipped, staged.maxBytes);
    assert.match(notice, /文件过大，未载入执行环境/);
    assert.match(notice, /airway_rawcounts\.csv/);
  });
});

describe("recorded project and folder inputs", () => {
  it("keeps the chosen folder, logical paths, and bytes through authenticated upload and kernel staging", async () => {
    resetKernel();
    const { POST: upload } = await import("../src/app/api/files/route");
    const { POST: createFolder } = await import("../src/app/api/files/folder/route");
    const { GET: listFiles } = await import("../src/app/api/projects/route");
    const project = await prisma.project.create({ data: { userId: USER, name: "课堂项目" } });
    const headers = { cookie: SESSION_COOKIE + "=" + sessionToken };
    const folderResponse = await createFolder(new Request("http://localhost/api/files/folder", {
      method: "POST", headers, body: JSON.stringify({ projectId: project.id, name: "课堂数据" }),
    }));
    assert.equal(folderResponse.status, 201);
    const { file: folder } = await folderResponse.json();
    async function send(name: string, text: string, relativePath?: string, folderId?: string) {
      const form = new FormData();
      form.append("file", new File([text], name));
      form.append("projectId", project.id);
      if (relativePath) form.append("relativePath", relativePath);
      if (folderId) form.append("folderId", folderId);
      return upload(new Request("http://localhost/api/files", { method: "POST", headers, body: form }));
    }
    const csv = "study,mean_difference,standard_error\nA,2,1\nB,4,1\n";
    const drive = await send("studies.csv", csv, undefined, folder.id);
    assert.equal(drive.status, 200);
    const placed = (await drive.json()).file;
    const refreshed = await listFiles(new Request("http://localhost/api/projects?projectId=" + project.id, { headers }));
    const rows = (await refreshed.json()).files;
    assert.equal(rows.find((row: { id: string }) => row.id === placed.id).relPath.split("/").slice(0,-1).join("/"), folder.relPath);
    assert.equal((await send("studies.csv", csv, undefined, "missing")).status, 404);

    const inputs = [];
    for (const [name, data] of [["studies.csv", csv], ["数据说明.txt", "课堂示例"]]) {
      const response = await send(name, data, "研究汇总/" + name);
      assert.equal(response.status, 200);
      inputs.push((await response.json()).file);
    }
    const second = await send("studies.csv", "other bytes", "其他目录/studies.csv");
    assert.notEqual((await second.json()).file.id, inputs[0].id);
    const staging = await transport.stageKernelProjectFiles(project.id, { conversationId, attachmentIds: inputs.map(f => f.id) });
    assert.deepEqual(staging.skipped, []);
    assert.equal(new Set(staging.staged).size, 2);
    assert.deepEqual(kernel.inputs, staging.staged);
    const mounted = staging.sources.find(file => file.name === "研究汇总/studies.csv")!;
    const stagedCsv = kernel.inputBytes.get(mounted.mountedAs)?.toString("utf8");
    assert.equal(stagedCsv, csv);
    const effects = stagedCsv.trim().split("\n").slice(1).map(line => {
      const [, estimate, se] = line.split(",");
      return { estimate: Number(estimate), weight: 1 / Number(se) ** 2 };
    });
    const weights = effects.reduce((total, study) => total + study.weight, 0);
    const pooled = effects.reduce((total, study) => total + study.weight * study.estimate, 0) / weights;
    const margin = 1.96 / Math.sqrt(weights);
    assert.deepEqual([pooled, pooled - margin, pooled + margin].map(n => n.toFixed(3)), ["3.000", "1.614", "4.386"]);
    const facts = await transport.describeKernelInputs(project.id, staging.staged, staging.sources);
    assert.match(facts, /研究汇总\/studies\.csv/);
    assert.match(facts, /A,2,1/);
    assert.match(facts, /B,4,1/);
    assert.match(facts, /课堂示例/);
    assert.doesNotMatch(facts, /other bytes/);
  });

  it("stops before a kernel turn when an explicit attachment is missing", async () => {
    resetKernel();
    const result = await runZhisheng({ userId: USER, conversationId, query: "分析附件", attachmentIds: ["missing-file"] });
    assert.equal(kernel.turnQueries.length, 0);
    assert.match(result.reply, /未全部载入|could not be loaded/);
  });
});

describe("Q4 facts block carries the first five lines and the no-values rule", () => {
  it("includes header + first data rows, capped at five lines", async () => {
    const facts = await transport.describeKernelInputs(PROJECT, ["airway_metadata.csv"]);
    assert.match(facts, /【服务器实测的输入文件事实/);
    assert.match(facts, /patient_id、group、age/);
    assert.match(facts, /P4,treated,52/);
    assert.doesNotMatch(facts, /P5,control,38/);
    assert.match(facts, /执行代码读取之前，不得描述文件中的数值/);
    assert.equal(facts.includes("【交付要求】"), false);
  });

  it("truncates every shown line to 200 characters", async () => {
    const facts = await transport.describeKernelInputs(PROJECT, ["wide_notes.txt"]);
    // Each source line is prefixed "N:"; the cap counts the whole line (200 chars + …).
    assert.match(facts, new RegExp("0:" + "y".repeat(198) + "…"));
    assert.equal(facts.includes("y".repeat(199)), false);
    assert.match(facts, /执行代码读取之前，不得描述文件中的数值/);
    assert.equal(wideId.length > 0, true);
  });
});

describe("Q6 result-file list is platform-owned", () => {
  it("lists actual artifacts and labels invented filenames 未生成", () => {
    const section = artifacts.formatKernelResultSection({
      reply: "生成了 result.png 和 ghost.csv，读取了 input.csv。",
      artifacts: [{ name: "result.png" }],
      inputNames: ["input.csv"],
    });
    assert.equal(section, "【本轮结果文件（平台实际收集）】\n- result.png\n- ghost.csv（未生成）");
  });

  it("never labels a staged input or a known project input 未生成", () => {
    const section = artifacts.formatKernelResultSection({
      reply: "读取 airway_metadata.csv 后生成 summary.png；另提到 missing.png。",
      artifacts: [{ name: "summary.png" }],
      inputNames: ["airway_metadata.csv"],
      knownInputNames: ["airway_metadata.csv"],
    });
    assert.match(section, /summary\.png/);
    assert.match(section, /missing\.png（未生成）/);
    assert.doesNotMatch(section, /airway_metadata\.csv（未生成）/);
  });

  it("adds no section when nothing was produced and nothing was invented", () => {
    assert.equal(artifacts.formatKernelResultSection({ reply: "你好。", artifacts: [] }), "");
    assert.equal(artifacts.appendKernelResultSection("你好。", ""), "你好。");
  });

  it("finds filename mentions once, in order, case-insensitively de-duplicated", () => {
    assert.deepEqual(artifacts.mentionedFileNames("a.png A.PNG b.csv /var/lib/x/c.png"), [
      "a.png",
      "b.csv",
      "c.png",
    ]);
  });
});

describe("recorded four-turn regression (user's reported conversation)", () => {
  it("turn 1 「你好」: no delivery requirement, no staged inputs, no file", async () => {
    resetKernel();
    const result = await runZhisheng({ query: "你好", userId: USER, conversationId });
    assert.equal(result.reply, "你好！告诉我你想分析什么。");
    assert.deepEqual(result.artifacts ?? [], []);
    assert.deepEqual(kernel.inputs, []);
    const query = lastTurnQuery();
    assert.equal(query, "你好");
    assert.doesNotMatch(query, /【交付要求】/);
    assert.doesNotMatch(query, /【服务器实测的输入文件事实/);
  });

  it("turn 2 「查看我新上传的数据」+ airway_metadata.csv: only that file, facts block, platform list", async () => {
    resetKernel();
    const result = await runZhisheng({
      query: "查看我新上传的数据",
      userId: USER,
      conversationId,
      attachmentIds: [metaId],
    });

    // Q1: exactly the attached file was staged (no demo_deg / rawcounts).
    assert.deepEqual(kernel.inputs, ["airway_metadata.csv"]);

    // Q3 + Q4: delivery requirement and the facts block (first five lines).
    const query = lastTurnQuery();
    assert.match(query, /【交付要求】/);
    assert.match(query, /【服务器实测的输入文件事实/);
    assert.match(query, /patient_id、group、age/);
    assert.match(query, /P4,treated,52/);
    assert.doesNotMatch(query, /P5,control,38/);
    assert.match(query, /执行代码读取之前，不得描述文件中的数值/);

    // Q6: the platform collected the real file and labels the invented one.
    assert.equal(result.artifacts?.length, 1);
    assert.equal(result.artifacts?.[0].name, "airway_metadata_summary.png");
    assert.match(result.reply, /【本轮结果文件（平台实际收集）】/);
    assert.match(result.reply, /- airway_metadata_summary\.png/);
    assert.match(result.reply, /airway_ma_plot\.png（未生成）/);
    assert.doesNotMatch(result.reply, /airway_metadata\.csv（未生成）/);

    const assistant = await prisma.message.findFirstOrThrow({
      where: { conversationId, role: "assistant" },
      orderBy: { createdAt: "desc" },
    });
    assert.match(assistant.content, /【本轮结果文件（平台实际收集）】/);
    const payload = JSON.parse(assistant.payload) as { artifacts?: Array<{ name?: string; href?: string }> };
    assert.equal(payload.artifacts?.length, 1);
    assert.equal(payload.artifacts?.[0].name, "airway_metadata_summary.png");
    assert.match(String(payload.artifacts?.[0].href), /^\/api\/files\//);
  });

  it("turn 3 「airway_rawcounts」over the limit: explicit not-loaded notice", async () => {
    resetKernel();
    const result = await runZhisheng({ query: "airway_rawcounts", userId: USER, conversationId });

    // Filename fallback ignored the extension but the size gate rejected it.
    assert.deepEqual(kernel.inputs, []);
    const query = lastTurnQuery();
    assert.match(query, /【未载入执行环境的输入文件】/);
    assert.match(query, /文件过大，未载入执行环境/);
    assert.match(query, /airway_rawcounts\.csv/);
    assert.doesNotMatch(query, /【交付要求】/);

    assert.match(result.reply, /【输入文件提示】/);
    assert.match(result.reply, /文件过大，未载入执行环境/);
    assert.match(result.reply, /airway_rawcounts\.csv/);
    assert.deepEqual(result.artifacts ?? [], []);
    assert.doesNotMatch(result.reply, /airway_rawcounts\.csv（未生成）/);
  });

  it("turn 4 「你确定吗」: no re-plot, no delivery requirement", async () => {
    resetKernel();
    const result = await runZhisheng({ query: "你确定吗", userId: USER, conversationId });
    assert.deepEqual(result.artifacts ?? [], []);
    assert.deepEqual(kernel.inputs, []);
    const query = lastTurnQuery();
    assert.equal(query, "你确定吗");
    assert.doesNotMatch(query, /【交付要求】/);
    assert.doesNotMatch(query, /【服务器实测的输入文件事实/);
  });
});

describe("chat stream route carries attachment IDs into the turn", () => {
  it("400s a malformed attachment list before any turn work", async () => {
    const { POST } = await import("../src/app/api/chat/stream/route");
    const request = new Request("http://127.0.0.1/api/chat/stream", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `${SESSION_COOKIE}=${encodeURIComponent(sessionToken)}` },
      body: JSON.stringify({ query: "查看我新上传的数据", attachmentIds: [42] }),
    });
    const response = await POST(request);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid attachmentIds" });
  });

  it("stages only the attachment and returns the platform result section", async () => {
    resetKernel();
    const { POST } = await import("../src/app/api/chat/stream/route");
    const request = new Request("http://127.0.0.1/api/chat/stream", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `${SESSION_COOKIE}=${encodeURIComponent(sessionToken)}` },
      body: JSON.stringify({
        query: "查看我新上传的数据",
        conversationId: routeConversationId,
        attachmentIds: [metaId],
      }),
    });
    const response = await POST(request);
    assert.equal(response.status, 200);
    const frames = (await response.text())
      .split("\n\n")
      .filter((chunk) => chunk.trim().length > 0)
      .map((chunk) => {
        const lines = chunk.split("\n");
        const event = lines.find((line) => line.startsWith("event:"))?.slice(6).trim() ?? "message";
        const data = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
        return { event, data: JSON.parse(data) as Record<string, unknown> };
      });
    assert.equal(frames.some((frame) => frame.event === "error"), false);
    const reply = frames.find((frame) => frame.event === "reply");
    assert.match(String(reply?.data.reply), /【本轮结果文件（平台实际收集）】/);
    assert.deepEqual(kernel.inputs, ["airway_metadata.csv"]);
  });
});
