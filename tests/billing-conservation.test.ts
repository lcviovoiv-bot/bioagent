import { test } from "node:test";
import assert from "node:assert/strict";

import {
  applyFreeze,
  applyForfeit,
  applySettle,
  auditLedgerConservation,
  isValidFen,
  safeTotalFen,
  totalFen,
  type Bill,
} from "@/lib/billing/billing-conservation";

test("freeze 从 available 转 frozen，总和守恒", () => {
  const w = { availableFen: 1000, frozenFen: 0 };
  const r = applyFreeze(w, 300);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.next.availableFen, 700);
    assert.equal(r.next.frozenFen, 300);
    assert.equal(totalFen(r.next), 1000);
  }
});

test("非法流水类型不被静默跳过而是记为违规（阻断回归）", () => {
  const r = auditLedgerConservation(
    { availableFen: 100, frozenFen: 0 },
    [{ kind: "hacker" as unknown as "freeze", amountFen: 50 }],
    new Map(),
  );
  assert.equal(r.ok, false);
  assert.equal(r.violations.length, 1);
  assert.match(r.violations[0], /非法流水类型/);
});

test("资源上限在调度前生效：余额不足拒绝 freeze", () => {
  const w = { availableFen: 100, frozenFen: 0 };
  const r = applyFreeze(w, 300);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /余额不足/);
});

test("负冻结额拒绝", () => {
  const r = applyFreeze({ availableFen: 100, frozenFen: 0 }, -10);
  assert.equal(r.ok, false);
});

test("settle 扣费 + 退余，且不二次扣费", () => {
  const w = { availableFen: 700, frozenFen: 300 };
  const bill: Bill = { id: "b1", jobId: "j1", frozenFen: 300, actualFen: 0, status: "running" };
  const r = applySettle(w, bill, 180);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.charge, 180);
    assert.equal(r.refund, 120);
    assert.equal(r.next.availableFen, 820);
    assert.equal(r.next.frozenFen, 0);
    assert.equal(r.bill.status, "settled");
  }
  // 重复结算被拒绝
  const r2 = applySettle(r.ok ? r.next : w, r.ok ? r.bill : bill, 999);
  assert.equal(r2.ok, false);
});

test("settle 溢出时仅扣冻结核，不扣可用余额", () => {
  const w = { availableFen: 700, frozenFen: 300 };
  const bill: Bill = { id: "b1", jobId: "j1", frozenFen: 300, actualFen: 0, status: "running" };
  const r = applySettle(w, bill, 500);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.charge, 300); // 上限为 frozen
    assert.equal(r.next.availableFen, 700); // 可用余额不变
    assert.equal(r.next.frozenFen, 0);
  }
});

test("forfeit 熔断同样不二次扣费、不清零", () => {
  const w = { availableFen: 700, frozenFen: 300 };
  const bill: Bill = { id: "b1", jobId: "j1", frozenFen: 300, actualFen: 0, status: "running" };
  const r = applyForfeit(w, bill, 200);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.charge, 200);
    assert.equal(r.next.availableFen, 800);
    assert.equal(r.bill.status, "forfeit");
  }
  const r2 = applyForfeit(r.ok ? r.next : w, r.ok ? r.bill : bill, 999);
  assert.equal(r2.ok, false);
});

test("账本守恒审计：freeze→settle 序列守恒且 cumCharge 正确", () => {
  const initial = { availableFen: 1000, frozenFen: 0 };
  const bills = new Map<string, Bill>();
  const r = applyFreeze(initial, 300);
  if (!r.ok) throw new Error("freeze should pass");
  bills.set("b1", { id: "b1", jobId: "j1", frozenFen: 300, actualFen: 0, status: "running" });

  const audit = auditLedgerConservation(
    initial,
    [
      { kind: "freeze", amountFen: 300 },
      { kind: "settle", amountFen: 180, billId: "b1" },
    ],
    bills,
  );
  assert.equal(audit.ok, true);
  assert.equal(audit.cumCharge, 180);
  assert.equal(audit.final.availableFen, 820);
  assert.equal(audit.final.frozenFen, 0);
});

