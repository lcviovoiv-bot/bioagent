/**
 * 金额展示的唯一格式化入口（整数分 → 文案）。
 *
 * 为什么要有这一层：定价面上同一句话曾被写成 `¥83.33` 和 `¥83.34` 两个值。
 * 年付 ¥1,000 摊到 12 个月是 8333.33… 分，**整数分必然要选一个方向**；只要
 * 有的地方 `Math.round`、有的地方手写常量、有的地方 `toFixed`，就一定会漂。
 *
 * 规则（只此一条，别再就地写）：
 *   1. 一切金额先落到**整数分**，格式化只做整数拆分，不出现 `fen/100` 的浮点
 *      中间值（`8334/100` 这类在 JS 里安全，但 `0.1+0.2` 那类坑不该靠运气）；
 *   2. 年付月均**向上取整**到整分：8333.33… → 8334 分（¥83.34）。向上而不是
 *      四舍五入，是因为年付总额固定为 ¥1,000，向下取整会让用户按 12×83.33
 *      算出 999.96，反过来质疑总价；向上也与参考产品的展示口径一致；
 *   3. 金额与文案的对应关系只在这里定义，UI 只允许调用函数，不允许写常量。
 */

import { SUBSCRIPTION_POLICY } from "@/lib/billing/subscription-policy";

export const MONTHS_PER_YEAR = 12;

export class PriceInputError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "PriceInputError";
  }
}

function assertFen(fen: number, label = "fen"): void {
  if (!Number.isSafeInteger(fen) || fen < 0) throw new PriceInputError(`${label}_invalid`);
}

/**
 * `1234` → `"¥12.34"`；`100000` → `"¥1,000"`；`0` → `"¥0"`。
 *
 * 整数元不补 `.00`（定价页的 `¥100`、`¥1,000` 一直这么写），有角分才补两位。
 * 千分位用逗号，和现有中英文案一致。
 */
export function formatFen(fen: number): string {
  assertFen(fen);
  const yuan = Math.trunc(fen / 100);
  const cents = fen % 100;
  const head = yuan.toLocaleString("en-US");
  return cents === 0 ? `¥${head}` : `¥${head}.${String(cents).padStart(2, "0")}`;
}

/** 总是带两位小数：`100000` → `"¥1,000.00"`。账单/发票这类对账场景用。 */
export function formatFenExact(fen: number): string {
  assertFen(fen);
  const yuan = Math.trunc(fen / 100);
  const cents = fen % 100;
  return `¥${yuan.toLocaleString("en-US")}.${String(cents).padStart(2, "0")}`;
}

/**
 * 年付摊到每月（整分，向上取整）。
 *
 * 100000 / 12 = 8333.33… → 8334（¥83.34），与定价页、升级弹窗、i18n 表里
 * 已有的 `¥83.34` 逐字一致；任何调用方都不必再写常量。
 */
export function annualMonthlyEquivalentFen(annualPriceFen: number): number {
  assertFen(annualPriceFen, "annual_price");
  if (annualPriceFen === 0) return 0;
  return Math.ceil(annualPriceFen / MONTHS_PER_YEAR);
}

/** 年付相对月付省下的月数（`Monthly×12 − Annual` 折成月）。 */
export function annualSavingsMonths(monthlyPriceFen: number, annualPriceFen: number): number {
  assertFen(monthlyPriceFen, "monthly_price");
  assertFen(annualPriceFen, "annual_price");
  if (monthlyPriceFen === 0) return 0;
  const savedFen = monthlyPriceFen * MONTHS_PER_YEAR - annualPriceFen;
  return savedFen <= 0 ? 0 : Math.round(savedFen / monthlyPriceFen);
}

export type PriceCycle = "monthly" | "annual";

/**
 * Pro / Team 的价目表（唯一事实来自 `SUBSCRIPTION_POLICY`，此处只做形状与文案）。
 *
 * Team 无自助结算（定价页 CTA 是「联系销售」），所以 `selfServe: false` 是数据，
 * 不是判断——避免 UI 各自记一遍「Team 不能点」。
 */
export type SeatPrice = {
  monthlyPerSeatFen: number;
  annualPerSeatFen: number;
  annualMonthlyPerSeatFen: number;
  selfServe: boolean;
};

export const PRO_SEAT_PRICE: SeatPrice = {
  monthlyPerSeatFen: SUBSCRIPTION_POLICY.plans.pro.monthlyPriceFen,
  annualPerSeatFen: SUBSCRIPTION_POLICY.plans.pro.annualPriceFen,
  annualMonthlyPerSeatFen: annualMonthlyEquivalentFen(SUBSCRIPTION_POLICY.plans.pro.annualPriceFen),
  selfServe: true,
};

export const TEAM_SEAT_PRICE: SeatPrice = {
  monthlyPerSeatFen: SUBSCRIPTION_POLICY.plans.team.monthlyPricePerSeatFen,
  annualPerSeatFen: SUBSCRIPTION_POLICY.plans.team.annualPricePerSeatFen,
  annualMonthlyPerSeatFen: annualMonthlyEquivalentFen(SUBSCRIPTION_POLICY.plans.team.annualPricePerSeatFen),
  selfServe: false,
};

/** 席位数 → 总价（整数分）。非法席位数直接抛，别在 UI 里静默取整。 */
export function seatTotalFen(price: SeatPrice, cycle: PriceCycle, seats: number): number {
  if (!Number.isSafeInteger(seats) || seats <= 0) throw new PriceInputError("seats_invalid");
  const perSeat = cycle === "annual" ? price.annualPerSeatFen : price.monthlyPerSeatFen;
  const total = perSeat * seats;
  if (!Number.isSafeInteger(total)) throw new PriceInputError("seats_total_overflow");
  return total;
}

/**
 * 定价页 / 升级弹窗那句「年付：¥83.34/席位/月，¥1,000/席位/年（省 2 个月）」。
 *
 * 中英各一份，但金额一律由上面两个函数算出来——文案可以翻译，数字不能各写各的。
 */
export function annualSeatPriceLine(price: SeatPrice, locale: "zh" | "en"): string {
  const perMonth = formatFen(price.annualMonthlyPerSeatFen);
  const perYear = formatFen(price.annualPerSeatFen);
  const months = annualSavingsMonths(price.monthlyPerSeatFen, price.annualPerSeatFen);
  return locale === "zh"
    ? `年付：${perMonth}/席位/月，${perYear}/席位/年（省 ${months} 个月）`
    : `Annual: ${perMonth}/seat/mo, ${perYear}/seat/year (${months} months free)`;
}
