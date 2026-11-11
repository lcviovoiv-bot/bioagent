/**
 * pixel-diff 公共小工具。
 * 无第三方依赖：只用 Node 内置模块，保证在捕获镜像内外都能跑。
 */

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function round(value, digits = 4) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * 给任意 promise 加超时；超时抛错，避免 CDP 卡死整个抓取批次。
 */
export function withTimeout(promise, ms, label = "操作") {
  if (!Number.isFinite(ms) || ms <= 0) return promise;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}超时（${ms}ms）`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function formatNumber(value, digits = 2) {
  return Number(value).toFixed(digits);
}
