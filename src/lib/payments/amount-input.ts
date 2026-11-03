export type CnyAmountResult =
  | { ok: true; amountFen: number }
  | { ok: false; error: string };

/** Parse an untrimmed canonical yuan string without floating-point rounding. */
export function parseCnyAmount(value: string): CnyAmountResult {
  if (typeof value !== "string" || value.length === 0) {
    return { ok: false, error: "请输入充值金额（人民币元）" };
  }
  // 50000.00 is the longest accepted amount; bound input before numeric parsing.
  if (value.length > 8 || !/^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$/.test(value)) {
    return { ok: false, error: "请输入规范金额，最多两位小数，不含空格或其他符号" };
  }
  const [yuan, decimals = ""] = value.split(".");
  const amountFen = BigInt(yuan) * BigInt(100) + BigInt(decimals.padEnd(2, "0"));
  if (amountFen < BigInt(100) || amountFen > BigInt(5_000_000)) {
    return { ok: false, error: "单笔充值金额须为人民币 1.00 至 50,000.00 元" };
  }
  return { ok: true, amountFen: Number(amountFen) };
}
