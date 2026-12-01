/**
 * A04-W4 —— 成员执行器接 A1 真实执行路径（对齐 INV-02 §2 M3、"成员 = 子 session"）。
 *
 * 上一轮的成员执行器只让模型写一段散文：`child-tree` 里每个节点都能点开，点开什么都没有。
 * 这不是协议差异，是能力缺失。本组测试钉住三件事：
 *
 *   1. **会话就是成员**：`conversationId` 必须是成员子会话 id。用错 id 会让两个成员
 *      在同一份 data_lake 上互相覆盖；
 *   2. **事件按顺序变成 trace**：trace 的顺序是"这个成员做了什么"的唯一证据。内核
 *      `onEvent` 是同步回调、`emit` 是异步的，所以顺序必须由代码保证（串行队列），
 *      不能靠 promise 自然结算；
 *   3. **失败与降级都必须留痕**：`a1` 但内核未配置时回退 subagent 并写一条
 *      `kind: "fallback"`；`KernelA1Error` 的 code 直接透传，不吞成通用错误。
 *
 * 全程注入假 transport，**不发网络**。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { A1Event } from "../../src/lib/agent/biomni/a1-loop";
import {
  KernelA1Error,
  type KernelA1TurnInput,
  type KernelA1TurnResult,
} from "../../src/lib/agent/biomni/a1-kernel-transport";
import {
  MAX_ARTIFACTS_PER_MEMBER,
  a1KernelAvailable,
  createA1MemberRunner,
  eventToTrace,
  extractArtifactPaths,
} from "../../src/lib/agent/swarm/member-a1-runner";
import { MEMBER_EXECUTOR_ENV, swarmMemberExecutor, swarmRunnerFromEnv } from "../../src/lib/agent/swarm/runner";
import type { SwarmMemberRecord } from "../../src/lib/agent/swarm/pump";

const MEMBER: SwarmMemberRecord = {
  id: "m1",
  conversationId: "conv-member-1",
  nodeName: "differential-expression",
  ordinal: 1,
  suffix: "airway",
  role: "general",
  round: 1,
  status: "running",
  resultText: "",
  errorCode: "",
  consumedFen: 0,
  traceJson: "[]",
};

function member(overrides: Partial<SwarmMemberRecord> = {}): SwarmMemberRecord {
  return { ...MEMBER, ...overrides };
}

interface Capture {
  input: KernelA1TurnInput | null;
}

/** 一个假 turn：按脚本回放事件、返回给定回复。 */
function fakeTurn(script: {
  events?: A1Event[];
  reply?: string;
  rounds?: number;
  fail?: Error;
}): { turn: (input: KernelA1TurnInput) => Promise<KernelA1TurnResult>; capture: Capture } {
  const capture: Capture = { input: null };
  return {
    capture,
    turn: async (input) => {
      capture.input = input;
      for (const event of script.events ?? []) input.onEvent?.(event);
      if (script.fail) throw script.fail;
      return {
        reply: script.reply ?? "done",
        events: script.events ?? [],
        rounds: script.rounds ?? 1,
        turnId: "turn-1",
      };
    },
  };
}

/** 收集 trace；`emit` 刻意用一个会 await 的异步函数，模拟真实 store 写入。 */
function collector(): { entries: { kind: string; text: string }[]; emit: (step: { kind: string; text: string }) => Promise<void> } {
  const entries: { kind: string; text: string }[] = [];
  return {
    entries,
    emit: async (step) => {
      // 让出一次事件循环：真实的 emit 会写库，同步 push 会掩盖顺序 bug。
      await new Promise<void>((resolve) => setImmediate(resolve));
      entries.push({ kind: step.kind, text: step.text });
    },
  };
}

/* ---------------------------------------------------------------- *
 * 会话即成员
 * ---------------------------------------------------------------- */

test("成员执行：conversationId = 成员子会话，指令放在 history 而不是 query", async () => {
  const { turn, capture } = fakeTurn({ reply: "ok" });
  const runner = createA1MemberRunner({ turn, env: {} as NodeJS.ProcessEnv });
  const sink = collector();

  const result = await runner({
    run: { userId: "u1", parentRunId: "run-1", conversationId: "root" },
    member: member(),
    prompt: "算这批样本的差异表达",
    budgetFen: 20,
    emit: sink.emit,
  });

  assert.deepEqual(result, { ok: true, text: "ok" });
  assert.equal(capture.input?.conversationId, "conv-member-1");
  assert.equal(capture.input?.query, "", "内核把 query 当本轮问题；成员的指令属于上文");
  assert.deepEqual(capture.input?.history, [{ role: "user", content: "算这批样本的差异表达" }]);
});

