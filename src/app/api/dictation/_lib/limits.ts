/**
 * A08 — 听写会话铸造限流（进程内固定窗口）
 *
 * 目标不是精确配额，而是「别让一个已登录会话无限换凭证把转写账单打穿」。
 * 生产多实例时上层还需网关限流；这里保证单实例下必有限制，且测试可重置。
 */
const MINT_WINDOW_MS = 60_000;
export const MINT_MAX_PER_WINDOW = 12;

const mintLog = new Map<string, number[]>();

export function allowDictationMint(userId: string, now = Date.now()): boolean {
  const recent = (mintLog.get(userId) ?? []).filter((at) => now - at < MINT_WINDOW_MS);
  if (recent.length >= MINT_MAX_PER_WINDOW) {
    mintLog.set(userId, recent);
    return false;
  }
  recent.push(now);
  mintLog.set(userId, recent);
  return true;
}

export function resetDictationMintLimiter(): void {
  mintLog.clear();
}
