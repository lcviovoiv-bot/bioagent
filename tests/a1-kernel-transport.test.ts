import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { runStrictA1Turn, strictA1Transport } from "../src/lib/agent/biomni/a1-turn";
import {
  KernelA1Error,
  formatSkippedKernelInputNotice,
  kernelA1Config,
  kernelA1Enabled,
  kernelInputMaxBytes,
  stageOneKernelInput,
  uploadKernelInputBytes,
} from "../src/lib/agent/biomni/a1-kernel-transport";
import type { A1Event, A1ExecOutcome } from "../src/lib/agent/biomni/a1-loop";

type FakeRecord = { method: string; url: string; headers: IncomingMessage["headers"]; body: any };

type FakeKernel = {
  url: string;
  records: FakeRecord[];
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

async function startFakeKernel(
  handler: (req: IncomingMessage, res: ServerResponse, record: FakeRecord) => void | Promise<void>,
): Promise<FakeKernel> {
  const records: FakeRecord[] = [];
  const server = createServer((req, res) => {
    void (async () => {
      const raw = await readBody(req);
      let body: any = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = raw;
      }
      const record: FakeRecord = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body };
      records.push(record);
      await handler(req, res, record);
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("fake kernel did not bind");
  return {
    url: "http://127.0.0.1:" + address.port,
    records,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    }),
  };
}

function openSse(res: ServerResponse): void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store",
    Connection: "close",
  });
}

function frame(res: ServerResponse, event: string, data: unknown): void {
  if (res.writableEnded) return;
  res.write("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n");
}