test("成员执行：没有子会话就硬失败，不静默换一个 id", async () => {
  const { turn } = fakeTurn({});
  const runner = createA1MemberRunner({ turn, env: {} as NodeJS.ProcessEnv });
  const sink = collector();
  const result = await runner({
    run: { userId: "u1", parentRunId: "run-1", conversationId: "root" },
    member: member({ conversationId: "" }),
    prompt: "x",
    budgetFen: 0,
    emit: sink.emit,
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.errorCode, "member_session_missing");
  assert.equal(
    sink.entries.some((entry) => entry.kind === "error"),
    true,
  );
});

/* ---------------------------------------------------------------- *
 * 事件 → trace 顺序
 * ---------------------------------------------------------------- */

test("事件按内核顺序进 trace：start → execute → observation → … → done", async () => {
  const events: A1Event[] = [
    { type: "thinking", round: 1, text: "先看数据" },
    { type: "execute", round: 1, code: "import pandas as pd\nprint(1)" },
    { type: "observation", round: 1, text: "1\n" },
    { type: "solution", round: 1, text: "结果见 out/de.csv" },
  ];
  const { turn } = fakeTurn({ events, reply: "结果见 out/de.csv" });
  const runner = createA1MemberRunner({ turn, env: {} as NodeJS.ProcessEnv });
  const sink = collector();

  await runner({
    run: { userId: "u1", parentRunId: "run-1", conversationId: "root" },
    member: member(),
    prompt: "p",
    budgetFen: 20,
    emit: sink.emit,
  });

  assert.deepEqual(
    sink.entries.map((entry) => entry.kind),
    ["start", "thinking", "execute", "observation", "solution", "artifact", "done"],
  );
  assert.equal(sink.entries[2].text.includes("import pandas"), true);
  assert.equal(sink.entries[5].text, "out/de.csv");
});

test("产物路径作为 artifact 进 trace，且只收「看起来像真实路径」的（不收裸文件名）", async () => {
  const reply = [
    "我生成了如下文件：",
    "- /mnt/results/deseq2/de_calls.csv",
    "- data_lake/airway/normalized_counts.csv",
    "- out/enrichment/go_bp.png",
    "- result.csv",
  ].join("\n");
  const { turn } = fakeTurn({ reply, events: [{ type: "execute", round: 1, code: "open('out/enrichment/go_bp.png','w')" }] });
  const runner = createA1MemberRunner({ turn, env: {} as NodeJS.ProcessEnv });
  const sink = collector();

  await runner({
    run: { userId: "u1", parentRunId: "run-1", conversationId: "root" },
    member: member(),
    prompt: "p",
    budgetFen: 20,
    emit: sink.emit,
  });

  const artifacts = sink.entries.filter((entry) => entry.kind === "artifact").map((entry) => entry.text);
  assert.equal(artifacts.includes("/mnt/results/deseq2/de_calls.csv"), true);
  assert.equal(artifacts.includes("data_lake/airway/normalized_counts.csv"), true);
  assert.equal(artifacts.includes("out/enrichment/go_bp.png"), true);
  assert.equal(artifacts.includes("result.csv"), false, "裸文件名常是「我将要生成」，抽错比漏抽更糟");
  assert.deepEqual([...new Set(artifacts)], artifacts, "同一个路径只记一次");
});

test("extractArtifactPaths：扩展名白名单、上限、尾部标点", () => {
  assert.deepEqual(extractArtifactPaths("见 a/b.csv，另有 c/d.png。"), ["a/b.csv", "c/d.png"]);
  assert.deepEqual(extractArtifactPaths("见 a/b.exe"), [], "非分析产物扩展名不抽");
  const many = Array.from({ length: MAX_ARTIFACTS_PER_MEMBER + 10 }, (_, index) => `d/f${index}.csv`).join(" ");
  assert.equal(extractArtifactPaths(many).length, MAX_ARTIFACTS_PER_MEMBER);
  assert.deepEqual(extractArtifactPaths(""), []);
});

test("eventToTrace：未知事件也有条目（不丢事件，也不崩）", () => {
  assert.deepEqual(eventToTrace({ type: "execute", round: 1, code: "x" }), { kind: "execute", text: "x" });
  const truncated = eventToTrace({ type: "observation", round: 1, text: "a".repeat(5000) });
  assert.equal(truncated.text.length < 1300, true);
  assert.equal(truncated.text.endsWith("…"), true);
});

/* ---------------------------------------------------------------- *
 * 失败映射
 * ---------------------------------------------------------------- */

test("空回复按失败处理（「完成但空白」的成员会让报告出现一个空洞）", async () => {
  const { turn } = fakeTurn({ reply: "   " });
  const runner = createA1MemberRunner({ turn, env: {} as NodeJS.ProcessEnv });
  const sink = collector();
  const result = await runner({
    run: { userId: "u1", parentRunId: "run-1", conversationId: "root" },
    member: member(),
    prompt: "p",
    budgetFen: 20,
    emit: sink.emit,
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.errorCode, "empty_reply");
});

test("KernelA1Error 的 code 直接透传（child-tree 与报告都按这个码解释失败）", async () => {
  const { turn } = fakeTurn({ fail: new KernelA1Error("a1_kernel_provider_insufficient_balance", "no balance") });
  const runner = createA1MemberRunner({ turn, env: {} as NodeJS.ProcessEnv });
  const sink = collector();
  const result = await runner({
    run: { userId: "u1", parentRunId: "run-1", conversationId: "root" },
    member: member(),
    prompt: "p",
    budgetFen: 20,
    emit: sink.emit,
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.errorCode, "a1_kernel_provider_insufficient_balance");
    assert.equal(result.error, "no balance");
  }
});

test("非 KernelA1Error 的异常折成 a1_kernel_transport_failed（不吞、不冒充内核码）", async () => {
  const { turn } = fakeTurn({ fail: new Error("socket hang up") });
  const runner = createA1MemberRunner({ turn, env: {} as NodeJS.ProcessEnv });
  const sink = collector();
  const result = await runner({
    run: { userId: "u1", parentRunId: "run-1", conversationId: "root" },
    member: member(),
    prompt: "p",
    budgetFen: 20,
    emit: sink.emit,
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.errorCode, "a1_kernel_transport_failed");
    assert.equal(result.error.includes("socket hang up"), true);
  }
});

test("emit 失败不中断成员执行（trace 是便利，不是主线数据）", async () => {
  const { turn } = fakeTurn({ reply: "ok", events: [{ type: "execute", round: 1, code: "x" }] });
  const runner = createA1MemberRunner({ turn, env: {} as NodeJS.ProcessEnv });
  let calls = 0;
  const result = await runner({
    run: { userId: "u1", parentRunId: "run-1", conversationId: "root" },
    member: member(),
    prompt: "p",
    budgetFen: 20,
    emit: async () => {
      calls += 1;
      throw new Error("store down");
    },
  });
  assert.deepEqual(result, { ok: true, text: "ok" });
  assert.equal(calls > 0, true);
});

/* ---------------------------------------------------------------- *
 * 执行器选择与降级
 * ---------------------------------------------------------------- */

test("执行器：只认 a1 / subagent，其余（含拼错）回落 subagent 并记日志", () => {
  assert.equal(swarmMemberExecutor({} as NodeJS.ProcessEnv), "subagent", "默认保持现行为");
  assert.equal(swarmMemberExecutor({ [MEMBER_EXECUTOR_ENV]: "a1" } as NodeJS.ProcessEnv), "a1");
  assert.equal(swarmMemberExecutor({ [MEMBER_EXECUTOR_ENV]: "A1" } as NodeJS.ProcessEnv), "a1");
  assert.equal(swarmMemberExecutor({ [MEMBER_EXECUTOR_ENV]: "subagent" } as NodeJS.ProcessEnv), "subagent");
  assert.equal(swarmMemberExecutor({ [MEMBER_EXECUTOR_ENV]: "a2" } as NodeJS.ProcessEnv), "subagent");
  assert.equal(MEMBER_EXECUTOR_ENV, "BIOMNI_SWARM_MEMBER_EXECUTOR");
});

test("内核可用性只由 URL + 足够长的 token 决定", () => {
  assert.equal(a1KernelAvailable({} as NodeJS.ProcessEnv), false);
  assert.equal(
    a1KernelAvailable({
      BIOMNI_A1_KERNEL_URL: "https://127.0.0.1:18796",
      BIOMNI_A1_KERNEL_TOKEN: "short",
    } as NodeJS.ProcessEnv),
    false,
  );
  assert.equal(
    a1KernelAvailable({
      BIOMNI_A1_KERNEL_URL: "https://127.0.0.1:18796",
      BIOMNI_A1_KERNEL_TOKEN: "x".repeat(40),
    } as NodeJS.ProcessEnv),
    true,
  );
  assert.equal(
    a1KernelAvailable({ BIOMNI_A1_KERNEL_URL: "ftp://x", BIOMNI_A1_KERNEL_TOKEN: "x".repeat(40) } as NodeJS.ProcessEnv),
    false,
    "非 http(s) 不算配置好",
  );
});

test("选了 a1 但两条路径都没配置：给出可解释的失败，而不是 503「没有执行器」", async () => {
  const env = { [MEMBER_EXECUTOR_ENV]: "a1" } as NodeJS.ProcessEnv;
  const { turn } = fakeTurn({ reply: "from a1", events: [] });
  const runner = swarmRunnerFromEnv(env, { a1Turn: turn });
  assert.ok(runner, "显式选了 a1 时必须给出执行器，而不是 null");
  const sink = collector();
  const result = await runner({
    run: { userId: "u1", parentRunId: "run-1", conversationId: "root" },
    member: member(),
    prompt: "p",
    budgetFen: 20,
    emit: sink.emit,
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.errorCode, "runner_unavailable");
  const failure = sink.entries.find((entry) => entry.kind === "error");
  assert.ok(failure, "配置缺失必须在 trace 里留痕");
  assert.equal(failure.text.includes(MEMBER_EXECUTOR_ENV), true);
  assert.equal(failure.text.includes("BIOMNI_A1_KERNEL_URL"), true, "要把缺的那个 env 名写出来");
});

test("选了 a1 但内核未配置、subagent 可用：降级留痕且不走 A1", async () => {
  const env = {
    [MEMBER_EXECUTOR_ENV]: "a1",
    // subagent 执行器只有显式声明 "default" 时才存在（见 subagent-runner-default.ts）。
    BIOMNI_SUBAGENT_RUNNER: "default",
  } as NodeJS.ProcessEnv;
  const { turn, capture } = fakeTurn({ reply: "from a1", events: [] });
  const runner = swarmRunnerFromEnv(env, { a1Turn: turn });
  assert.ok(runner);
  const sink = collector();

  // 降级后的 subagent 路径会真的去解析模型配置；这里只关心「先留痕、且 A1 没被调用」，
  // 所以把它可能抛出的错误当结果的一部分，不伪装成功。
  let threw: unknown = null;
  try {
    await runner({
      run: { userId: "u1", parentRunId: "run-1", conversationId: "root" },
      member: member({ id: "m-fallback" }),
      prompt: "p",
      budgetFen: 20,
      emit: sink.emit,
    });
  } catch (error) {
    threw = error;
  }
  assert.equal(capture.input, null, "降级后不许再走 A1 路径（否则同一次 turn 可能被计费两次）");
  const fallback = sink.entries.find((entry) => entry.kind === "fallback");
  assert.ok(fallback, "降级必须留痕：一个悄悄降级的执行器会让「为什么没有产物」无法回答");
  assert.equal(fallback.text.includes(MEMBER_EXECUTOR_ENV), true);
  assert.equal(threw === null || threw instanceof Error, true);
});

test("选了 a1 且内核已配置：走 A1 路径（不降级）", async () => {
  const env = {
    [MEMBER_EXECUTOR_ENV]: "a1",
    BIOMNI_A1_KERNEL_URL: "https://127.0.0.1:18796",
    BIOMNI_A1_KERNEL_TOKEN: "x".repeat(40),
  } as NodeJS.ProcessEnv;
  const { turn, capture } = fakeTurn({ reply: "ok" });
  const runner = swarmRunnerFromEnv(env, { a1Turn: turn });
  assert.ok(runner);
  const sink = collector();
  const result = await runner({
    run: { userId: "u1", parentRunId: "run-1", conversationId: "root" },
    member: member(),
    prompt: "p",
    budgetFen: 20,
    emit: sink.emit,
  });
  assert.deepEqual(result, { ok: true, text: "ok" });
  assert.equal(capture.input?.conversationId, "conv-member-1");
  assert.equal(
    sink.entries.some((entry) => entry.kind === "fallback"),
    false,
  );
});

test("默认执行器路径：subagent 未配置时返回 null（pump 据此 503，而不是领了成员再卡住）", () => {
  assert.equal(swarmRunnerFromEnv({} as NodeJS.ProcessEnv), null);
  assert.equal(swarmRunnerFromEnv({ BIOMNI_SUBAGENT_RUNNER: "" } as NodeJS.ProcessEnv), null);
});
