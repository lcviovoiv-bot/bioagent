/**
 * A08 — Changelogs：目录契约 + 本地已读集合 + 服务端回执
 *
 * 对齐 INV-07 §1.4 与 §4-6：
 *  - `dismissed-changelogs` 是 `changelog_id` 数组，写入 `slice(-50)`；
 *  - 服务端回执不是"通知已读"，只提供跨设备一致与合规留痕；
 *  - 目录是服务端唯一事实来源，`changelog_id` 必须稳定（客户端拿它做去重键）。
 *
 * 全部是纯函数 + 本机状态文件，不需要数据库。
 */
import "./_env";

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CHANGELOG_CATALOG,
  findChangelog,
  latestChangelog,
  sortedChangelogs,
} from "../../src/app/api/changelogs/_lib/catalog";
import {
  DISMISSED_LIMIT,
  DISMISSED_STORAGE_KEY,
  isUnread,
  mergeDismissed,
  parseDismissed,
  readDismissed,
  rememberDismissed,
  serializeDismissed,
  writeDismissed,
} from "../../src/app/api/changelogs/_lib/dismissed";
import { markRead, readReceipt, syncFromLocal } from "../../src/app/api/changelogs/_lib/receipts";


test("目录：changelog_id 唯一、按发布时间倒序、latest 取第一条", () => {
  const ids = CHANGELOG_CATALOG.map((entry) => entry.changelog_id);
  assert.equal(new Set(ids).size, ids.length, "changelog_id 是客户端去重键，必须唯一");
  assert.ok(ids.length >= 1);

  const sorted = sortedChangelogs();
  for (let index = 1; index < sorted.length; index += 1) {
    assert.ok(
      Date.parse(sorted[index - 1].published_at) >= Date.parse(sorted[index].published_at),
      "sortedChangelogs 必须按发布时间倒序",
    );
  }
  assert.equal(latestChangelog()?.changelog_id, sorted[0]?.changelog_id);
  assert.equal(findChangelog(sorted[0].changelog_id)?.changelog_id, sorted[0].changelog_id);
  assert.equal(findChangelog("does-not-exist"), null);
});

test("目录条目字段齐全（title/summary/content 都不能空）", () => {
  for (const entry of CHANGELOG_CATALOG) {
    assert.ok(entry.title.trim().length > 0, `${entry.changelog_id}: title`);
    assert.ok(entry.summary.trim().length > 0, `${entry.changelog_id}: summary`);
    assert.ok(entry.content.trim().length > 0, `${entry.changelog_id}: content`);
    assert.equal(Number.isNaN(Date.parse(entry.published_at)), false, `${entry.changelog_id}: published_at`);
  }
});

test("本地已读：Set 语义 + 只保留最近 50 条", () => {
  assert.equal(parseDismissed("{broken").length, 0, "损坏的 JSON 降级为无记录");
  assert.equal(parseDismissed("null").length, 0);
  assert.deepEqual(parseDismissed('["a","a","b",3,"  c  "]'), ["a", "b", "c"], "去重、忽略非字符串、trim");

  assert.deepEqual(rememberDismissed(["a"], "a"), ["a"], "重复标记幂等");
  assert.deepEqual(rememberDismissed(["a"], "b"), ["a", "b"]);

  const many = Array.from({ length: 60 }, (_, index) => `c${index}`);
  const kept = rememberDismissed(many, "newest");
  assert.equal(kept.length, DISMISSED_LIMIT);
  assert.equal(kept.at(-1), "newest");
  assert.equal(kept.includes("c0"), false, "最旧的被丢弃（上游已知副作用，保留）");

  assert.deepEqual(mergeDismissed(["a"], ["b"]), ["a", "b"]);
  assert.equal(isUnread("x", []), true);
  assert.equal(isUnread("x", ["x"]), false);
  assert.equal(isUnread(null, []), false, "没有更新就没有红点");
});

test("localStorage 适配层：key 固定、写入失败不抛、读失败不抛", () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  };
  assert.equal(writeDismissed(storage, ["a", "a", "b"]).length, 2);
  assert.equal(store.has(DISMISSED_STORAGE_KEY), true, "必须写上游同名的 dismissed-changelogs");
  assert.equal(store.get(DISMISSED_STORAGE_KEY), serializeDismissed(["a", "b"]));
  assert.deepEqual(readDismissed(storage), ["a", "b"]);

  // 隐私模式：setItem 抛错不能让已读 UI 挂掉
  const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("quota"); } };
  assert.deepEqual(writeDismissed(throwing, ["a"]), ["a"]);
  assert.deepEqual(readDismissed(throwing), []);
  assert.deepEqual(readDismissed(null), []);
  assert.deepEqual(writeDismissed(null, ["a"]), ["a"]);
});

test("服务端回执：markRead 幂等、上限 50、跨设备合并", async () => {
  const empty = await readReceipt("u-receipt-1");
  assert.equal(empty.last_read_at, null);
  assert.deepEqual(empty.dismissed_ids, []);

  const at = new Date("2026-11-30T10:00:00.000Z");
  const first = await markRead("u-receipt-1", "changelog-a", at);
  assert.equal(first.last_read_at, at.toISOString());
  assert.deepEqual(first.dismissed_ids, ["changelog-a"]);

  const again = await markRead("u-receipt-1", "changelog-a", new Date("2026-11-30T11:00:00.000Z"));
  assert.deepEqual(again.dismissed_ids, ["changelog-a"], "重复标记不得产生重复 id");
  assert.equal(again.last_read_at, "2026-11-30T11:00:00.000Z");

  const merged = await syncFromLocal("u-receipt-1", ["changelog-a", "changelog-b"], new Date("2026-11-30T12:00:00.000Z"));
  assert.deepEqual(merged.dismissed_ids, ["changelog-a", "changelog-b"]);
  assert.equal(merged.last_read_at, "2026-11-30T11:00:00.000Z", "本地同步不应把 last_read_at 往回拨");

  const overflow = Array.from({ length: 55 }, (_, index) => `id-${index}`);
  const capped = await syncFromLocal("u-receipt-2", overflow);
  assert.equal(capped.dismissed_ids.length, DISMISSED_LIMIT);
  // 回读也必须回到同一份（原子写 + 截断一致）
  assert.deepEqual((await readReceipt("u-receipt-2")).dismissed_ids, capped.dismissed_ids);
});

test("回执按用户隔离（hash 文件名，不串号）", async () => {
  await markRead("user-one", "changelog-a");
  const other = await readReceipt("user-two");
  assert.deepEqual(other.dismissed_ids, [], "一个用户的已读不能出现在另一个用户下");
  const mine = await readReceipt("user-one");
  assert.deepEqual(mine.dismissed_ids, ["changelog-a"]);
});
