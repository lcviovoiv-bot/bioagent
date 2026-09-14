/** 1 积分 = ¥1.00 = 100 fen */
export const FEN_PER_CREDIT = 100;
export const FEN_PER_CORE_HOUR = 5; // ¥0.05
export const ESTIMATE_BUFFER = 1.3;
export const PLOT_PRICE_FEN = 40;
export const BULK_RNASEQ_PER_SAMPLE_FEN = 600;
export const BIOGENIUS_PRICE_FEN = 800;

export function creditsFromFen(fen: number): string {
  return (fen / FEN_PER_CREDIT).toFixed(2);
}

export function fenFromCredits(credits: number): number {
  return Math.round(credits * FEN_PER_CREDIT);
}

export function coreHourFen(cpus: number, seconds: number): number {
  return Math.ceil((cpus * seconds * FEN_PER_CORE_HOUR) / 3600);
}

export function estimateFrozenFen(input: {
  pipelinePriceFen: number;
  cpus: number;
  timeSec: number;
  tokenEstimateFen?: number;
}): number {
  const bufferedCompute = Math.ceil(coreHourFen(input.cpus, input.timeSec) * ESTIMATE_BUFFER);
  const wallCap = coreHourFen(input.cpus, input.timeSec);
  const token = input.tokenEstimateFen ?? 0;
  return Math.max(bufferedCompute, wallCap) + token + input.pipelinePriceFen;
}
