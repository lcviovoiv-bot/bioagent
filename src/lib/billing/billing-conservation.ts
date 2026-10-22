/**
 * T26 — 计费限额与补偿收口（合同层）
 *
 * 冻结「唯一权威 / 重复·取消·超时账本守恒 / 资源上限在调度前生效」三项不变量。
 * 本层是纯判定合同，独立于 Prisma 运行时，把钱包/账单的守恒规则提取成可测试的纯函数：
 * 任何 freeze / settle / forfeit 序列都必须满足「available + frozen 守恒」，
 * 且重复结算不得二次扣费、资源上限必须在调度（freeze）前生效。
 *
 * 与既有代码分工：
 *  - `src/lib/billing/wallet.ts` 的 freezeForJob / settleBill / forfeitBill 是运行时实现
 *  - `src/lib/billing/watchdog.ts` 负责欠费熔断
 *  - 本层冻结「记账守恒」的数学不变量，是可独立于数据库验证的合同。
 */

/** 钱包状态（分，非负安全整数）。available + frozen 必须守恒。 */
export interface WalletState {
  availableFen: number;
  frozenFen: number;
}

/**
 * 金额合法性校验：分（fen）必须是非负安全整数。
 * 拒绝 NaN / Infinity / -Infinity / 小数 / 超出安全整数范围的值。
 */
export function isValidFen(v: number): boolean {
  return typeof v === "number" && Number.isFinite(v) && Number.isSafeInteger(v) && v >= 0;
}

/** 校验钱包状态：两个字段都必须是非负安全整数。 */
export function validateWallet(w: WalletState): string | null {
  if (!isValidFen(w.availableFen)) return `钱包 availableFen 非法：${w.availableFen}`;
  if (!isValidFen(w.frozenFen)) return `钱包 frozenFen 非法：${w.frozenFen}`;
  return null;
}

/** 校验账单：冻结额与实扣额都必须是非负安全整数。 */
export function validateBill(bill: Bill): string | null {
  if (!isValidFen(bill.frozenFen)) return `账单 ${bill.id} frozenFen 非法：${bill.frozenFen}`;
  if (!isValidFen(bill.actualFen)) return `账单 ${bill.id} actualFen 非法：${bill.actualFen}`;
  return null;
}

/** 账单状态机。 */
export type BillStatus = "running" | "settled" | "forfeit";

/** 账单。 */
export interface Bill {
  id: string;
  jobId: string;
  frozenFen: number;
  actualFen: number;
  status: BillStatus;
}

/**
 * 守恒不变量：available + frozen 的总和，在任何合法操作前后保持不变。
 * 这是「唯一权威」的数学表达 —— 钱不会凭空多出或消失，只在 available ↔ frozen 之间转移，
 * 或从 frozen 里扣除作为实际扣费（此时总和减少扣费额，但减少额 == 实际扣费额）。
 */
export function totalFen(w: WalletState): number {
  return w.availableFen + w.frozenFen;
}

/**
 * 总额安全求和：available + frozen。两个非负安全整数相加可能超出
 * Number.MAX_SAFE_INTEGER（得到 unsafe integer）。本函数在溢出时返回 null，
 * 由调用方 fail-closed 拒绝，而不是把溢出的 unsafe integer 当作合法总额。
 */
export function safeTotalFen(w: WalletState): number | null {
  const sum = w.availableFen + w.frozenFen;
  return Number.isSafeInteger(sum) ? sum : null;
}

/**
 * 预冻结（freeze）：从 available 转 frozen。
 * 资源上限在调度前生效 —— 若 available < 需要冻结额，必须拒绝（不产生部分冻结）。
 */
export function applyFreeze(
  w: WalletState,
  freezeFen: number,
): { ok: true; next: WalletState } | { ok: false; reason: string } {
  const walletErr = validateWallet(w);
  if (walletErr) return { ok: false, reason: walletErr };
  if (!isValidFen(freezeFen)) return { ok: false, reason: `冻结额非法：${freezeFen}` };
  if (w.availableFen < freezeFen) {
    return { ok: false, reason: `余额不足：需冻结 ${freezeFen} 分，可用 ${w.availableFen} 分` };
  }
  const next: WalletState = {
    availableFen: w.availableFen - freezeFen,
    frozenFen: w.frozenFen + freezeFen,
  };
  // 冻结结果仍可能是非法值：frozenFen + freezeFen 相加可溢出 MAX_SAFE_INTEGER
  // （例如 frozenFen 已接近安全整数上限时，+1 即得 unsafe integer）。结果字段
  // 必须再次经过合法性校验，而非把溢出的 unsafe integer 当作合法余额返回。
  const nextErr = validateWallet(next);
  if (nextErr) return { ok: false, reason: `冻结结果非法：${nextErr}` };
  if (safeTotalFen(w) === null || safeTotalFen(next) === null) return { ok: false, reason: "钱包总额溢出" };
  return { ok: true, next };
}

