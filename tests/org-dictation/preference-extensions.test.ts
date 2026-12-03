import "./_env";

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  EXTENSION_KEYS,
  channelsForMasterSwitch,
  latchSwarmModeTried,
  masterSwitchFromChannels,
  readExtensionPatch,
} from "../../src/app/api/users/_lib/preference-extensions";
import { markSwarmModeTried, readSwarmModeTried } from "../../src/app/api/users/_lib/preference-extensions-store";

const ALL_ON = { inApp: true, email: true, product: true };
const ALL_OFF = { inApp: false, email: false, product: false };

test("总开关关掉 = 三渠道全关（关通知必须真的关得掉）", () => {
  assert.deepEqual(channelsForMasterSwitch(false, ALL_ON), ALL_OFF);
  assert.equal(masterSwitchFromChannels(channelsForMasterSwitch(false, ALL_ON)), false);
});

test("打开总开关尊重用户原来的邮件选择", () => {
  // 用户特意关掉了邮件，打开总开关不能把它偷偷打开。
  assert.deepEqual(channelsForMasterSwitch(true, { inApp: false, email: false, product: false }), {
    inApp: true,
    email: false,
    product: true,
  });
  assert.deepEqual(channelsForMasterSwitch(true, { inApp: false, email: true, product: false }), {
    inApp: true,
    email: true,
    product: true,
  });
});

test("任一渠道开着就算总开关开着（三渠道 → 主开关）", () => {
  assert.equal(masterSwitchFromChannels(ALL_OFF), false);
  assert.equal(masterSwitchFromChannels({ inApp: false, email: true, product: false }), true);
  assert.equal(masterSwitchFromChannels({ inApp: false, email: false, product: true }), true);
});

test("关→开→关 往返后，用户关掉的邮件不会被动开启", () => {
  const old = { inApp: true, email: false, product: true };
  const off = channelsForMasterSwitch(false, old);
  const backOn = channelsForMasterSwitch(true, off);
  // 这一条是"越权默认"的回归位：off 之后 email 已经是 false，再开也不会变 true。
  assert.equal(backOn.email, false);
});

test("readExtensionPatch 只认本卡的键，非布尔要报错", () => {
  const ok = readExtensionPatch({ notifications_enabled: true, swarm_mode_tried: false });
  assert.deepEqual(ok.patch, { notifications_enabled: true, swarm_mode_tried: false });
  assert.deepEqual(ok.invalid, []);

  const bad = readExtensionPatch({ notifications_enabled: "yes", swarm_mode_tried: 1 });
  assert.deepEqual(bad.patch, {});
  assert.deepEqual(bad.invalid.sort(), ["notifications_enabled", "swarm_mode_tried"]);
});

test("readExtensionPatch 不把 #669 的字段判成非法", () => {
  // theme / notifications / locale 属于 PR #669 的 preferences 文档，这里必须放行。
  const result = readExtensionPatch({ theme: "dark", notifications: { inApp: true }, locale: "zh-CN" });
  assert.deepEqual(result.patch, {});
  assert.deepEqual(result.invalid, []);
  assert.equal(EXTENSION_KEYS.length, 2);
});

test("swarm_mode_tried 是只增不减的闩锁", () => {
  assert.equal(latchSwarmModeTried(false, false), false);
  assert.equal(latchSwarmModeTried(false, true), true);
  assert.equal(latchSwarmModeTried(true, true), true);
  // 关键：已经试过就再也回不去 false，否则新手引导会反复弹。
  assert.equal(latchSwarmModeTried(true, false), true);
});

test("markSwarmModeTried 幂等，且写入后读得回来", async () => {
  const userId = `u_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  assert.equal(await readSwarmModeTried(userId), false);

  assert.equal(await markSwarmModeTried(userId), true, "首次写入应返回 true（状态变化）");
  assert.equal(await readSwarmModeTried(userId), true);
  assert.equal(await markSwarmModeTried(userId), false, "重复调用不再写盘");
  assert.equal(await readSwarmModeTried(userId), true);
});

test("按用户隔离：别人的标记不会串到我这里", async () => {
  const a = `u_a_${Math.random().toString(36).slice(2, 8)}`;
  const b = `u_b_${Math.random().toString(36).slice(2, 8)}`;
  await markSwarmModeTried(a);
  assert.equal(await readSwarmModeTried(a), true);
  assert.equal(await readSwarmModeTried(b), false);
});
