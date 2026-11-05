#!/usr/bin/env tsx
/**
 * Recover the per-column values that the reference page encodes only as heatmap
 * fill colours.
 *
 *   tsx scripts/atlas-decode.ts --data data/atlas/demo/mjff/atlas-evidence.json \
 *     --dom docs/biomni-rebuild/evidence/rea-apps-20261027/dom/ui__app_mjff_t2t_parkinsons__iframe.html
 *
 * Add `--write` to rewrite the dataset. Without it the command is a dry run that
 * prints the fit statistics only.
 *
 * Method. Every dimension cell carries a single background colour and no text.
 * Ordering the distinct fills by luminance yields a position t in [0,1] for each
 * cell. The transfer from t to the published unit value is not published, so it is
 * fitted as a monotone piecewise-linear function whose K knots are constrained by
 * the rows' published weighted average (one equation per row). The residual of that
 * fit is reported and stored in method.decode so a reader can judge how far the
 * reconstruction can be trusted. This is an inference from the colour encoding, not
 * a value the reference product published.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { AtlasContractV2, AtlasTarget } from "../src/lib/atlas/evidence-contract";

type RGB = [number, number, number];
type Cell = { colour: RGB | null; text: string; missing: boolean };

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const write = args.includes("--write");
const MAX = 4 * 1024 * 1024;

function fail(message: string): never {
  console.error(`atlas-decode: ${message}`);
  process.exit(1);
}

const TAG = /<[^>]+>/g;
const strip = (html: string): string => html.replace(TAG, "").replace(/\s+/g, " ").trim();

function headerCells(html: string): string[] {
  const row = /<tr\b[^>]*>([\s\S]*?)<\/tr>/.exec(html);
  if (!row) return [];
  return [...row[1].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((match) => strip(match[1]));
}

function bodyRows(html: string): Cell[][] {
  const rows = [...html.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/g)];
  const out: Cell[][] = [];
  for (const match of rows) {
    const inner = match[2];
    const cells = [...inner.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/g)].map(([, cellAttrs, cellInner]) => {
      const rgb = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(cellAttrs);
      return {
        colour: rgb ? ([Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] as RGB) : null,
        text: strip(cellInner),
        missing: /null-cell|missing-assessed/.test(cellAttrs),
      } satisfies Cell;
    });
    if (cells.length > 0) out.push(cells);
  }
  return out;
}

const luminance = (c: RGB): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const keyOf = (c: RGB): string => c.join(",");

function solve(matrix: number[][], vector: number[]): number[] {
  const n = matrix.length;
  const m = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    if (pivot !== col) [m[col], m[pivot]] = [m[pivot], m[col]];
    if (Math.abs(m[col][col]) < 1e-12) m[col][col] = 1e-12;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = m[row][col] / m[col][col];
      if (!factor) continue;
      for (let k = col; k <= n; k += 1) m[row][k] -= factor * m[col][k];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/** Least squares projection onto the monotone cone (pool adjacent violators). */
function isotonic(values: number[]): number[] {
  const blocks: Array<{ sum: number; count: number }> = [];
  for (const value of values) {
    blocks.push({ sum: value, count: 1 });
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1];
      const previous = blocks[blocks.length - 2];
      if (previous.sum / previous.count <= last.sum / last.count) break;
      blocks.splice(blocks.length - 2, 2, { sum: previous.sum + last.sum, count: previous.count + last.count });
    }
  }
  return blocks.flatMap((block) => Array.from({ length: block.count }, () => block.sum / block.count));
}

/** Linear interpolation weights of `t` between the K evenly spaced knots. */
function basis(t: number, knots: number): Array<[number, number]> {
  const span = knots - 1;
  const position = Math.min(Math.max(t, 0), 1) * span;
  const low = Math.min(Math.floor(position), span - 1);
  const fraction = position - low;
  return fraction <= 0 ? [[low, 1]] : [[low, 1 - fraction], [low + 1, fraction]];
}

function pearson(xs: number[], ys: number[]): number {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i += 1) {
    num += (xs[i] - mx) * (ys[i] - my);
    dx += (xs[i] - mx) ** 2;
    dy += (ys[i] - my) ** 2;
  }
  return dx && dy ? num / Math.sqrt(dx * dy) : Number.NaN;
}

type Sample = { label: string; published: number; t: Array<number | null>; w: number[] };

