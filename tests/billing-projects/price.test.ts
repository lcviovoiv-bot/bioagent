/**
 * 金额展示的一致性契约（消掉 ¥83.33 / ¥83.34 那 1 分差）。
 *
 * 断言三件事：
 *  1. 格式化只做整数拆分，不出现浮点中间值时也不出现三位小数；
 *  2. 年付月均 = ceil(年价/12)：¥1,000/年 → 8334 分 → **¥83.34**，且
 *     `annualSeatPriceLine` 的中英两句都只由它生成；
 *  3. 仓库里凡是手写了 `¥83.xx` 的地方（定价页、i18n 表、升级弹窗、方案卡）
 *     必须与算式一致。这一条是回归线：谁再手写 ¥83.33 就地失败。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MONTHS_PER_YEAR,
  PRO_SEAT_PRICE,
  TEAM_SEAT_PRICE,
  annualSavingsMonths,
  annualSeatPriceLine,
  annualMonthlyEquivalentFen,
  formatFen,
  formatFenExact,
  seatTotalFen,
} from "../../src/lib/billing/price";
import { SUBSCRIPTION_POLICY } from "../../src/lib/billing/subscription-policy";

/** 故意列出「会显示价格」的文件：新增定价面应当加进这里，而不是各自写常量。 */
const PRICE_SURFACES = [
  "src/app/pricing/page.tsx",
  "src/lib/i18n/text-en.ts",
  "src/components/billing/pro-checkout.tsx",
  "src/components/workbench/biomni/pro-upgrade-dialog.tsx",
  "src/components/workbench/biomni/plan-cards.tsx",
  "src/lib/billing/price.ts",
  "src/lib/billing/subscription-policy.ts",
];

test("formatFen: integer cents in, exact text out (no 3-decimal leakage)", () => {
  assert.equal(formatFen(0), "¥0");
  assert.equal(formatFen(5), "¥0.05");
  assert.equal(formatFen(50), "¥0.50");
  assert.equal(formatFen(100), "¥1");
  assert.equal(formatFen(10_000), "¥100");
  assert.equal(formatFen(100_000), "¥1,000");
  assert.equal(formatFen(8_334), "¥83.34");
  assert.equal(formatFenExact(100_000), "¥1,000.00");
  assert.equal(formatFenExact(8_334), "¥83.34");

  // 任何整数分都只能出现两位小数（回归：早期 toFixed(2) 与手写常量混用）。
  for (const fen of [1, 7, 33, 99, 101, 8_333, 8_334, 123_456]) {
    assert.match(formatFen(fen), /^¥[\d,]+(\.\d{2})?$/, `bad format for ${fen}`);
  }

  assert.throws(() => formatFen(1.5));
  assert.throws(() => formatFen(-1));
});

test("annual per-month equivalent rounds UP to whole cents: ¥1,000/year → ¥83.34", () => {
  assert.equal(annualMonthlyEquivalentFen(100_000), 8_334);
  assert.equal(formatFen(annualMonthlyEquivalentFen(100_000)), "¥83.34");

  // 与直接四舍五入的旧实现（8333 → ¥83.33）必须不同，这是那 1 分差的来源。
  assert.notEqual(Math.round(100_000 / MONTHS_PER_YEAR), 8_334);
  assert.equal(formatFen(Math.round(100_000 / MONTHS_PER_YEAR)), "¥83.33");

  // 年价不能被月均低报：12 × 月均 只是展示口径，总额始终以年价为准。
  assert.ok(annualMonthlyEquivalentFen(100_000) * MONTHS_PER_YEAR >= 100_000 - 12);
  assert.equal(annualMonthlyEquivalentFen(0), 0);
  assert.throws(() => annualMonthlyEquivalentFen(-1));
});

test("list prices are not silently repriced by the unit migration", () => {
  assert.equal(SUBSCRIPTION_POLICY.plans.pro.monthlyPriceFen, 10_000);
  assert.equal(SUBSCRIPTION_POLICY.plans.pro.annualPriceFen, 100_000);
  assert.equal(PRO_SEAT_PRICE.monthlyPerSeatFen, 10_000);
  assert.equal(PRO_SEAT_PRICE.annualPerSeatFen, 100_000);
  assert.equal(PRO_SEAT_PRICE.annualMonthlyPerSeatFen, 8_334);

  assert.equal(TEAM_SEAT_PRICE.monthlyPerSeatFen, 10_000);
  assert.equal(TEAM_SEAT_PRICE.annualMonthlyPerSeatFen, 8_334);
  assert.equal(TEAM_SEAT_PRICE.selfServe, false, "Team has no self-serve checkout");
  assert.equal(PRO_SEAT_PRICE.selfServe, true);
});

test("annual savings is two months, and the sentence is generated not typed", () => {
  assert.equal(annualSavingsMonths(10_000, 100_000), 2);
  assert.equal(annualSeatPriceLine(TEAM_SEAT_PRICE, "zh"), "年付：¥83.34/席位/月，¥1,000/席位/年（省 2 个月）");
  assert.equal(annualSeatPriceLine(TEAM_SEAT_PRICE, "en"), "Annual: ¥83.34/seat/mo, ¥1,000/seat/year (2 months free)");
});

test("seat totals stay integer fen and reject nonsense seat counts", () => {
  assert.equal(seatTotalFen(TEAM_SEAT_PRICE, "monthly", 3), 30_000);
  assert.equal(seatTotalFen(TEAM_SEAT_PRICE, "annual", 5), 500_000);
  assert.throws(() => seatTotalFen(TEAM_SEAT_PRICE, "monthly", 0));
  assert.throws(() => seatTotalFen(TEAM_SEAT_PRICE, "monthly", 1.5));
});

/**
 * 去掉注释再扫：`price.ts` / `subscription-policy.ts` 的注释里刻意写了「¥83.33
 * 是错的那个」，那是文档不是文案，不该被判成漂移。
 */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/\s.*$/gm, "");
}

test("no ¥83.33 drift on any price surface in the repo", () => {
  const canonical = formatFen(annualMonthlyEquivalentFen(SUBSCRIPTION_POLICY.plans.pro.annualPriceFen));
  assert.equal(canonical, "¥83.34");

  const offenders: string[] = [];
  for (const file of PRICE_SURFACES) {
    const text = stripComments(readFileSync(file, "utf8"));
    for (const match of text.matchAll(/¥83\.\d{2}/g)) {
      if (match[0] !== canonical) offenders.push(`${file}: ${match[0]}`);
    }
  }
  assert.deepEqual(offenders, [], `annual per-month price drifted from ${canonical}`);
});
