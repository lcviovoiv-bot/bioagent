import assert from "node:assert/strict";
import test from "node:test";

import { planFolderMove, sseFrame, SSE_HEADERS, sseStream } from "../src/lib/file-download";

/**
 * SSE 三条路由（bulk-download / folders/move / results/copy-to-uploads）共用的
 * 时序。这些断言不碰 Next、不碰 Prisma，因此能在 `node --test` 里精确控制
 * 计时器 —— 「30 分钟空闲超时」不可能在集成测试里等出来。
 */

async function drain(stream: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let out = "";
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  return out;
}

/** 把 `event: x\ndata: {...}\n\n` 拆成 `[事件名, 载荷]`。 */
function parseFrames(raw: string): Array<[string, unknown]> {
  return raw
    .split("\n\n")
    .filter((block) => block.trim())
    .map((block) => {
      const name = /^event: (.*)$/m.exec(block)?.[1] ?? "";
      const data = /^data: (.*)$/m.exec(block)?.[1] ?? "";
      return [name, JSON.parse(data)] as [string, unknown];
    });
}

test("A06-SSE1: 帧格式是 `event:` + `data:` + 空行，载荷走 JSON", () => {
  const frame = new TextDecoder().decode(sseFrame("progress", { index: 1, name: "a.csv" }));
  assert.equal(frame, 'event: progress\ndata: {"index":1,"name":"a.csv"}\n\n');
  // 缺了末尾空行浏览器不会派发：这是最容易写错的一处，逐字节钉住。
  assert.ok(frame.endsWith("\n\n"));
});

test("A06-SSE2: 三个响应头一致 —— 不缓存、不转换、关掉反代缓冲", () => {
  assert.equal(SSE_HEADERS["Content-Type"], "text/event-stream; charset=utf-8");
  assert.match(SSE_HEADERS["Cache-Control"], /no-store/);
  // `no-transform` 少了会被某些反代 gzip，事件就到不了浏览器。
  assert.match(SSE_HEADERS["Cache-Control"], /no-transform/);
  assert.equal(SSE_HEADERS["X-Accel-Buffering"], "no");
});

test("A06-SSE3: 事件顺序 open → progress* → complete，结束后自动关流", async () => {
  const stream = sseStream({
    timeoutMs: 10_000,
    run: async (sse) => {
      sse.send("open", { job_id: "j1" });
      sse.send("progress", { index: 1, name: "a", total: 2 });
      sse.send("progress", { index: 2, name: "b", total: 2 });
      sse.send("complete", { files_count: 2 });
    },
  });
  const frames = parseFrames(await drain(stream));
  assert.deepEqual(frames.map(([name]) => name), ["open", "progress", "progress", "complete"]);
  assert.deepEqual(frames[3][1], { files_count: 2 });
});

test("A06-SSE4: 空闲超时先发 error: idle_timeout 再关流，且收尾钩子被调用", async () => {
  let timedOut = 0;
  const stream = sseStream({
    timeoutMs: 10,
    onTimeout: () => {
      timedOut += 1;
    },
    // 只发 open 就挂着：模拟打包卡住、连接还开着。
    run: async (sse) => {
      sse.send("open", { job_id: "j2" });
      await new Promise<void>((resolve) => setTimeout(resolve, 60));
      // 超时后流已关，这次 send 必须被静默丢掉（不能抛、也不能补一帧）。
      sse.send("progress", { index: 1 });
    },
  });
  const frames = parseFrames(await drain(stream));
  assert.deepEqual(frames.map(([name]) => name), ["open", "error"]);
  assert.deepEqual(frames[1][1], { error: "idle_timeout" });
  assert.equal(timedOut, 1, "onTimeout 只该跑一次");
});

test("A06-SSE5: 每次 send 都重置空闲计时器 —— 长作业不会被总时长砍掉", async () => {
  const stream = sseStream({
    timeoutMs: 40,
    run: async (sse) => {
      // 总时长 120ms 远超 40ms 的空闲窗口，但每 20ms 有一次心跳。
      for (let i = 0; i < 6; i += 1) {
        sse.send("progress", { index: i });
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
      }
      sse.send("complete", { files_count: 6 });
    },
  });
  const names = parseFrames(await drain(stream)).map(([name]) => name);
  assert.equal(names.includes("error"), false, "有心跳就不该判空闲超时");
  assert.equal(names.at(-1), "complete");
});

test("A06-SSE6: 目录搬家的目标路径 —— 保留内部层级、根行落 dest、原地跳过", () => {
  const steps = planFolderMove({
    sourceRoot: "u1/p1/out",
    destRoot: "u1/p2/in",
    rows: [
      { relPath: "u1/p1/out", kind: "folder" },
      { relPath: "u1/p1/out/a.csv", kind: "file" },
      { relPath: "u1/p1/out/deep/b.csv", kind: "file" },
    ],
  });
  assert.deepEqual(
    steps.map((step) => [step.from, step.to]),
    [
      ["u1/p1/out", "u1/p2/in"],
      ["u1/p1/out/a.csv", "u1/p2/in/a.csv"],
      ["u1/p1/out/deep/b.csv", "u1/p2/in/deep/b.csv"],
    ],
  );

  // 同位置 = 不动。上游静默略过，不报错。
  assert.deepEqual(planFolderMove({ sourceRoot: "u1/p/out", destRoot: "u1/p/out", rows: [{ relPath: "u1/p/out", kind: "folder" }] }), []);
});

test("A06-SSE7: 前缀漏网的行必须丢弃 —— `out` 不能搬走 `out2/x`", () => {
  const steps = planFolderMove({
    sourceRoot: "u1/p/out",
    destRoot: "u1/q/out",
    rows: [
      { relPath: "u1/p/out/a.csv", kind: "file" },
      // `startsWith("u1/p/out/")` 挡住了它，但 `startsWith("u1/p/out")` 挡不住；
      // 这条断言就是防止有人把判定退化成裸前缀。
      { relPath: "u1/p/out2/b.csv", kind: "file" },
      { relPath: "u1/p/other/c.csv", kind: "file" },
    ],
  });
  assert.deepEqual(steps.map((step) => step.from), ["u1/p/out/a.csv"]);
});

test("A06-SSE8: 反斜杠路径与尾斜杠归一，否则 Windows 客户端会算错目标", () => {
  const steps = planFolderMove({
    sourceRoot: "u1\\p1\\out\\",
    destRoot: "u1/p2/in/",
    rows: [{ relPath: "u1\\p1\\out\\deep\\a.csv", kind: "file" }],
  });
  assert.deepEqual(steps.map((step) => [step.from, step.to]), [["u1/p1/out/deep/a.csv", "u1/p2/in/deep/a.csv"]]);
});
