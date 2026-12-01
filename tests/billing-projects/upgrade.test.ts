/**
 * 升级引导入口（entryPoint）契约。
 *
 * 上游只有一个「为什么弹升级」的枚举，埋点与文案都从它派生（INV-02 §E1-9）。
 * 这里钉住三件事：
 *  · `swarm_mode` 的值与埋点事件名都与上游逐字一致；
 *  · 每个入口都能生成唯一的埋点事件名与带 `entry=` 的升级链接；
 *  · Swarm 闸门只对「免费 + 非企业部署 + 当前任务没在跑 swarm」三条件同时成立时开口。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  UPGRADE_COPY_KEYS,
  UPGRADE_ENTRY_POINTS,
  UpgradeEntryPointError,
  isUpgradeEntryPoint,
  shouldPromptSwarmUpgrade,
  upgradeCopyKeys,
  upgradeHref,
  upgradeIntent,
  upgradeTrackEvent,
} from "../../src/components/billing/upgrade-entry";

test("swarm_mode is a first-class entry point and keeps the upstream event name", () => {
  assert.ok(UPGRADE_ENTRY_POINTS.includes("swarm_mode"));
  assert.equal(upgradeTrackEvent("swarm_mode"), "swarm_mode", "INV-02 §E1-1 telemetry whitelist names this event verbatim");
  assert.equal(upgradeHref("swarm_mode"), "/upgrade?entry=swarm_mode");
  assert.equal(upgradeHref("swarm_mode", { cycle: "annual" }), "/upgrade?entry=swarm_mode&cycle=annual");
});

test("every entry point yields a unique event name and a copy-key triple", () => {
  const events = new Set<string>();
  for (const entryPoint of UPGRADE_ENTRY_POINTS) {
    const event = upgradeTrackEvent(entryPoint);
    assert.ok(!events.has(event), `duplicate event name for ${entryPoint}`);
    events.add(event);

    const intent = upgradeIntent(entryPoint);
    assert.equal(intent.entryPoint, entryPoint);
    assert.ok(intent.href.startsWith("/upgrade?entry="));

    const keys = upgradeCopyKeys(entryPoint);
    assert.ok(UPGRADE_COPY_KEYS[entryPoint]);
    assert.equal(keys.description, `${UPGRADE_COPY_KEYS[entryPoint]}Description`);
    assert.equal(keys.action, `${UPGRADE_COPY_KEYS[entryPoint]}Action`);
  }
  assert.equal(events.size, UPGRADE_ENTRY_POINTS.length);
});

test("unknown entry points are rejected instead of producing a dangling URL", () => {
  assert.equal(isUpgradeEntryPoint("swarm_mode"), true);
  assert.equal(isUpgradeEntryPoint("swarm-mode"), false);
  assert.equal(isUpgradeEntryPoint(undefined), false);
  assert.throws(() => upgradeHref("nope" as never), UpgradeEntryPointError);
  assert.throws(() => upgradeTrackEvent("nope" as never), UpgradeEntryPointError);
});

test("the free-tier swarm gate needs all three conditions", () => {
  assert.equal(shouldPromptSwarmUpgrade({ plan: "free", enterpriseDeployment: false, swarmTask: false }), true);
  assert.equal(shouldPromptSwarmUpgrade({ plan: "pro", enterpriseDeployment: false, swarmTask: false }), false);
  assert.equal(shouldPromptSwarmUpgrade({ plan: "team", enterpriseDeployment: false, swarmTask: false }), false);
  assert.equal(shouldPromptSwarmUpgrade({ plan: "free", enterpriseDeployment: true, swarmTask: false }), false);
  assert.equal(
    shouldPromptSwarmUpgrade({ plan: "free", enterpriseDeployment: false, swarmTask: true }),
    false,
    "a task already running a swarm locks the switch; it is not an upsell moment",
  );
});
