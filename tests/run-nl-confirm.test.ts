/**
 * The spoken confirmation flow is retired (S5 of 5).
 *
 * This suite used to prove that 「确认计划」/「开始执行」 approved a drafted run and
 * froze its budget. Upstream biomni has no such step — the request that states a
 * goal is the request that runs it — so the modules that implemented it are gone:
 *
 *   - `run-utterance.ts`     classified the verb out of the user's text;
 *   - `chat-autostart.ts`    approved the newest card and pre-froze its budget;
 *   - `approval-dispatch.ts` drove the run to `queued` behind the user's back.
 *
 * A chat turn that quietly approved its own plan is the exact failure this guards:
 * a clarification turn answered itself, approved the plan and skipped the A1
 * kernel, which left the result area permanently empty. The assertions below
 * therefore fail if any of the three files, or the chat-side `autoStart` plumbing
 * that fed them, comes back. The only survivor is the reply scrubber, which is
 * still required and is exercised directly.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  UNCOMMITTED_RUN_FALLBACK,
  replyClaimsUncommittedRun,
  scrubUncommittedRunClaims,
} from "../src/lib/agent/reply-claims";

const RETIRED_MODULES = [
  "src/lib/agent/run-utterance.ts",
  "src/lib/agent/chat-autostart.ts",
  "src/lib/agent/runtime/approval-dispatch.ts",
];

const RETIRED_SYMBOLS = [
  "applyRunUtterance",
  "classifyRunUtterance",
  "isRunConfirmUtterance",
  "isRunStartUtterance",
  "startChatRun",
  "approveRunAndQueue",
  "RUN_UTTERANCE_COPY",
];

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = `${dir}/${entry}`;
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx|mjs)$/.test(entry)) out.push(full);
  }
  return out;
}

/** Strip comments so retirement notes do not read as live references. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

describe("the spoken confirmation flow stays retired", () => {
  it("ships none of the three modules", () => {
    for (const rel of RETIRED_MODULES) {
      assert.equal(
        existsSync(fileURLToPath(new URL(`../${rel}`, import.meta.url))),
        false,
        `${rel} must not exist`,
      );
    }
  });

  it("has no source file referring to a retired symbol", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(fileURLToPath(new URL("../src/", import.meta.url)))) {
      const body = code(readFileSync(file, "utf8"));
      for (const symbol of RETIRED_SYMBOLS) {
        if (body.includes(symbol)) offenders.push(`${file}: ${symbol}`);
      }
    }
    assert.deepEqual(offenders, [], "retired symbols are still referenced");
  });

  it("keeps the chat turn out of the approval plumbing", () => {
    const engine = readFileSync(new URL("../src/lib/agent/engine.ts", import.meta.url), "utf8");
    const chatRoute = readFileSync(new URL("../src/app/api/chat/route.ts", import.meta.url), "utf8");
    const streamRoute = readFileSync(new URL("../src/app/api/chat/stream/route.ts", import.meta.url), "utf8");
    // The turn never carries an "approve this for me" switch.
    for (const [name, text] of [["engine", engine], ["/api/chat", chatRoute], ["/api/chat/stream", streamRoute]] as const) {
      assert.doesNotMatch(code(text), /\bautoStart\b/, `${name} still threads autoStart`);
    }
    // The scrubber is the one piece that must survive, and it must run.
    assert.match(engine, /scrubUncommittedRunClaims\(reply\)/);
    assert.match(engine, /reply-claims/);
    // The prompt still forbids claiming a queue that no longer exists.
    assert.match(engine, /不得说「计划已确认并进入执行队列」或「正在提交分析网关」/);
  });
});

describe("the run-level approval surface stays retired", () => {
  const RETIRED_PATHS = [
    "src/app/api/runs/route.ts",
    "src/app/api/agent-runs/[id]/plans",
    "src/lib/agent/plan-approval.ts",
    "src/lib/agent/plan-metadata.ts",
    "src/lib/agent/runtime/run-card.ts",
    "src/lib/runs/unified.ts",
    "src/lib/agent/runtime-client.ts",
  ];

  it("ships no second submission or approval endpoint", () => {
    for (const rel of RETIRED_PATHS) {
      assert.equal(
        existsSync(fileURLToPath(new URL(`../${rel}`, import.meta.url))),
        false,
        `${rel} must not exist`,
      );
    }
  });

  it("keeps the one POST /api/agent-runs as the submission that also dispatches", () => {
    const route = readFileSync(new URL("../src/app/api/agent-runs/route.ts", import.meta.url), "utf8");
    assert.match(code(route), /submitRunRequest/, "POST /api/agent-runs must forward to the one-shot submission");
    const submit = readFileSync(new URL("../src/lib/agent/runtime/submit-and-dispatch.ts", import.meta.url), "utf8");
    assert.match(code(submit), /dispatchSealedRun\(/, "submission must dispatch inside the same request");
    // A snapshot flag that only said "this still needs a click" has no meaning
    // once dispatch happens in the submitting request; it must not come back.
    const seal = readFileSync(new URL("../src/lib/agent/runtime/submit-run.ts", import.meta.url), "utf8");
    assert.doesNotMatch(code(seal), /requiresExplicitApproval/, "the seal must not record a pending approval");
  });

  it("has no source file auto-approving a sealed revision", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(fileURLToPath(new URL("../src/", import.meta.url)))) {
      const body = code(readFileSync(file, "utf8"));
      if (/\bautoApprovable\b/.test(body)) offenders.push(`${file}: autoApprovable`);
    }
    assert.deepEqual(offenders, [], "auto-approval markers are still referenced");
  });
});

describe("queue claims the turn never earned", () => {
  it("strips a queue claim out of an otherwise useful reply", () => {
    const mixed = scrubUncommittedRunClaims("好的。计划已确认并进入执行队列。请稍后查看。");
    assert.equal(mixed, "好的。请稍后查看。");
    assert.equal(replyClaimsUncommittedRun(mixed), false);
  });

  it("falls back when the reply had nothing else to say", () => {
    assert.equal(scrubUncommittedRunClaims("正在提交分析网关"), UNCOMMITTED_RUN_FALLBACK);
    assert.equal(replyClaimsUncommittedRun(UNCOMMITTED_RUN_FALLBACK), false);
  });

  it("leaves honest replies untouched", () => {
    for (const reply of [
      "验证 MAE 为 0，已导出 benchmark10.csv。",
      "这次没有拿到 A1 内核回传的真实输出，我不会在结果产出之前声称任务已经开始。",
      "",
    ]) {
      assert.equal(scrubUncommittedRunClaims(reply), reply);
      assert.equal(replyClaimsUncommittedRun(reply), false);
    }
  });
});
