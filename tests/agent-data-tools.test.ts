import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertNoPlanLayer } from "./support/plan-layer";
import { execFileSync } from "child_process";
import { mkdir, rm, writeFile } from "fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "path";
import { PrismaClient } from "@prisma/client";

const testDirectory = mkdtempSync(join(tmpdir(), "agent-data-tools-"));
const dbFile = join(testDirectory, "fixture.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOMNI_CHAT_LLM = "0";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const UID = "u-datatools";
const PID = "p-datatools";
const BLOBS = join(process.cwd(), "blobs", UID, PID, "in");

const COUNTS = ["gene\tctrl1\tctrl2\ttreat1", "Tp53\t120\t135\t480", "Myc\t900\t870\t1500", "Actb\t9000\t9200\t9100"].join(
  "\n",
);

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const fixture = new DatabaseSync(dbFile);
  fixture.exec("PRAGMA user_version=0");
  fixture.close();
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate", "--accept-data-loss"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });

  await mkdir(BLOBS, { recursive: true });
  await writeFile(join(BLOBS, "counts.tsv"), COUNTS, "utf8");
  await writeFile(join(BLOBS, "metadata.tsv"), "sample\tgroup\nctrl1\tcontrol\nctrl2\tcontrol\ntreat1\ttreat", "utf8");

  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: UID,
      nickname: "datatools",
      orgName: "x",
      phone: "13900000711",
      wallet: { create: { availableFen: 20000, frozenFen: 0 } },
    },
  });
  await prisma.project.create({ data: { id: PID, userId: UID, name: "p" } });

  const rel = (name: string) => `${UID}/${PID}/in/${name}`;
  await prisma.projectFile.create({
    data: {
      projectId: PID,
      kind: "counts",
      name: "counts.tsv",
      relPath: rel("counts.tsv"),
      size: COUNTS.length,
      createdAt: new Date("2024-05-02T00:00:00Z"),
    },
  });
  await prisma.projectFile.create({
    data: { projectId: PID, kind: "metadata", name: "metadata.tsv", relPath: rel("metadata.tsv"), size: 60 },
  });
  // A stale same-name revision must be superseded — this one is *older* and
  // points at a file that is no longer on disk.
  await prisma.projectFile.create({
    data: {
      projectId: PID,
      kind: "counts",
      name: "counts.tsv",
      relPath: rel("old-counts.tsv"),
      size: 1,
      createdAt: new Date("2024-05-01T00:00:00Z"),
    },
  });
  // Not a text table.
  await prisma.projectFile.create({
    data: { projectId: PID, kind: "input", name: "aligned.bam", relPath: rel("aligned.bam"), size: 4096 },
  });
  await prisma.projectFile.create({
    data: {
      projectId: PID,
      kind: "fastq",
      name: "sample_R1.fastq.gz",
      relPath: rel("sample_R1.fastq.gz"),
      size: 4096,
    },
  });
  // A malformed row must not be able to read outside the blobs root.
  await prisma.projectFile.create({
    data: { projectId: PID, kind: "input", name: "escape.tsv", relPath: "../../../../etc/hosts", size: 10 },
  });
  await prisma.$disconnect();
});

after(async () => {
  await (await import("../src/lib/db")).prisma.$disconnect();
  await rm(join(process.cwd(), "blobs", UID), { recursive: true, force: true }).catch(() => undefined);
  await rm(dbFile, { force: true });
  await rm(`${dbFile}-journal`, { force: true });
  await rm(testDirectory, { recursive: true, force: true });
});