function main(): void {
  const dataPath = resolve(flag("data") ?? "data/atlas/demo/mjff/atlas-evidence.json");
  const domPath = resolve(flag("dom") ?? "docs/biomni-rebuild/evidence/rea-apps-20261027/dom/ui__app_mjff_t2t_parkinsons__iframe.html");
  const knots = Number(flag("knots") ?? "21");
  if (!Number.isInteger(knots) || knots < 3 || knots > 41) fail("--knots must be an integer between 3 and 41");
  if (!existsSync(dataPath)) fail(`missing ${dataPath}`);
  if (!existsSync(domPath)) fail(`missing ${domPath} (the capture archive is not in every checkout)`);
  if (statSync(domPath).size > MAX) fail("capture exceeds 4 MiB");

  const contract = JSON.parse(readFileSync(dataPath, "utf8")) as AtlasContractV2;
  const domBytes = readFileSync(domPath);
  const html = domBytes.toString("utf8");
  const dimensions = contract.method.dimensions;

  const header = headerCells(html);
  const scoreColumn = header.findIndex((cell) => /weight(?:ed)?\s*(?:score|avg)/i.test(cell));
  if (scoreColumn < 0) fail("could not locate the published weighted-score column");
  const dimensionColumns = header.map((_, index) => index).filter((index) => index !== 0 && index !== scoreColumn);
  if (dimensionColumns.length !== dimensions.length) {
    fail(`capture has ${dimensionColumns.length} dimension columns but the dataset declares ${dimensions.length}`);
  }

  const rows = bodyRows(html).filter((cells) => cells.length === header.length);
  if (rows.length === 0) fail("no data rows parsed");

  // Palette of genuine data fills only; the un-assessed grey is a status colour.
  const palette = [...new Set(rows.flatMap((cells) => dimensionColumns
    .map((index) => cells[index])
    .filter((cell) => cell.colour && !cell.missing)
    .map((cell) => keyOf(cell.colour as RGB))))]
    .map((key) => key.split(",").map(Number) as RGB)
    .sort((a, b) => luminance(b) - luminance(a) || keyOf(a).localeCompare(keyOf(b)));
  if (palette.length < 2) fail("the capture needs at least two distinct fills to decode");
  const position = new Map(palette.map((colour, index) => [keyOf(colour), index / (palette.length - 1)]));

  const weights = dimensions.map((dimension) => dimension.weight);
  const samples: Sample[] = [];
  let excluded = 0;
  for (const cells of rows) {
    const published = Number(cells[scoreColumn].text);
    if (!Number.isFinite(published)) continue;
    const t = dimensionColumns.map((index) => {
      const cell = cells[index];
      if (!cell.colour || cell.missing) { if (cell.missing) excluded += 1; return null; }
      return position.get(keyOf(cell.colour)) ?? null;
    });
    samples.push({ label: strip(cells[0].text), published, t, w: weights });
  }
  if (samples.length < knots) fail(`need at least ${knots} rows to fit ${knots} knots`);

  const design = samples.map((sample) => {
    const denominator = sample.t.reduce<number>((sum, value, index) => (value === null ? sum : sum + sample.w[index]), 0);
    if (denominator <= 0) fail(`row ${sample.label} has no decodable cell`);
    return { denominator, sample };
  });

  const ata = Array.from({ length: knots }, () => new Array<number>(knots).fill(0));
  const atb = new Array<number>(knots).fill(0);
  for (const { denominator, sample } of design) {
    const row = new Array<number>(knots).fill(0);
    sample.t.forEach((value, index) => {
      if (value === null) return;
      for (const [knot, share] of basis(value, knots)) row[knot] += (sample.w[index] * share) / denominator;
    });
    for (let i = 0; i < knots; i += 1) {
      atb[i] += row[i] * sample.published;
      for (let j = 0; j < knots; j += 1) ata[i][j] += row[i] * row[j];
    }
  }
  for (let i = 0; i < knots; i += 1) ata[i][i] += 1e-8;

  const free = solve(ata, atb);

  /**
   * Project onto the feasible set {0 <= φ_0 <= … <= φ_{K-1} <= 1}. Clipping and
   * pooling are alternated because either one alone can undo the other.
   */
  const project = (values: number[]): number[] => {
    let current = values;
    for (let round = 0; round < 12; round += 1) {
      const monotone = isotonic(current.map((value) => Math.min(1, Math.max(0, value))));
      const moved = monotone.some((value, index) => Math.abs(value - current[index]) > 1e-12);
      current = monotone;
      if (!moved) break;
    }
    return current;
  };

  // Projected gradient rather than PAVA on the unconstrained solution: the fit is
  // weighted per row, and pooling without that metric flattens the curve.
  const lipschitz = Math.max(...ata.map((row) => row.reduce((sum, value) => sum + Math.abs(value), 0)));
  const step = 1 / lipschitz;
  let transfer = project(free);
  for (let iteration = 0; iteration < 40_000; iteration += 1) {
    const gradient = ata.map((row, i) => row.reduce((sum, value, j) => sum + value * transfer[j], 0) - atb[i]);
    const next = project(transfer.map((value, i) => value - step * gradient[i]));
    const delta = next.reduce((max, value, i) => Math.max(max, Math.abs(value - transfer[i])), 0);
    transfer = next;
    if (delta < 1e-11) break;
  }
  const at = (t: number): number => basis(t, knots).reduce((sum, [knot, share]) => sum + share * transfer[knot], 0);

  const decode = (sample: Sample): Array<number | null> =>
    sample.t.map((value) => (value === null ? null : Math.round(at(value) * 1000) / 1000));

  const reconstructed = samples.map((sample) => {
    const values = decode(sample);
    let numerator = 0;
    let denominator = 0;
    values.forEach((value, index) => {
      if (value === null) return;
      numerator += sample.w[index] * value;
      denominator += sample.w[index];
    });
    return denominator > 0 ? numerator / denominator : Number.NaN;
  });
  const published = samples.map((sample) => sample.published);
  const residuals = reconstructed.map((value, index) => value - published[index]);
  const rmse = Math.sqrt(residuals.reduce((sum, value) => sum + value * value, 0) / residuals.length);
  const maxAbs = residuals.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  const r = pearson(reconstructed, published);

  console.log(JSON.stringify({
    capture: { path: domPath, sha256: createHash("sha256").update(domBytes).digest("hex") },
    dataset: dataPath,
    rows: samples.length,
    dimensions: dimensions.length,
    paletteColours: palette.length,
    excludedFills: excluded,
    knots,
    fit: { pearson: Number(r.toFixed(6)), rmse: Number(rmse.toFixed(6)), maxAbs: Number(maxAbs.toFixed(6)) },
    transfer: transfer.map((value, index) => [Number((index / (knots - 1)).toFixed(3)), Number(value.toFixed(4))]),
  }, null, 2));

  if (!write) {
    console.log("\n(dry run; add --write to rewrite the dataset)");
    return;
  }

  const byLabel = new Map(samples.map((sample) => [sample.label, decode(sample)]));
  let filled = 0;
  const targets: AtlasTarget[] = contract.targets.map((target) => {
    const values = byLabel.get(target.label);
    if (!values) return { ...target, values: {}, missing: dimensions.map((dimension) => dimension.id) };
    const record: Record<string, number | null> = {};
    const missing: string[] = [];
    dimensions.forEach((dimension, index) => {
      const value = values[index];
      if (value === null) missing.push(dimension.id);
      else { record[dimension.id] = value; filled += 1; }
    });
    return { ...target, values: record, missing };
  });

  const unmatched = contract.targets.filter((target) => !byLabel.has(target.label)).map((target) => target.label);
  if (unmatched.length > 0) fail(`capture has no row for: ${unmatched.slice(0, 5).join(", ")}`);

  const next: AtlasContractV2 = {
    ...contract,
    citations: [
      ...contract.citations.filter((citation) => citation.id !== "cap-mjff-dashboard"),
      {
        id: "cap-mjff-dashboard",
        sourceId: "biomni-capture",
        version: contract.dataset.version,
        locator: "docs/biomni-rebuild/evidence/rea-apps-20261027/dom/ui__app_mjff_t2t_parkinsons__iframe.html",
        retrievedAt: "2026-10-27T00:00:00Z",
      },
    ],
    evidence: [
      ...contract.evidence.filter((item) => item.id !== "ev-decode-transfer"),
      {
        id: "ev-decode-transfer",
        assertion: `逐列数值由抓证热图色块反解：按亮度排序得色阶位置，再用单调分段线性传递函数标定，以 ${samples.length} 行已发布加权均分为约束拟合，残差 RMSE ${rmse.toFixed(4)}、最大偏差 ${maxAbs.toFixed(4)}。这是从颜色编码推断的近似值，不是参考产品发布的数值。`,
        citationIds: ["cap-mjff-dashboard"],
        gaps: ["色阶到数值的映射未公开，属推断；单格误差大于行级残差，不宜用于逐格精确比较。"],
        confidence: "low",
      },
    ],
    targets,
    method: {
      ...contract.method,
      valueSource: "colormap_decoded",
      normalization: "min_max",
      denominator: `分母为可解码列的权重之和（exclude_missing）；逐列值由热图色阶反解，行级残差 RMSE ${rmse.toFixed(4)}。`,
      decode: {
        basis: "heatmap_palette",
        capturePath: "docs/biomni-rebuild/evidence/rea-apps-20261027/dom/ui__app_mjff_t2t_parkinsons__iframe.html",
        captureSha256: createHash("sha256").update(domBytes).digest("hex"),
        paletteColours: palette.length,
        excludedFills: excluded,
        transfer: transfer.map((value, index) => [Number((index / (knots - 1)).toFixed(3)), Number(value.toFixed(4))] as [number, number]),
        fit: {
          rows: samples.length,
          pearson: Number(r.toFixed(6)),
          rmse: Number(rmse.toFixed(6)),
          maxAbs: Number(maxAbs.toFixed(6)),
        },
      },
    },
  };

  writeFileSync(dataPath, `${JSON.stringify(next, null, 2)}\n`);
  console.log(JSON.stringify({ written: dataPath, targets: targets.length, values: filled, unmatched: 0 }, null, 2));
}

main();
