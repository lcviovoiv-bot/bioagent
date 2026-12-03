/**
 * Swarm 开关闸门的**一致性回归锁**。
 *
 * 这道闸曾经有两份实现：`src/components/swarm/swarm-toggle.tsx` 和
 * `src/components/workbench/ComposerRunOptionsMenu.tsx` 各自内联一套状态机。
 * 现在两边都收敛到 `src/lib/agent/swarm/gate-client.ts`，本用例把四条最容易被
 * 改漂的语义钉死：
 *
 *   1. 免费档点击**不翻转**状态，只发 `swarm_mode` 埋点并请求升级；
 *   2. `swarmTask === true` 时开关锁死、点了什么都不发生；
 *   3. 企业部署（`enterpriseDeployment === true`）不受免费档闸门影响；
 *   4. 全仓只有一个 `readSwarmModeTried` 调用点（防止再分叉出第二套首曝逻辑）。
 *
 * 判定已抽成纯函数，所以这里直接测 `resolveSwarmActivation` / `resolveSwarmGate`，
 * 不需要渲染 client component。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { resolveSwarmActivation, resolveSwarmGate } from "../src/lib/agent/swarm/gate-client";

function rel(file: string): string {
  return path.relative(process.cwd(), file).split(path.sep).join("/");
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(full)) out.push(full);
  }
  return out;
}

describe("swarm 闸门：免费档点击不翻转，只发埋点并请求升级", () => {
  it("免费档（非企业）点击返回 blocked，状态不变，track/upgrade 都是 swarm_mode", () => {
    const state = resolveSwarmGate({
      swarm: false,
      pricingTier: "free",
      enterpriseDeployment: false,
    });
    assert.equal(state.enabled, false);
    assert.equal(state.gatedByPlan, true);
    assert.equal(state.canUse, false);
    assert.equal(state.needsUnlock, true);

    const activation = resolveSwarmActivation({
      swarm: false,
      pricingTier: "free",
      enterpriseDeployment: false,
    });
    assert.equal(activation.kind, "blocked", "免费档不能翻转开关");
    assert.equal(activation.next, null, "next=null 表示状态保持不变");
    assert.equal(activation.track, "swarm_mode", "必须发 swarm_mode 埋点");
    assert.equal(activation.upgradeEntryPoint, "swarm_mode", "升级弹窗入口固定为 swarm_mode");
  });

  it("免费档但开关已经开着时仍能关掉（不能把用户困在花钱模式里）", () => {
    const activation = resolveSwarmActivation({
      swarm: true,
      pricingTier: "free",
      enterpriseDeployment: false,
    });
    assert.equal(activation.kind, "toggle");
    assert.equal(activation.next, false);
    assert.equal(activation.track, null);
  });
});

describe("swarm 闸门：swarmTask 锁死", () => {
  it("swarmTask=true 时点击返回 locked，不翻转、不发埋点", () => {
    const state = resolveSwarmGate({ swarm: true, swarmTask: true, pricingTier: "pro" });
    assert.equal(state.locked, true);
    assert.equal(state.enabled, true, "已在跑 swarm 时应显示为开");
    assert.equal(state.needsUnlock, false, "锁死不是需要解锁");

    const activation = resolveSwarmActivation({ swarm: true, swarmTask: true, pricingTier: "pro" });
    assert.equal(activation.kind, "locked");
    assert.equal(activation.next, null);
    assert.equal(activation.track, null);
    assert.equal(activation.upgradeEntryPoint, null);
  });

  it("swarmTask=true 即使受控值为 false 也显示为开", () => {
    assert.equal(resolveSwarmGate({ swarm: false, swarmTask: true }).enabled, true);
  });
});

describe("swarm 闸门：企业部署不受免费档约束", () => {
  it("enterpriseDeployment=true 时免费档照常翻转", () => {
    const state = resolveSwarmGate({
      swarm: false,
      pricingTier: "free",
      enterpriseDeployment: true,
    });
    assert.equal(state.gatedByPlan, false);
    assert.equal(state.canUse, true);

    const activation = resolveSwarmActivation({
      swarm: false,
      pricingTier: "free",
      enterpriseDeployment: true,
    });
    assert.equal(activation.kind, "toggle");
    assert.equal(activation.next, true);
    assert.equal(activation.track, null);
  });
});

describe("swarm 闸门：只保留唯一的首曝读取调用点", () => {
  it("src/components 与 src/lib/agent/swarm 下只有 gate-client.ts 调用 readSwarmModeTried", () => {
    const roots = [
      path.join(process.cwd(), "src/components"),
      path.join(process.cwd(), "src/lib/agent/swarm"),
    ];
    const prefFile = path.join(process.cwd(), "src/lib/agent/swarm/pref.ts");

    const callSites: string[] = [];
    for (const root of roots) {
      for (const file of walk(root)) {
        if (file === prefFile) continue; // 这里是定义，不是调用
        const src = readFileSync(file, "utf8");
        const matches = src.match(/\breadSwarmModeTried\s*\(/g);
        if (matches) callSites.push(`${rel(file)} x${matches.length}`);
      }
    }

    assert.deepEqual(
      callSites,
      ["src/lib/agent/swarm/gate-client.ts x1"],
      "首曝读取只能有一个调用点；组件里再内联一份就说明闸门又分叉了",
    );
  });

  it("两个组件都经由共享 hook，不再各自 import pref 的写入函数", () => {
    for (const rel of [
      "src/components/swarm/swarm-toggle.tsx",
      "src/components/workbench/ComposerRunOptionsMenu.tsx",
    ]) {
      const src = readFileSync(path.join(process.cwd(), rel), "utf8");
      assert.doesNotMatch(src, /from ["'][^"']*swarm\/pref["']/, `${rel} 不应再直接 import pref`);
      assert.doesNotMatch(src, /recordSwarmModeTried\s*\(/, `${rel} 不应再自己调用 recordSwarmModeTried`);
      assert.match(src, /useSwarmGate/, `${rel} 应复用共享闸门 hook`);
    }
  });
});
