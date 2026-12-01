/**
 * NPS 契约：0–10 评分、按用户按周期去重、product-nps flag。
 *
 * 去重是这里唯一真正需要「证明」的事：同一个人同一季度只算一个样本，清
 * localStorage 也刷不出第二条。用假 store 跑，不依赖数据库。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NpsInputError,
  type NpsStore,
  detectNpsTitle,
  isNpsScore,
  npsBand,
  npsFeedbackTitle,
  npsPeriodKey,
  productNpsEnabled,
  recordNps,
} from "../../src/app/api/feedback/_lib/nps";

type Row = { userId: string; periodKey: string; score: number; conversationId: string | null };

function fakeStore(): NpsStore & { rows: Row[] } {
  const rows: Row[] = [];
  return {
    rows,
    findForPeriod: async ({ userId, periodKey }) =>
      rows.find((row) => row.userId === userId && row.periodKey === periodKey) ?? null,
    insert: async (input) => {
      rows.push({
        userId: input.userId,
        periodKey: input.periodKey,
        score: input.score,
        conversationId: input.conversationId,
      });
    },
  };
}

const NOW = new Date("2026-12-01T02:00:00Z"); // 2026-12-01 10:00 Asia/Shanghai → 2026-Q4

test("score must be an integer 0–10, and the band split is 9+/7–8/0–6", () => {
  assert.equal(isNpsScore(0), true);
  assert.equal(isNpsScore(10), true);
  assert.equal(isNpsScore(11), false);
  assert.equal(isNpsScore(-1), false);
  assert.equal(isNpsScore(7.5), false);
  assert.equal(isNpsScore("8"), false);

  assert.equal(npsBand(10), "promoter");
  assert.equal(npsBand(9), "promoter");
  assert.equal(npsBand(8), "passive");
  assert.equal(npsBand(7), "passive");
  assert.equal(npsBand(6), "detractor");
  assert.equal(npsBand(0), "detractor");
  assert.throws(() => npsBand(11), NpsInputError);
});

test("period key is the Asia/Shanghai civil quarter", () => {
  assert.equal(npsPeriodKey(new Date("2026-01-01T00:00:00+08:00")), "2026-Q1");
  assert.equal(npsPeriodKey(new Date("2026-04-01T00:00:00+08:00")), "2026-Q2");
  assert.equal(npsPeriodKey(NOW), "2026-Q4");
  // 跨年边界按上海时间算：UTC 12-31 16:00 已经是上海 01-01 00:00。
  assert.equal(npsPeriodKey(new Date("2026-12-31T16:00:00Z")), "2027-Q1");
  assert.equal(npsPeriodKey(new Date("2026-12-31T15:59:59Z")), "2026-Q4");
});

test("one sample per user per quarter — a re-submit is deduped and keeps the first score", async () => {
  const store = fakeStore();

  const first = await recordNps(store, { id: "n1", userId: "u1", score: 9, now: NOW });
  assert.deepEqual(
    { created: first.created, deduped: first.deduped, score: first.score, band: first.band, periodKey: first.periodKey },
    { created: true, deduped: false, score: 9, band: "promoter", periodKey: "2026-Q4" },
  );

  const again = await recordNps(store, { id: "n2", userId: "u1", score: 2, now: NOW });
  assert.equal(again.created, false);
  assert.equal(again.deduped, true);
  assert.equal(again.score, 9, "the stored sample must not be overwritten");
  assert.equal(store.rows.length, 1);

  // 另一个用户不受影响
  const otherUser = await recordNps(store, { id: "n3", userId: "u2", score: 6, now: NOW });
  assert.equal(otherUser.created, true);
  assert.equal(store.rows.length, 2);
});

test("a new quarter resets the dedupe window", async () => {
  const store = fakeStore();
  await recordNps(store, { id: "n1", userId: "u1", score: 9, now: NOW });
  const nextQuarter = await recordNps(store, { id: "n2", userId: "u1", score: 8, now: new Date("2027-01-05T02:00:00Z") });
  assert.equal(nextQuarter.created, true);
  assert.equal(nextQuarter.periodKey, "2027-Q1");
  assert.equal(store.rows.length, 2);
});

test("invalid or disabled submissions never reach the store", async () => {
  const store = fakeStore();
  await assert.rejects(() => recordNps(store, { id: "n1", userId: "u1", score: 11, now: NOW }), NpsInputError);
  await assert.rejects(() => recordNps(store, { id: "n1", userId: "u1", score: "9", now: NOW }), NpsInputError);
  await assert.rejects(
    () => recordNps(store, { id: "n1", userId: "u1", score: 9, now: NOW, enabled: false }),
    (error: unknown) => error instanceof NpsInputError && error.code === "nps_disabled",
  );
  assert.equal(store.rows.length, 0);
});

test("product-nps defaults on (the survey is already shipped) and can be turned off explicitly", () => {
  assert.equal(productNpsEnabled({}), true);
  assert.equal(productNpsEnabled({ BIOMNI_FLAG_PRODUCT_NPS: "true" }), true);
  for (const off of ["false", "0", "off", " OFF "]) {
    assert.equal(productNpsEnabled({ BIOMNI_FLAG_PRODUCT_NPS: off }), false, `env ${off}`);
  }
});

test("the shipped survey's NPS 8/10 title is still recognised", () => {
  assert.equal(detectNpsTitle("NPS 8/10"), 8);
  assert.equal(detectNpsTitle("  nps 10/10 "), 10);
  assert.equal(npsFeedbackTitle(7), "NPS 7/10");
  // 认不出的标题就是普通反馈，不能被误吞成评分。
  assert.equal(detectNpsTitle("NPS 11/10"), null);
  assert.equal(detectNpsTitle("NPS趋势分析失败"), null);
  assert.equal(detectNpsTitle("拖拽上传 PPT 没有反应"), null);
});