/**
 * 结算（settle）：从 frozen 里扣 actual（上限为 frozen），剩余 frozen 退回 available。
 * 重复结算不得二次扣费：若账单已非 running，直接返回原状态。
 */
export function applySettle(
  w: WalletState,
  bill: Bill,
  actualFen: number,
): { ok: true; next: WalletState; bill: Bill; charge: number; refund: number } | { ok: false; reason: string } {
  const walletErr = validateWallet(w);
  if (walletErr) return { ok: false, reason: walletErr };
  const billErr = validateBill(bill);
  if (billErr) return { ok: false, reason: billErr };
  if (!isValidFen(actualFen)) return { ok: false, reason: `结算额非法：${actualFen}` };
  if (bill.status !== "running") {
    return { ok: false, reason: `账单 ${bill.id} 已 ${bill.status}，重复结算被拒绝` };
  }
  // 账单冻结额不得大于钱包实际冻结额（否则说明账本不一致，拒绝而非用 Math.max 掩盖）。
  if (bill.frozenFen > w.frozenFen) {
    return { ok: false, reason: `账单 ${bill.id} 冻结额 ${bill.frozenFen} 大于钱包实际冻结额 ${w.frozenFen}，账本不一致` };
  }
  const charge = Math.min(actualFen, bill.frozenFen);
  const refund = bill.frozenFen - charge;
  const next: WalletState = {
    availableFen: w.availableFen + refund,
    frozenFen: w.frozenFen - bill.frozenFen,
  };
  // 运算结果仍可能是非法值：两个安全整数相加可溢出（R185-1）。结果字段
  // 必须再次经过合法性校验，而非把溢出的 unsafe integer 当作合法余额返回。
  const nextErr = validateWallet(next);
  if (nextErr) return { ok: false, reason: `结算结果非法：${nextErr}` };
  if (safeTotalFen(w) === null || safeTotalFen(next) === null) return { ok: false, reason: "钱包总额溢出" };
  return {
    ok: true,
    next,
    bill: { ...bill, actualFen: charge, status: "settled" },
    charge,
    refund,
  };
}

/**
 * 熔断（forfeit）：与 settle 类似，但语义是「欠费熔断」，同样不得二次扣费、不得清零可用余额。
 */
export function applyForfeit(
  w: WalletState,
  bill: Bill,
  actualFen: number,
): { ok: true; next: WalletState; bill: Bill; charge: number } | { ok: false; reason: string } {
  const walletErr = validateWallet(w);
  if (walletErr) return { ok: false, reason: walletErr };
  const billErr = validateBill(bill);
  if (billErr) return { ok: false, reason: billErr };
  if (!isValidFen(actualFen)) return { ok: false, reason: `熔断额非法：${actualFen}` };
  if (bill.status !== "running") {
    return { ok: false, reason: `账单 ${bill.id} 已 ${bill.status}，重复熔断被拒绝` };
  }
  if (bill.frozenFen > w.frozenFen) {
    return { ok: false, reason: `账单 ${bill.id} 冻结额 ${bill.frozenFen} 大于钱包实际冻结额 ${w.frozenFen}，账本不一致` };
  }
  const charge = Math.min(actualFen, bill.frozenFen);
  const refund = bill.frozenFen - charge;
  const next: WalletState = {
    availableFen: w.availableFen + refund,
    frozenFen: w.frozenFen - bill.frozenFen,
  };
  const nextErr = validateWallet(next);
  if (nextErr) return { ok: false, reason: `熔断结果非法：${nextErr}` };
  if (safeTotalFen(w) === null || safeTotalFen(next) === null) return { ok: false, reason: "钱包总额溢出" };
  return {
    ok: true,
    next,
    bill: { ...bill, actualFen: charge, status: "forfeit" },
    charge,
  };
}

