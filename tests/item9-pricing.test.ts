/**
 * 对齐报告第 ⑨ 项 · 定价页披露补验（2026-11-27）。
 *
 * 判据：`/pricing` 页面源码里确实披露了价格档位，以及「日额度与预付余额分开、
 * 额度用完不自动扣预付」这条关键语义；并把这些字面量与计费常量
 * (`src/lib/billing/subscription-policy.ts`) 对账，看文案和实际计费是否一致。
 *
 * 只读源码做字面量断言，不引入渲染框架（页面是 async server component，需要
 * Next 运行时与 locale 存储，Node 里跑渲染只会测到框架而不是产品）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  SUBSCRIPTION_POLICY,
  PRO_FREE_DAILY_USAGE_POINT_RATIO,
  annualMonthlyEquivalentFen,
} from "../src/lib/billing/subscription-policy";
import { PRO_PRICE_FEN } from "../src/lib/billing/pro-plans";

const page = readFileSync(resolve("src/app/pricing/page.tsx"), "utf8");

test("页面存在并同时提供中英两套档位", () => {
  assert.ok(page.length > 0);
  assert.ok(page.includes("const TIERS: Tier[]"));
  assert.ok(page.includes("const TIERS_EN: Tier[]"));
  for (const name of ['name: "免费"', 'name: "Pro"', 'name: "团队"']) assert.ok(page.includes(name), name);
  for (const name of ['name: "Free"', 'name: "Team"']) assert.ok(page.includes(name), name);
});

test("价格字面量与计费常量一致（Free ¥0 / Pro ¥100 月 / 年付 ¥1,000 / 学术 ¥50）", () => {
  assert.equal(SUBSCRIPTION_POLICY.plans.free.monthlyPriceFen, 0);
  assert.equal(PRO_PRICE_FEN.monthly, 10_000);
  assert.equal(PRO_PRICE_FEN.annual, 100_000);
  assert.equal(SUBSCRIPTION_POLICY.plans.pro.academicMonthlyPriceFen, 5_000);

  assert.ok(page.includes('price: "¥0"'), "Free 档必须写 ¥0");
  assert.ok(page.includes('price: "¥100"'), "Pro 档必须写 ¥100");
  assert.ok(page.includes("¥1,000/席位/年"), "年付总价必须写 ¥1,000");
  assert.ok(page.includes("学术价格：¥50/月"), "学术价必须写 ¥50/月");
  assert.ok(page.includes("Academic price: ¥50/month"), "英文版学术价缺失");
});

test("Pro = 10x Free 的日额度，且 LLM 与算力共用额度", () => {
  assert.equal(PRO_FREE_DAILY_USAGE_POINT_RATIO, 10);
  assert.deepEqual([...SUBSCRIPTION_POLICY.meteredUsage], ["llm", "compute"]);
  assert.ok(page.includes("每日额度为 Free 的 10 倍"));
  assert.ok(page.includes("10x the Free plan's daily allowance"));
  assert.ok(page.includes("LLM 与算力共用每日预算"));
  assert.ok(page.includes("LLM and compute share the daily allowance"));
});

test("关键语义：日额度用完不自动转为预付扣款（中英都披露）", () => {
  assert.ok(page.includes("独立预付额度"), "缺少独立预付额度小节");
  assert.ok(page.includes("Separate prepaid balance"), "缺少英文预付额度小节");
  assert.ok(page.includes("预付余额与 Free/Pro 订阅日额度分开管理"), "缺少中文核心披露");
  assert.ok(page.includes("日额度用完不会自动转为预付扣款"), "缺少中文「不自动扣预付」披露");
  assert.ok(page.includes("Daily quota exhaustion does not trigger an automatic prepaid purchase"), "缺少英文核心披露");
  // 计费常量侧同一条语义：预付钱包是排除在订阅额度之外的资金来源。
  assert.ok(
    (SUBSCRIPTION_POLICY.excludedFunding as readonly string[]).includes("workspace-prepaid-wallet"),
    "计费常量必须把 workspace-prepaid-wallet 排除在订阅额度之外",
  );
});

test("记录一处口径差：年付月均价页面写 ¥83.34，助手函数算出 ¥83.33（未修，只记录）", () => {
  // 页面与 pro-checkout/plan-cards 都是硬编码字符串，不走助手函数。
  assert.ok(page.includes("¥83.34/席位/月"));
  // annualMonthlyEquivalentFen 用四舍五入：100000/12 = 8333.33 → 8333 分 = ¥83.33。
  assert.equal(annualMonthlyEquivalentFen(100_000), 8_333);
  // 两者差 1 分：页面按"向上取整到分"展示，助手函数按"四舍五入"。
  assert.notEqual(annualMonthlyEquivalentFen(100_000), 8_334);
});