test("账本守恒审计：重复结算被捕获为违规", () => {
  const initial = { availableFen: 1000, frozenFen: 0 };
  const bills = new Map<string, Bill>();
  bills.set("b1", { id: "b1", jobId: "j1", frozenFen: 300, actualFen: 0, status: "running" });

  const audit = auditLedgerConservation(
    initial,
    [
      { kind: "freeze", amountFen: 300 },
      { kind: "settle", amountFen: 180, billId: "b1" },
      { kind: "settle", amountFen: 180, billId: "b1" }, // 重复
    ],
    bills,
  );
  assert.equal(audit.ok, false);
  assert.match(audit.violations.join("\n"), /重复结算被拒绝/);
});

test("账本守恒审计：找不到账单被捕获", () => {
  const initial = { availableFen: 1000, frozenFen: 0 };
  const audit = auditLedgerConservation(
    initial,
    [{ kind: "settle", amountFen: 100, billId: "ghost" }],
    new Map(),
  );
  assert.equal(audit.ok, false);
  assert.match(audit.violations.join("\n"), /找不到账单/);
});

test("空操作序列守恒", () => {
  const audit = auditLedgerConservation({ availableFen: 500, frozenFen: 0 }, [], new Map());
  assert.equal(audit.ok, true);
  assert.equal(audit.cumCharge, 0);
});

test("settle 退款后余额溢出 → 拒绝（R185-1）", () => {
  // available = MAX_SAFE_INTEGER，refund = 100，相加溢出为 unsafe integer。
  const w = { availableFen: Number.MAX_SAFE_INTEGER, frozenFen: 100 };
  const bill: Bill = { id: "b1", jobId: "j1", frozenFen: 100, actualFen: 0, status: "running" };
  const r = applySettle(w, bill, 0); // charge=0, refund=100
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /结算结果非法/);
});

test("forfeit 退款后余额溢出 → 拒绝（R185-1）", () => {
  const w = { availableFen: Number.MAX_SAFE_INTEGER, frozenFen: 100 };
  const bill: Bill = { id: "b1", jobId: "j1", frozenFen: 100, actualFen: 0, status: "running" };
  const r = applyForfeit(w, bill, 0);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /熔断结果非法/);
});

test("审计空流水也校验初始钱包（R185-2）", () => {
  // NaN 初始钱包 + 零记录，过去会误判守恒；现在入口即拒绝。
  const audit = auditLedgerConservation({ availableFen: NaN, frozenFen: 0 }, [], new Map());
  assert.equal(audit.ok, false);
  assert.match(audit.violations.join("\n"), /初始钱包非法/);
});

test("审计不改写调用方的账单 Map（R185-2）", () => {
  const initial = { availableFen: 1000, frozenFen: 0 };
  const bills = new Map<string, Bill>();
  bills.set("b1", { id: "b1", jobId: "j1", frozenFen: 300, actualFen: 0, status: "running" });

  auditLedgerConservation(
    initial,
    [
      { kind: "freeze", amountFen: 300 },
      { kind: "settle", amountFen: 180, billId: "b1" },
    ],
    bills,
  );

  // 调用方的账单应保持原状态（审计用副本，不改写原 Map）。
  assert.equal(bills.get("b1")?.status, "running");
});

/* ------------------------------------------------------------------ *
 * 阻断回归：NaN / Infinity / 小数 / unsafe integer / 账本不一致
 * ------------------------------------------------------------------ */

test("applyFreeze 拒绝 NaN / Infinity / 小数 / unsafe integer（阻断回归）", () => {
  for (const bad of [NaN, Infinity, -Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const r = applyFreeze({ availableFen: 100, frozenFen: 0 }, bad);
    assert.equal(r.ok, false, `freeze ${bad} 应被拒绝`);
    if (!r.ok) assert.match(r.reason, /非法/);
  }
});

test("applyFreeze 拒绝非法钱包字段（阻断回归）", () => {
  const r = applyFreeze({ availableFen: NaN, frozenFen: 0 }, 10);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /availableFen 非法/);
});

test("applySettle 拒绝 NaN / 小数金额（阻断回归）", () => {
  const w = { availableFen: 700, frozenFen: 300 };
  const bill: Bill = { id: "b1", jobId: "j1", frozenFen: 300, actualFen: 0, status: "running" };
  for (const bad of [NaN, 1.5, -1]) {
    const r = applySettle(w, bill, bad);
    assert.equal(r.ok, false, `settle ${bad} 应被拒绝`);
  }
});