/**
 * 账本守恒审计：给定一个操作序列（freeze/settle/forfeit 的语义记录），
 * 校验「总账守恒」—— 任何时刻 available + frozen + 已扣费（累计 charge）恒等于初始总和。
 *
 * 这里用「累计已扣费」追踪从 frozen 里永久扣除的部分，因此守恒式是：
 *   available + frozen + cumCharge == 初始 available + 初始 frozen。
 */
export interface LedgerEntry {
  kind: "freeze" | "settle" | "forfeit";
  amountFen: number;
  billId?: string;
}

export function auditLedgerConservation(
  initial: WalletState,
  entries: LedgerEntry[],
  bills: Map<string, Bill>,
): { ok: boolean; violations: string[]; final: WalletState; cumCharge: number } {
  // 入口先校验初始钱包：空流水（entries=[]）也不能跳过初始态校验（R185-2）。
  // 否则 NaN/非法初始钱包 + 零记录会被误判为守恒。
  const violations: string[] = [];
  const initialErr = validateWallet(initial);
  if (initialErr) {
    return { ok: false, violations: [`初始钱包非法：${initialErr}`], final: { ...initial }, cumCharge: 0 };
  }
  // 初始总额必须保持安全整数：available + frozen 相加溢出即拒绝（R185 总额溢出）。
  // 不能只校验各输入字段，否则「unsafe 初始总额 + 空流水」会被误判为守恒。
  const initialTotal = safeTotalFen(initial);
  if (initialTotal === null) {
    return {
      ok: false,
      violations: [`初始钱包总额溢出：available(${initial.availableFen}) + frozen(${initial.frozenFen}) 超出安全整数范围`],
      final: { ...initial },
      cumCharge: 0,
    };
  }
  // 克隆账单 Map：审计只读地检查守恒，不得改写调用方的账单（结算会把 bill 状态
  // 改成 settled，但审计的职责是验证而不是落库）。用副本承载结算副作用。
  const workingBills = new Map(bills);

  let w: WalletState = { ...initial };
  let cumCharge = 0;

  for (const e of entries) {
    // 枚举合法性门禁：非法 kind 的流水记录不得被静默跳过，否则账本里混入
    // 伪造/垃圾记录也不会被审计发现（fail-open）。这里显式记为违规。
    if (e.kind !== "freeze" && e.kind !== "settle" && e.kind !== "forfeit") {
      violations.push(`非法流水类型「${e.kind}」：不在 freeze/settle/forfeit 枚举内`);
      continue;
    }
    if (e.kind === "freeze") {
      const r = applyFreeze(w, e.amountFen);
      if (r.ok === false) violations.push(`freeze 失败：${r.reason}`);
      else w = r.next;
    } else if (e.kind === "settle" || e.kind === "forfeit") {
      const bill = e.billId ? workingBills.get(e.billId) : undefined;
      if (!bill) {
        violations.push(`${e.kind} 找不到账单 ${e.billId}`);
        continue;
      }
      if (e.kind === "settle") {
        const r = applySettle(w, bill, e.amountFen);
        if (r.ok === false) {
          violations.push(`settle 失败：${r.reason}`);
          continue;
        }
        w = r.next;
        workingBills.set(bill.id, r.bill);
        cumCharge += r.charge;
      } else {
        const r = applyForfeit(w, bill, e.amountFen);
        if (r.ok === false) {
          violations.push(`forfeit 失败：${r.reason}`);
          continue;
        }
        w = r.next;
        workingBills.set(bill.id, r.bill);
        cumCharge += r.charge;
      }
    }

    // 守恒校验：available + frozen + cumCharge 恒等于初始总和。
    // 用安全求和：任何一步的总额或累计 charge 溢出安全整数范围，都说明账本失真，
    // 必须记为违规（不能只靠 number 加法比较，溢出会掩盖不守恒）。
    const currentTotal = safeTotalFen(w);
    const currentWithCharge =
      currentTotal === null
        ? null
        : Number.isSafeInteger(currentTotal + cumCharge)
          ? currentTotal + cumCharge
          : null;
    if (currentTotal === null || currentWithCharge === null) {
      violations.push(
        `账本总额溢出：available(${w.availableFen}) + frozen(${w.frozenFen}) + cumCharge(${cumCharge}) 超出安全整数范围`,
      );
    } else if (currentWithCharge !== initialTotal) {
      violations.push(
        `账本不守恒：available(${w.availableFen}) + frozen(${w.frozenFen}) + cumCharge(${cumCharge}) != 初始总和(${initialTotal})`,
      );
    }
  }

  return { ok: violations.length === 0, violations, final: w, cumCharge };
}