describe("智生 data tools", () => {
  it("cancelled classifier cannot fall through to a proposal or another model call", async (t) => {
    const { prisma } = await import("../src/lib/db");
    const { runZhisheng } = await import("../src/lib/agent/engine");
    
    const controller = new AbortController();
    const previousKey = process.env.LLM_API_KEY;
    const previousMode = process.env.BIOMNI_CHAT_LLM;
    process.env.LLM_API_KEY = "synthetic";
    process.env.BIOMNI_CHAT_LLM = "1";
    t.after(() => {
      if (previousKey === undefined) delete process.env.LLM_API_KEY; else process.env.LLM_API_KEY = previousKey;
      if (previousMode === undefined) delete process.env.BIOMNI_CHAT_LLM; else process.env.BIOMNI_CHAT_LLM = previousMode;
    });
    let calls = 0;
    t.mock.method(globalThis, "fetch", async () => {
      calls++;
      controller.abort(new Error("private reason"));
      throw controller.signal.reason;
    });
    await assert.rejects(() => runZhisheng({ userId: UID, query: "请检查上传数据并分析差异基因", signal: controller.signal }),
      { message: "agent_model_request_aborted" });
    assert.equal(calls, 1);
    await assertNoPlanLayer(prisma, "data tools write no plan row");
  });

  it("lists same-named files separately by path", async () => {
    const { runDataTool } = await import("../src/lib/agent/data-tools");
    const out = await runDataTool("list_uploaded_files", "", { projectId: PID });
    assert.match(out, /counts\.tsv/);
    assert.match(out, /metadata\.tsv/);
    assert.match(out, /aligned\.bam/);
    assert.match(out, /in\/counts\.tsv/);
    assert.match(out, /in\/old-counts\.tsv/);
    assert.match(out, /不可预览/); // .bam
    assert.match(out, /sample_R1\.fastq\.gz.*可用于 FASTQ 全流程/);
    assert.match(out, /可预览/);
  });

  it("reads a table prefix so the model can see real rows", async () => {
    const { runDataTool } = await import("../src/lib/agent/data-tools");
    const out = await runDataTool(
      "read_uploaded_table",
      JSON.stringify({ name: `${UID}/${PID}/in/counts.tsv` }),
      { projectId: PID },
    );
    assert.match(out, /counts\.tsv/);
    // Data rows only: the header is not a row. Counting it here is what let the
    // narrative say `n = 4` for a 3-sample table.
    assert.match(out, /共 3 行数据（不含表头）/);
    assert.match(out, /约 4 列/);
    assert.match(out, /Tp53/);
    assert.match(out, /treat1/);
  });

  it("clamps the requested row count to the preview ceiling", async () => {
    const { runDataTool, PREVIEW_MAX_ROWS } = await import("../src/lib/agent/data-tools");
    assert.ok(PREVIEW_MAX_ROWS >= 2, "the ceiling must leave room for a two-row preview");
    // The fixture only holds 3 data rows, so an over-large request is bounded by
    // the file itself; a request of 1 proves the clamp and the slicing both work.
    const all = await runDataTool("read_uploaded_table", JSON.stringify({ name: `${UID}/${PID}/in/counts.tsv`, rows: 9999 }), {
      projectId: PID,
    });
    assert.match(all, /前 3 行/);
    const one = await runDataTool("read_uploaded_table", JSON.stringify({ name: `${UID}/${PID}/in/counts.tsv`, rows: 1 }), {
      projectId: PID,
    });
    assert.match(one, /前 1 行/);
    assert.match(one, /Tp53/);
    assert.doesNotMatch(one, /Myc/, "a one-row preview must stop after the first data row");
  });

  it("explains what exists when the name is wrong", async () => {
    const { runDataTool } = await import("../src/lib/agent/data-tools");
    const out = await runDataTool("read_uploaded_table", JSON.stringify({ name: "nope.tsv" }), { projectId: PID });
    assert.match(out, /没有名为「nope\.tsv」的文件/);
    assert.match(out, /counts\.tsv/);
  });

  it("refuses a non-text file and never throws on junk arguments", async () => {
    const { runDataTool } = await import("../src/lib/agent/data-tools");
    const bam = await runDataTool("read_uploaded_table", JSON.stringify({ name: "aligned.bam" }), { projectId: PID });
    assert.match(bam, /不是可预览的文本表格/);

    const junk = await runDataTool("read_uploaded_table", "{not json", { projectId: PID });
    assert.match(junk, /缺少 name 参数/);

    const unknown = await runDataTool("drop_database", "{}", { projectId: PID });
    assert.match(unknown, /未知工具/);
  });

  it("blocks a path that escapes the blobs root", async () => {
    const { runDataTool } = await import("../src/lib/agent/data-tools");
    const out = await runDataTool("read_uploaded_table", JSON.stringify({ name: "escape.tsv" }), { projectId: PID });
    assert.match(out, /路径越界/);
  });

  it("only ever sees the caller's own project", async () => {
    const { runDataTool } = await import("../src/lib/agent/data-tools");
    const out = await runDataTool("list_uploaded_files", "", { projectId: "someone-elses-project" });
    assert.match(out, /还没有任何已上传的文件/);
    assert.doesNotMatch(out, /counts\.tsv/);
  });
});

describe("智生 tool loop (LLM)", () => {
  it("feeds the uploaded rows back to the model before answering", async () => {
    const previousBase = process.env.DEEPSEEK_BASE_URL;
    process.env.DEEPSEEK_BASE_URL = "https://api.deepseek.com";
    process.env.BIOMNI_CHAT_LLM = "";
    process.env.DEEPSEEK_API_KEY = "test-key";

    const bodies: { messages: { role: string; content?: string; tool_calls?: unknown[] }[]; tools?: unknown[]; thinking?: { type: string } }[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (!String(url).includes("/chat/completions")) {
        return { ok: true, json: async () => ({}) } as unknown as Response;
      }
      bodies.push(body);
      // Round 1 asks for the data; round 2 answers using it.
      const message =
        bodies.length === 1
          ? {
              content: "",
              tool_calls: [
                {
                  id: "call_1",
                  type: "function",
                  function: { name: "read_uploaded_table", arguments: JSON.stringify({ name: `${UID}/${PID}/in/counts.tsv` }) },
                },
              ],
            }
          : { content: "你的 counts 有 3 个样本、4 列，TP53 在处理组上调。" };
      return {
        ok: true,
        json: async () => ({ choices: [{ message }], usage: { total_tokens: 30 } }),
      } as unknown as Response;
    }) as typeof globalThis.fetch;

    try {
      const { callZhishengWithTools } = await import("../src/lib/agent/engine");
      const reply = await callZhishengWithTools("我上传的数据是什么样的？", "test-key", [], { projectId: PID });

      assert.equal(bodies.length, 2);
      assert.deepEqual(bodies.map((body) => body.thinking), [{ type: "disabled" }, { type: "disabled" }]);
      // The tools were offered on the first request.
      assert.ok(Array.isArray(bodies[0].tools));
      assert.match(JSON.stringify(bodies[0].tools), /read_uploaded_table/);
      // The second request carries the tool result, so the model answered from
      // real data rather than from the prompt alone.
      const roles = bodies[1].messages.map((m) => m.role);
      assert.deepEqual(roles, ["system", "user", "assistant", "tool"]);
      const toolMsg = bodies[1].messages.find((m) => m.role === "tool");
      assert.match(String(toolMsg?.content), /Tp53/);
      assert.equal((toolMsg as { tool_call_id?: string }).tool_call_id, "call_1");
      assert.match(reply, /3 个样本/);
    } finally {
      globalThis.fetch = realFetch;
      process.env.BIOMNI_CHAT_LLM = "0";
      delete process.env.DEEPSEEK_API_KEY;
      if (previousBase === undefined) delete process.env.DEEPSEEK_BASE_URL;
      else process.env.DEEPSEEK_BASE_URL = previousBase;
    }
  });
});
