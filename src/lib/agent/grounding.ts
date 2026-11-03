/**
 * Numeric grounding guard for 智生.
 *
 * Why this exists
 * ---------------
 * Any reply that reports a *computed* statistic is produced by an LLM from a
 * JSON facts blob. The prompt asks the model not to invent numbers — but a
 * prompt is a request, not a guarantee. A model that has seen a well-known
 * public dataset before can confidently restate a memorised figure (e.g. "the
 * airway set has 64,102 genes") while looking straight at a file whose real
 * shape is different, and nothing in the old pipeline could tell the
 * difference: the text went to the user verbatim.
 *
 * This module turns that request into a *mechanism*:
 *
 *   1. `factsFrom*` builds the set of numbers the deterministic profiler
 *      actually computed.
 *   2. `extractNumbers` pulls every number the model wrote.
 *   3. `guard` accepts a number only if it is traceable to a computed fact —
 *      directly, as a documented structural index, or as an arithmetic
 *      combination of facts (sum / difference / ratio / percentage).
 *
 * An ungrounded reply is rejected as a whole. The caller substitutes the
 * deterministic fallback text, so a fabricated statistic can never reach the
 * user. Rejection is total rather than surgical on purpose: if one number was
 * invented, the surrounding sentence is not trustworthy either.
 */

import type { FileProfile } from "@/lib/data/profile";

export type Fact = { label: string; value: number };

/**
 * `sigDigits` is how many significant digits the model actually wrote for this
 * number — the key to letting it round without letting it drift. "6.4 万" is
 * two significant digits, so it is allowed to be off by half a unit in the last
 * place it *chose* to write (±500 around 64000); "64,102" is five, so it must be
 * exact (±0.5).
 */
export type NumberHit = { raw: string; value: number; index: number; sigDigits: number };

export type GroundingVerdict =
  | { ok: true; checked: number; allowed: number }
  | { ok: false; reason: string; orphans: NumberHit[] };

/**
 * Numbers a model may use for *structure* rather than measurement: "第 2 行",
 * "第 3 个文件", "前 5 行". Kept deliberately small so it cannot mask a real
 * fabricated count (genomic counts are essentially never ≤ 20).
 */
export const STRUCTURAL_MAX = 20;

/** Conventional statistical thresholds — clip levels, not measurements. */
export const STAT_CONSTANTS = [0.05, 0.01, 0.001, 0.0001];

/** CJK magnitude suffixes, so "6.4 万" is compared as 64000. */
const CJK_SCALE: Record<string, number> = { 万: 1e4, 千: 1e3, 百: 1e2, 亿: 1e8 };

/**
 * A number, not part of a longer identifier.
 *
 * The look-around guards are what keep gene/sample/skill identifiers intact:
 * `ENSG00000000003`, `SRR1039508`, `log2FC`, `MACS2` must not contribute a
 * numeric token, or every reply mentioning a gene ID would be rejected.
 */
const NUM_RE = /(?<![A-Za-z0-9_.])(\d[\d,]*(?:\.\d+)?)(?![A-Za-z0-9_])/g;

function parseHit(raw: string, rest: string): number {
  const n = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(n)) return NaN;
  // "6.4 万" / "640 千" carry their magnitude in the following character.
  const scaled = rest.match(/^\s*([万千百亿])/);
  return scaled ? n * CJK_SCALE[scaled[1]] : n;
}

/** Significant digits in the written token ("64,102"→5, "6.4"→2, "0.05"→1). */
export function countSigDigits(token: string): number {
  const digits = token
    .replace(/[,\s]/g, "")
    .replace(/^[-+]/, "")
    .replace(/\./g, "")
    .replace(/^0+/, "");
  return digits.length || 1;
}

/**
 * Half a unit in the last significant place the model chose to write.
 *
 * This is what fixes the failure that let a memorised figure through: an
 * allowance built from facts contains derived ratios (e.g. 63677/9×100 =
 * 63677.78), and a flat 1% tolerance on *that* value opened a ±637 window wide
 * enough to admit an unrelated 64,102. Tying tolerance to the reply's own
 * precision closes it — five significant digits means the claim must be exact.
 */
export function toleranceFor(hit: NumberHit): number {
  const v = Math.abs(hit.value);
  if (v === 0) return 1e-9;
  const exponent = Math.floor(Math.log10(v));
  return Math.max(0.5 * Math.pow(10, exponent + 1 - hit.sigDigits), 1e-9);
}

