export const MAX_DISCOUNT_PERCENT = 90;

export function clampDiscountPercent(n: unknown) {
  const v = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(MAX_DISCOUNT_PERCENT, Math.round(v)));
}

export function salePriceFen(priceFen: number, discountPercent: number) {
  const d = clampDiscountPercent(discountPercent);
  if (d <= 0) return priceFen;
  return Math.round((priceFen * (100 - d)) / 100);
}