async function withEnv<T>(values: NodeJS.ProcessEnv, fn: () => Promise<T>): Promise<T> {
  const keys = ["BIOMNI_A1_KERNEL", "BIOMNI_A1_KERNEL_URL", "BIOMNI_A1_KERNEL_TOKEN", "BIOMNI_A1_KERNEL_TIMEOUT_MS", "BIOMNI_A1_CHAT_URL", "BIOMNI_A1_CHAT_TOKEN", "BIOMNI_AGENT_PROTOCOL"];
  const previous = new Map<string, string | undefined>();
  for (const key of keys) previous.set(key, process.env[key]);
  for (const key of keys) {
    const value = values[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function fakeWorker(): { calls: number; executor: { execute: () => Promise<A1ExecOutcome>; close: () => Promise<void> } } {
  const state = {
    calls: 0,
    executor: {
      async execute(): Promise<A1ExecOutcome> {
        state.calls += 1;
        return { ok: true, runtime: "python", stdout: "42\n", stderr: "", exitCode: 0, timedOut: false };
      },
      async close(): Promise<void> {
        /* no-op */
      },
    },
  };
  return state;
}

async function waitFor(predicate: () => boolean, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("condition was not observed before the deadline");
}

const NORMAL_EVENTS: A1Event[] = [
  { type: "thinking", round: 0, text: "Compute the product." },
  { type: "execute", round: 0, code: "print(6 * 7)" },
  { type: "observation", round: 0, text: "42\n" },
  { type: "thinking", round: 1, text: "The observation shows 42." },
  { type: "solution", round: 1, text: "The answer is 42." },
];

describe("upstream A1 kernel transport selection", () => {
  it("is off by default and gives the kernel flag precedence", () => {
    assert.equal(kernelA1Enabled({}), false);
    assert.equal(kernelA1Enabled({ BIOMNI_A1_KERNEL: "0" }), false);
    assert.equal(strictA1Transport({}), "off");
    assert.equal(strictA1Transport({ BIOMNI_A1_KERNEL: "typo" }), "off");
    assert.equal(strictA1Transport({ BIOMNI_AGENT_PROTOCOL: "biomni-a1" }), "loop");
    assert.equal(strictA1Transport({ BIOMNI_A1_KERNEL: "upstream" }), "kernel");
    assert.equal(
      strictA1Transport({ BIOMNI_A1_KERNEL: "1", BIOMNI_AGENT_PROTOCOL: "biomni-a1" }),
      "kernel",
    );
  });

  it("resolves the kernel URL/token with the existing worker fallbacks", () => {
    assert.equal(kernelA1Config({}), undefined);
    assert.equal(kernelA1Config({ BIOMNI_A1_KERNEL_URL: "http://127.0.0.1:1", BIOMNI_A1_KERNEL_TOKEN: "short" }), undefined);
    const config = kernelA1Config({
      BIOMNI_A1_KERNEL_URL: "http://127.0.0.1:18793/",
      BIOMNI_A1_KERNEL_TOKEN: "k".repeat(32),
      BIOMNI_A1_KERNEL_TIMEOUT_MS: "1234",
    });
    assert.equal(config?.baseUrl, "http://127.0.0.1:18793");
    assert.equal(config?.timeoutMs, 1234);
    const fallback = kernelA1Config({
      BIOMNI_A1_CHAT_URL: "http://127.0.0.1:18792",
      BIOMNI_A1_CHAT_TOKEN: "c".repeat(32),
    });
    assert.equal(fallback?.baseUrl, "http://127.0.0.1:18792");
  });

  it("fails closed when the kernel flag has no URL/token", async () => {
    await withEnv({ BIOMNI_A1_KERNEL: "upstream" }, async () => {
      await assert.rejects(
        () => runStrictA1Turn({
          query: "q",
          conversationId: "conv_missing",
          history: [],
          context: {},
        }),
        /a1_kernel_configuration_unavailable/,
      );
    });
  });
});

describe("runStrictA1Turn kernel path", () => {
  it("maps kernel SSE a1/reply/done into the existing A1 result and never touches the loop worker", async () => {
    const fake = await startFakeKernel((_req, res, record) => {
      if (record.method === "DELETE") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ cancelled: true }));
        return;
      }
      openSse(res);
      for (const event of NORMAL_EVENTS) frame(res, "a1", event);
      frame(res, "reply", { reply: "The answer is 42." });
      frame(res, "done", {
        conversationId: record.body.conversationId,
        mode: "biomni-a1-kernel",
        turnId: record.body.turnId,
        rounds: 2,
        reply: "The answer is 42.",
      });
      res.end();
    });
    try {
      const worker = fakeWorker();
      const streamed: A1Event[] = [];
      const usage: number[] = [];
      const result = await withEnv(
        {
          BIOMNI_A1_KERNEL: "upstream",
          BIOMNI_A1_KERNEL_URL: fake.url,
          BIOMNI_A1_KERNEL_TOKEN: "k".repeat(32),
        },
        () => runStrictA1Turn({
          query: "What is 6 * 7?",
          conversationId: "conv_kernel",
          history: [
            { role: "user", content: "earlier question" },
            { role: "assistant", content: "earlier answer" },
          ],
          context: { projectId: "p1" },
          kernelInputFiles: ["airway_metadata.csv"],
          projectContext: "[PROJECT_SETTINGS]\ncohort: GSE1234\n[/PROJECT_SETTINGS]",
          projectSkills: ["bulk-rnaseq"],
          executor: worker.executor,
          complete: async () => {
            throw new Error("the TypeScript loop model must not run in kernel mode");
          },
          onEvent: (event) => streamed.push(event),
          onUsage: (tokens) => usage.push(tokens),
        }),
      );

      assert.equal(result.reply, "The answer is 42.");
      assert.equal(result.rounds, 2);
      assert.equal(result.totalTokens, 0);
      assert.deepEqual(usage, [0]);
      assert.deepEqual(result.events.map((event) => event.type), [
        "thinking", "execute", "observation", "thinking", "solution",
      ]);
      assert.deepEqual(streamed.map((event) => event.type), result.events.map((event) => event.type));
      assert.deepEqual(result.thinking.map((step) => step.round), [0, 1]);
      assert.equal(worker.calls, 0, "kernel mode must not call the loop worker");

      const post = fake.records.find((record) => record.method === "POST");
      assert.ok(post);
      assert.equal(post.headers.authorization, "Bearer " + "k".repeat(32));
      assert.equal(post.body.conversationId, "conv_kernel");
      assert.deepEqual(post.body.inputFiles, ["airway_metadata.csv"]);
      // 项目设置块与自动附加技能：原样过桥，内核负责落到 ./skills/ 与系统提示。
      assert.equal(post.body.projectContext, "[PROJECT_SETTINGS]\ncohort: GSE1234\n[/PROJECT_SETTINGS]");
      assert.deepEqual(post.body.projectSkills, ["bulk-rnaseq"]);
      assert.equal(post.body.query, "What is 6 * 7?");
      assert.equal(post.body.history.length, 2);
      // 上游 BiomniConfig.timeout_seconds 默认 600，内核转发给沙箱的预算与之同口径。
      assert.equal(post.body.timeoutSeconds, 600);
    } finally {
      await fake.close();
    }
  });

  it("aborts the fetch and DELETEs the turn when the caller cancels", async () => {
    const fake = await startFakeKernel((req, res, record) => {
      if (record.method === "DELETE") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ cancelled: true }));
        return;
      }
      openSse(res);
      frame(res, "a1", NORMAL_EVENTS[0]);
      req.on("close", () => {
        if (!res.writableEnded) res.end();
      });
    });
    try {
      const controller = new AbortController();
      let aborted = false;
      const promise = withEnv(
        {
          BIOMNI_A1_KERNEL: "upstream",
          BIOMNI_A1_KERNEL_URL: fake.url,
          BIOMNI_A1_KERNEL_TOKEN: "k".repeat(32),
        },
        () => runStrictA1Turn({
          query: "cancel me",
          conversationId: "conv_cancel",
          history: [],
          context: {},
          signal: controller.signal,
          onEvent: () => {
            if (!aborted) {
              aborted = true;
              controller.abort();
            }
          },
        }),
      );
      await assert.rejects(promise, (error: unknown) => {
        assert.equal((error as Error).name, "AbortError");
        return true;
      });
      await waitFor(() => fake.records.some((record) => record.method === "DELETE"));
    } finally {
      await fake.close();
    }
  });

  it("maps a client deadline to a retryable a1_kernel_timeout and DELETEs", async () => {
    const fake = await startFakeKernel((_req, res, record) => {
      if (record.method === "DELETE") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ cancelled: true }));
        return;
      }
      openSse(res);
      frame(res, "a1", NORMAL_EVENTS[0]);
      // Deliberately never send done.
    });
    try {
      const promise = withEnv(
        {
          BIOMNI_A1_KERNEL: "upstream",
          BIOMNI_A1_KERNEL_URL: fake.url,
          BIOMNI_A1_KERNEL_TOKEN: "k".repeat(32),
          BIOMNI_A1_KERNEL_TIMEOUT_MS: "100",
        },
        () => runStrictA1Turn({
          query: "timeout me",
          conversationId: "conv_timeout",
          history: [],
          context: {},
        }),
      );
      await assert.rejects(promise, (error: unknown) => {
        assert.ok(error instanceof KernelA1Error);
        assert.equal(error.code, "a1_kernel_timeout");
        assert.equal(error.aborted, true);
        return true;
      });
      await waitFor(() => fake.records.some((record) => record.method === "DELETE"));
    } finally {
      await fake.close();
    }
  });

  it("surfaces a server error frame with its code and retryability", async () => {
    const fake = await startFakeKernel((_req, res) => {
      openSse(res);
      frame(res, "a1", NORMAL_EVENTS[0]);
      frame(res, "error", { code: "turn_timeout", message: "server deadline", retryable: true });
      res.end();
    });
    try {
      const promise = withEnv(
        {
          BIOMNI_A1_KERNEL: "upstream",
          BIOMNI_A1_KERNEL_URL: fake.url,
          BIOMNI_A1_KERNEL_TOKEN: "k".repeat(32),
        },
        () => runStrictA1Turn({
          query: "server timeout",
          conversationId: "conv_server_timeout",
          history: [],
          context: {},
        }),
      );
      await assert.rejects(promise, (error: unknown) => {
        assert.ok(error instanceof KernelA1Error);
        assert.equal(error.code, "turn_timeout");
        assert.equal(error.retryable, true);
        return true;
      });
    } finally {
      await fake.close();
    }
  });

  it("rejects a stream that ends before done", async () => {
    const fake = await startFakeKernel((_req, res) => {
      openSse(res);
      frame(res, "a1", NORMAL_EVENTS[0]);
      res.end();
    });
    try {
      const promise = withEnv(
        {
          BIOMNI_A1_KERNEL: "upstream",
          BIOMNI_A1_KERNEL_URL: fake.url,
          BIOMNI_A1_KERNEL_TOKEN: "k".repeat(32),
        },
        () => runStrictA1Turn({
          query: "incomplete",
          conversationId: "conv_incomplete",
          history: [],
          context: {},
        }),
      );
      await assert.rejects(promise, (error: unknown) => {
        assert.ok(error instanceof KernelA1Error);
        assert.equal(error.code, "a1_kernel_stream_incomplete");
        return true;
      });
    } finally {
      await fake.close();
    }
  });
});

