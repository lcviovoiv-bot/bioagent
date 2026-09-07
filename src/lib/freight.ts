export const TAX_RATE = 0.13;

export type FreightItem = { coldChain?: boolean; hazardous?: boolean; kind: string };

export function freightFor(items: FreightItem[]) {
  const hasTest = items.some((i) => i.kind === "test");
  if (hasTest && items.every((i) => i.kind === "test")) return 0;
  const cold = items.some((i) => i.coldChain);
  const hazard = items.some((i) => i.hazardous);
  let f = 1200;
  if (cold) f = 3500;
  if (hazard) f += 2300;
  return f;
}

export function freightDetail(items: FreightItem[]) {
  const fen = freightFor(items);
  const parts: string[] = [];
  if (fen === 0) {
    return { fen, totalFen: fen, parts: ["检测委托无实物运费"], note: "检测服务无运费" };
  }
  const cold = items.some((i) => i.coldChain);
  const hazard = items.some((i) => i.hazardous);
  if (cold) {
    parts.push("冷链 ¥35.00");
  } else {
    parts.push("基础运费 ¥12.00");
  }
  if (hazard) parts.push("危化附加 ¥23.00");
  return { fen, totalFen: fen, parts, note: parts.join(" + ") };
}

export function quoteTotals(subtotalFen: number, freightFen: number) {
  const taxFen = Math.round((subtotalFen + freightFen) * TAX_RATE);
  const totalFen = subtotalFen + freightFen + taxFen;
  return { subtotalFen, freightFen, taxFen, totalFen };
}

export function freightNoteFromFen(fen: number) {
  if (fen === 0) return "检测服务无运费";
  if (fen === 1200) return "基础运费 ¥12.00";
  if (fen === 3500) return "¥35.00（冷链，或常温基础+危化附加）";
  if (fen === 5800) return "冷链 ¥35.00 + 危化附加 ¥23.00";
  return `运费 ${yuanish(fen)}`;
}

function yuanish(fen: number) {
  return `¥${(fen / 100).toFixed(2)}`;
}