test("applyForfeit 拒绝 NaN / 小数金额（阻断回归）", () => {
  const w = { availableFen: 700, frozenFen: 300 };
  const bill: Bill = { id: "b1", jobId: "j1", frozenFen: 300, actualFen: 0, status: "running" };
  for (const bad of [NaN, 2.5]) {
    const r = applyForfeit(w, bill, bad);
    assert.equal(r.ok, false, `forfeit ${bad} 应被拒绝`);
  }
});

test("账单冻结额大于钱包实际冻结额 → 拒绝（阻断回归）", () => {
  const w = { availableFen: 700, frozenFen: 100 }; // 钱包只冻结了 100
  const bill: Bill = { id: "b1", jobId: "j1", frozenFen: 300, actualFen: 0, status: "running" }; // 账单却冻结 300
  const r = applySettle(w, bill, 100);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /大于钱包实际冻结额/);
});

test("isValidFen 只认非负安全整数", () => {
  assert.equal(isValidFen(0), true);
  assert.equal(isValidFen(100), true);
  assert.equal(isValidFen(Number.MAX_SAFE_INTEGER), true);
  assert.equal(isValidFen(-1), false);
  assert.equal(isValidFen(1.5), false);
  assert.equal(isValidFen(NaN), false);
  assert.equal(isValidFen(Infinity), false);
  assert.equal(isValidFen(Number.MAX_SAFE_INTEGER + 1), false);
});

/* ------------------------------------------------------------------ *
 * 阻断回归：R185 freeze 结果溢出（frozenFen + freezeFen 超安全整数）
 * ------------------------------------------------------------------ */

test("applyFreeze 冻结结果溢出 → 拒绝（R185：frozen 超安全整数）", () => {
  // available=1, frozen=MAX_SAFE_INTEGER，freeze=1 => frozenFen 会变成
  // MAX_SAFE_INTEGER + 1 = 9007199254740992（unsafe integer），必须拒绝。
  const r = applyFreeze({ availableFen: 1, frozenFen: Number.MAX_SAFE_INTEGER }, 1);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /冻结结果非法/);
});

test("applyFreeze 正常冻结仍通过且结果合法（R185 正例）", () => {
  const r = applyFreeze({ availableFen: 1000, frozenFen: 0 }, 300);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.next.availableFen, 700);
    assert.equal(r.next.frozenFen, 300);
    assert.equal(totalFen(r.next), 1000);
  }
});

/* ------------------------------------------------------------------ *
 * 阻断回归：R185 总额与累计 charge 溢出（unsafe 初始总额空流水）
 * ------------------------------------------------------------------ */

test("safeTotalFen 溢出返回 null", () => {
  assert.equal(safeTotalFen({ availableFen: Number.MAX_SAFE_INTEGER, frozenFen: Number.MAX_SAFE_INTEGER }), null);
  assert.equal(safeTotalFen({ availableFen: 1000, frozenFen: 0 }), 1000);
});

test("每个单项账务操作也拒绝字段合法但初始总额溢出的钱包", () => {
  const wallet = { availableFen: Number.MAX_SAFE_INTEGER, frozenFen: 1 };
  const bill: Bill = { id: "b1", jobId: "j1", frozenFen: 1, actualFen: 0, status: "running" };
  for (const result of [applyFreeze(wallet, 1), applySettle(wallet, bill, 1), applyForfeit(wallet, bill, 1)]) {
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.reason, /总额溢出/);
  }
});

test("unsafe 初始总额 + 空流水 → 拒绝（R185）", () => {
  // available 与 frozen 各自都是安全整数，但相加溢出：总额失真。
  const audit = auditLedgerConservation(
    { availableFen: Number.MAX_SAFE_INTEGER, frozenFen: Number.MAX_SAFE_INTEGER },
    [],
    new Map(),
  );
  assert.equal(audit.ok, false);
  assert.match(audit.violations.join("\n"), /初始钱包总额溢出/);
});

test("unsafe 初始总额 + 有流水 → 拒绝（R185）", () => {
  const audit = auditLedgerConservation(
    { availableFen: Number.MAX_SAFE_INTEGER, frozenFen: Number.MAX_SAFE_INTEGER },
    [{ kind: "freeze", amountFen: 1 }],
    new Map(),
  );
  assert.equal(audit.ok, false);
  assert.match(audit.violations.join("\n"), /初始钱包总额溢出/);
});