describe("A5-b kernel input staging", () => {
  it("uploads chunked input with sequential offsets and the full-file digest", async () => {
    const fake = await startFakeKernel((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ complete: true }));
    });
    try {
      const config = { baseUrl: fake.url, token: "k".repeat(32), timeoutMs: 5_000 };
      const bytes = Buffer.alloc(1024 * 1024 + 7, 7);
      await uploadKernelInputBytes(config, "conv_chunk", "big.csv", bytes, { chunkBytes: 512 * 1024 });

      const inputs = fake.records.filter(
        (record) => record.method === "POST" && record.url.startsWith("/v1/chat/a1/kernel/input"),
      );
      assert.equal(inputs.length, 3);
      assert.equal(inputs[0].body.conversationId, "conv_chunk");
      assert.equal(inputs[0].body.name, "big.csv");
      assert.equal(inputs[0].body.offset, 0);
      assert.equal(inputs[0].body.complete, false);
      assert.equal(inputs[1].body.offset, 512 * 1024);
      assert.equal(inputs[1].body.complete, false);
      assert.equal(inputs[2].body.offset, 1024 * 1024);
      assert.equal(inputs[2].body.complete, true);
      const digest = createHash("sha256").update(bytes).digest("hex");
      assert.equal(inputs[0].body.sha256, digest);
      assert.equal(inputs[2].body.sha256, digest);
      const reassembled = Buffer.concat(inputs.map((record) => Buffer.from(record.body.data, "base64")));
      assert.equal(reassembled.equals(bytes), true);
    } finally {
      await fake.close();
    }
  });

  it("refuses a non-kernel-conversation id and files above the 64 MiB cap before uploading", async () => {
    const config = { baseUrl: "http://127.0.0.1:1", token: "k".repeat(32), timeoutMs: 1_000 };
    await assert.rejects(
      () => uploadKernelInputBytes(config, "conv_chunk", "../escape.csv", Buffer.from("x")),
      /a1_kernel_input_name_invalid/,
    );
    await assert.rejects(
      () => uploadKernelInputBytes(config, "conv_chunk", "big.csv", Buffer.alloc(64 * 1024 * 1024 + 1)),
      /a1_kernel_input_too_large/,
    );
  });

  it("uses one rule for the shared input-size env", () => {
    const env = (value: string | undefined) => ({ BIOMNI_A1_KERNEL_INPUT_MAX_BYTES: value }) as NodeJS.ProcessEnv;
    assert.equal(kernelInputMaxBytes(env(undefined)), 64 * 1024 * 1024);
    for (const raw of ["", "0", "-5", "abc", "1e3", "1.5", "0x100", "  ", "64MiB"]) {
      assert.equal(kernelInputMaxBytes(env(raw)), 64 * 1024 * 1024, raw);
    }
    assert.equal(kernelInputMaxBytes(env("4194304")), 4 * 1024 * 1024);
    assert.equal(kernelInputMaxBytes(env(String(64 * 1024 * 1024 + 1))), 64 * 1024 * 1024);
  });

  it("skips only the file whose upload failed instead of dropping the turn", async () => {
    const bytes = Buffer.from("a,b\n1,2\n");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    let calls = 0;
    const okFetch = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ complete: true }), { status: 200 });
    }) as unknown as typeof fetch;
    const failFetch = (async () => {
      calls += 1;
      return new Response("nope", { status: 500 });
    }) as unknown as typeof fetch;
    const config = { baseUrl: "http://127.0.0.1:1", token: "k".repeat(32), timeoutMs: 1_000 };

    const ok = await stageOneKernelInput(
      config,
      "conv_p1",
      { name: "ok.csv", size: bytes.byteLength, sha256 },
      async () => bytes,
      { fetchImpl: okFetch },
    );
    assert.deepEqual(ok, { status: "staged", name: "ok.csv" });
    const failed = await stageOneKernelInput(
      config,
      "conv_p1",
      { name: "bad.csv", size: bytes.byteLength, sha256 },
      async () => bytes,
      { fetchImpl: failFetch },
    );
    assert.deepEqual(failed, { status: "skipped", reason: "upload_failed" });
    assert.equal(calls, 2);
  });

  it("reports unreadable, mismatched and unnameable inputs instead of throwing", async () => {
    const bytes = Buffer.from("x");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const config = { baseUrl: "http://127.0.0.1:1", token: "k".repeat(32), timeoutMs: 1_000 };
    const never = (async () => {
      throw new Error("should not upload");
    }) as unknown as typeof fetch;
    assert.deepEqual(
      await stageOneKernelInput(
        config,
        "conv_p1",
        { name: "gone.csv", size: 1, sha256 },
        async () => {
          throw new Error("ENOENT");
        },
        { fetchImpl: never },
      ),
      { status: "skipped", reason: "upload_failed" },
    );
    assert.deepEqual(
      await stageOneKernelInput(
        config,
        "conv_p1",
        { name: "stale.csv", size: 1, sha256: "0".repeat(64) },
        async () => bytes,
        { fetchImpl: never },
      ),
      { status: "skipped", reason: "verify_failed" },
    );
    assert.deepEqual(
      await stageOneKernelInput(
        config,
        "conv_p1",
        { name: ".hidden", size: 1, sha256 },
        async () => bytes,
        { fetchImpl: never },
      ),
      { status: "skipped", reason: "invalid_name" },
    );
  });

  it("tells the user when a transfer failed", () => {
    const notice = formatSkippedKernelInputNotice(
      [{ name: "bad.csv", size: 2048, reason: "upload_failed" }],
      64 * 1024 * 1024,
    );
    assert.match(notice, /bad\.csv：传输失败，未载入执行环境/);
    assert.match(notice, /可重试/);
    assert.doesNotMatch(notice, /文件过大/);
  });
});