/** Every standalone number in `text`, normalised (commas stripped, scales applied). */
export function extractNumbers(text: string): NumberHit[] {
  const hits: NumberHit[] = [];
  for (const m of text.matchAll(NUM_RE)) {
    const raw = m[1];
    const index = m.index ?? 0;
    const value = parseHit(raw, text.slice(index + m[0].length));
    if (Number.isFinite(value)) hits.push({ raw, value, index, sigDigits: countSigDigits(raw) });
  }
  return hits;
}

function push(set: Set<number>, v: number) {
  if (Number.isFinite(v) && Math.abs(v) < 1e15) set.add(Number(v.toFixed(6)));
}

/**
 * Build the allowance set: facts, derivable arithmetic, structural indices,
 * statistical constants, and anything the *user* wrote (quoting the user back
 * is always grounded).
 */
export function buildAllowance(facts: Fact[], opts: { query?: string } = {}): Set<number> {
  const set = new Set<number>();
  const base: number[] = [];

  for (const f of facts) {
    push(set, f.value);
    base.push(f.value);
  }
  for (let i = 0; i <= STRUCTURAL_MAX; i++) push(set, i);
  for (const c of STAT_CONSTANTS) push(set, c);
  if (opts.query) for (const h of extractNumbers(opts.query)) push(set, h.value);

  // Depth-1 combinations between facts: this is what makes "8 样本" from
  // samples=8, "共 509424 列值" (8 × 63677 + header) or "占 50%" (4/8) legal
  // without opening the door to an unrelated memorised figure.
  const pairs = [...base, ...base.map((v) => v)];
  for (let i = 0; i < pairs.length; i++) {
    for (let j = i + 1; j < pairs.length; j++) {
      const a = pairs[i];
      const b = pairs[j];
      push(set, a + b);
      push(set, a - b);
      push(set, b - a);
      if (b !== 0) push(set, a / b);
      if (a !== 0) push(set, b / a);
      push(set, a * b);
      if (b !== 0) push(set, (a / b) * 100);
      if (a !== 0) push(set, (b / a) * 100);
    }
  }
  // Depth-2 sums (three facts), covering "总行数 = 基因 + 样本 + 表头" style maths.
  for (let i = 0; i < base.length; i++) {
    for (let j = i + 1; j < base.length; j++) {
      for (let k = j + 1; k < base.length; k++) push(set, base[i] + base[j] + base[k]);
    }
  }
  return set;
}

/** Tolerance lets the model round ("约 6.4 万") without letting it drift. */
function within(value: number, allowed: number, tol: number): boolean {
  return Math.abs(value - allowed) <= tol;
}

/**
 * Verify every number in `text` against the allowance.
 *
 * @param text   the model's reply
 * @param facts  numbers the deterministic layer computed
 * @param opts.query  the user's own words (their numbers are always grounded)
 */
export function guard(text: string, facts: Fact[], opts: { query?: string } = {}): GroundingVerdict {
  const hits = extractNumbers(text);
  if (!hits.length) return { ok: true, checked: 0, allowed: 0 };

  const allowance = buildAllowance(facts, opts);
  const allowed = [...allowance];
  const orphans = hits.filter((h) => {
    const tol = toleranceFor(h);
    return !allowed.some((a) => within(h.value, a, tol));
  });

  if (orphans.length) {
    return {
      ok: false,
      reason:
        `回复中出现无法从已计算事实推导的数字：${orphans.map((o) => o.raw).join("、")}。` +
        `允许的数字：${facts.map((f) => `${f.label}=${f.value}`).join(", ")}（及其算术组合）。`,
      orphans,
    };
  }
  return { ok: true, checked: hits.length, allowed: allowance.size };
}

/**
 * Facts the 数据体检 path computes. Only what the profiler actually counted —
 * never a value copied from a dataset's published description.
 */
export function factsFromDataReport(input: {
  profiles: FileProfile[];
  crossIssues: { level: string; message: string }[];
  readyFor: string[];
}): Fact[] {
  const facts: Fact[] = [];
  for (const p of input.profiles) {
    facts.push({ label: `${p.name}.rows`, value: p.rows });
    facts.push({ label: `${p.name}.cols`, value: p.cols });
    if (p.samples) facts.push({ label: `${p.name}.samples`, value: p.samples.length });
    if (p.groups) {
      for (const [g, n] of Object.entries(p.groups)) facts.push({ label: `${p.name}.group.${g}`, value: n });
    }
    facts.push({ label: `${p.name}.errors`, value: p.issues.filter((i) => i.level === "error").length });
    facts.push({ label: `${p.name}.warns`, value: p.issues.filter((i) => i.level === "warn").length });
  }
  facts.push({ label: "files", value: input.profiles.length });
  facts.push({ label: "crossIssues", value: input.crossIssues.length });
  facts.push({ label: "readyFor", value: input.readyFor.length });
  return facts;
}
