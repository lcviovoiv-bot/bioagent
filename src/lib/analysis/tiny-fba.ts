/**
 * Tiny stoichiometric FBA: bounded linear program, in-process simplex.
 * Genome-scale models, kinetic laws, and missing bounds are rejected by the caller.
 * There is no COBRApy / scipy fallback — if this solver cannot finish, the SKU refuses.
 */

const EPS = 1e-8;
const BOUND = 10_000;

export type TinyLpStatus = "optimal" | "infeasible" | "unbounded" | "failed";

export type TinyLp = {
  status: TinyLpStatus;
  objective: number;
  flux: number[];
};

type Tableau = {
  t: number[][];
  basis: number[];
  nStruct: number;
  nAll: number;
};

function pivot(tab: Tableau, enter: number, leave: number) {
  const row = tab.t[leave];
  const piv = row[enter];
  const width = tab.nAll + 1;
  for (let j = 0; j < width; j++) row[j] /= piv;
  for (let i = 0; i < tab.t.length; i++) {
    if (i === leave) continue;
    const factor = tab.t[i][enter];
    if (Math.abs(factor) <= EPS) continue;
    for (let j = 0; j < width; j++) tab.t[i][j] -= factor * row[j];
  }
  tab.basis[leave] = enter;
}

function optimize(tab: Tableau, cost: number[], structuralOnly: boolean): TinyLpStatus {
  const m = tab.t.length;
  const limit = structuralOnly ? tab.nStruct : tab.nAll;
  for (let iter = 0; iter < 500; iter++) {
    let enter = -1;
    for (let j = 0; j < limit; j++) {
      let dual = 0;
      for (let i = 0; i < m; i++) dual += cost[tab.basis[i]] * tab.t[i][j];
      if (cost[j] - dual > EPS) {
        enter = j;
        break;
      }
    }
    if (enter < 0) return "optimal";
    let leave = -1;
    let best = Infinity;
    for (let i = 0; i < m; i++) {
      const col = tab.t[i][enter];
      if (col <= EPS) continue;
      const ratio = tab.t[i][tab.nAll] / col;
      if (ratio < best - 1e-12 || (Math.abs(ratio - best) <= 1e-12 && (leave < 0 || tab.basis[i] < tab.basis[leave]))) {
        best = ratio;
        leave = i;
      }
    }
    if (leave < 0) return "unbounded";
    pivot(tab, enter, leave);
  }
  return "failed";
}

function buildTableau(A: number[][], b: number[]): Tableau {
  const m = A.length;
  const n = A[0]?.length ?? 0;
  const nAll = n + m;
  const t = A.map((row, i) => {
    const line = Array(nAll + 1).fill(0);
    for (let j = 0; j < n; j++) line[j] = row[j];
    line[n + i] = 1;
    line[nAll] = b[i];
    return line;
  });
  return { t, basis: Array.from({ length: m }, (_, i) => n + i), nStruct: n, nAll };
}

function simplexMax(A: number[][], b: number[], c: number[]): { status: TinyLpStatus; x: number[]; objective: number } {
  const m = A.length;
  const n = c.length;
  if (m === 0) {
    if (c.some((value) => value > EPS)) return { status: "unbounded", x: [], objective: 0 };
    return { status: "optimal", x: Array(n).fill(0), objective: 0 };
  }
  const rows = A.map((row) => row.slice());
  const rhs = b.slice();
  for (let i = 0; i < m; i++) {
    if (rhs[i] < -EPS) {
      rhs[i] *= -1;
      for (let j = 0; j < n; j++) rows[i][j] *= -1;
    }
  }
  const tab = buildTableau(rows, rhs);
  const phase1 = Array(tab.nAll).fill(0);
  for (let j = n; j < tab.nAll; j++) phase1[j] = -1;
  const phase = optimize(tab, phase1, false);
  if (phase !== "optimal") return { status: phase, x: [], objective: 0 };
  let art = 0;
  for (let i = 0; i < m; i++) art += phase1[tab.basis[i]] * tab.t[i][tab.nAll];
  if (art < -1e-6) return { status: "infeasible", x: [], objective: 0 };
  for (let i = 0; i < m; i++) {
    if (tab.basis[i] < n) continue;
    if (Math.abs(tab.t[i][tab.nAll]) > 1e-6) return { status: "infeasible", x: [], objective: 0 };
    let enter = -1;
    for (let j = 0; j < n; j++) {
      if (Math.abs(tab.t[i][j]) > EPS) {
        enter = j;
        break;
      }
    }
    if (enter < 0) return { status: "failed", x: [], objective: 0 };
    pivot(tab, enter, i);
  }
  const phase2 = Array(tab.nAll).fill(0);
  for (let j = 0; j < n; j++) phase2[j] = c[j];
  const done = optimize(tab, phase2, true);
  if (done !== "optimal") return { status: done, x: [], objective: 0 };
  const x = Array(n).fill(0);
  let objective = 0;
  for (let i = 0; i < m; i++) {
    const basic = tab.basis[i];
    if (basic < n) x[basic] = tab.t[i][tab.nAll];
    objective += phase2[basic] * tab.t[i][tab.nAll];
  }
  return { status: "optimal", x, objective };
}

function independent(rows: number[][], rhs: number[]): { rows: number[][]; rhs: number[] } | "infeasible" {
  if (!rows.length) return { rows: [], rhs: [] };
  const n = rows[0].length;
  const aug = rows.map((row, i) => [...row, rhs[i]]);
  const m = aug.length;
  let rank = 0;
  for (let col = 0; col < n && rank < m; col++) {
    let pivotAt = -1;
    let best = 1e-8;
    for (let i = rank; i < m; i++) {
      const mag = Math.abs(aug[i][col]);
      if (mag > best) {
        best = mag;
        pivotAt = i;
      }
    }
    if (pivotAt < 0) continue;
    [aug[rank], aug[pivotAt]] = [aug[pivotAt], aug[rank]];
    const div = aug[rank][col];
    for (let j = col; j <= n; j++) aug[rank][j] /= div;
    for (let i = 0; i < m; i++) {
      if (i === rank) continue;
      const factor = aug[i][col];
      if (Math.abs(factor) <= 1e-10) continue;
      for (let j = col; j <= n; j++) aug[i][j] -= factor * aug[rank][j];
    }
    rank += 1;
  }
  const kept: number[][] = [];
  const keptB: number[] = [];
  for (let i = 0; i < m; i++) {
    const body = aug[i].slice(0, n);
    const bi = aug[i][n];
    if (body.every((value) => Math.abs(value) <= 1e-8)) {
      if (Math.abs(bi) > 1e-6) return "infeasible";
      continue;
    }
    kept.push(body);
    keptB.push(bi);
  }
  return { rows: kept, rhs: keptB };
}

/** max c·v s.t. S v = 0 and lower ≤ v ≤ upper. Flux length matches c. */
export function solveBoundedSteadyState(S: number[][], c: number[], lower: number[], upper: number[]): TinyLp {
  const n = c.length;
  if (S.some((row) => row.length !== n) || lower.length !== n || upper.length !== n) {
    return { status: "failed", objective: 0, flux: [] };
  }
  for (let j = 0; j < n; j++) {
    if (!Number.isFinite(lower[j]) || !Number.isFinite(upper[j]) || upper[j] < lower[j] - EPS) {
      return { status: "failed", objective: 0, flux: [] };
    }
    if (Math.abs(lower[j]) > BOUND || Math.abs(upper[j]) > BOUND) return { status: "failed", objective: 0, flux: [] };
  }
  const varIdx: number[] = [];
  for (let j = 0; j < n; j++) {
    if (upper[j] - lower[j] > 1e-9) varIdx.push(j);
  }
  const bMet = Array(S.length).fill(0);
  for (let i = 0; i < S.length; i++) {
    let acc = 0;
    for (let j = 0; j < n; j++) acc += S[i][j] * lower[j];
    bMet[i] = -acc;
  }
  const svar = S.map((row) => varIdx.map((j) => row[j]));
  const reduced = independent(svar, bMet);
  if (reduced === "infeasible") return { status: "infeasible", objective: 0, flux: [] };
  const nv = varIdx.length;
  const rows: number[][] = [];
  const rhs: number[] = [];
  for (let i = 0; i < reduced.rows.length; i++) {
    const row = Array(nv * 2).fill(0);
    for (let k = 0; k < nv; k++) row[k] = reduced.rows[i][k];
    rows.push(row);
    rhs.push(reduced.rhs[i]);
  }
  for (let k = 0; k < nv; k++) {
    const row = Array(nv * 2).fill(0);
    row[k] = 1;
    row[nv + k] = 1;
    rows.push(row);
    rhs.push(upper[varIdx[k]] - lower[varIdx[k]]);
  }
  const cost = Array(nv * 2).fill(0);
  for (let k = 0; k < nv; k++) cost[k] = c[varIdx[k]];
  let base = 0;
  for (let j = 0; j < n; j++) base += c[j] * lower[j];
  if (!rows.length) {
    return { status: "optimal", objective: base, flux: lower.slice() };
  }
  const solved = simplexMax(rows, rhs, cost);
  if (solved.status !== "optimal") return { status: solved.status, objective: 0, flux: [] };
  const flux = lower.slice();
  for (let k = 0; k < nv; k++) flux[varIdx[k]] = lower[varIdx[k]] + solved.x[k];
  return { status: "optimal", objective: base + solved.objective, flux };
}

export type TinyReaction = {
  id: string;
  lower: number;
  upper: number;
  objective: number;
  stoich: Map<string, number>;
};

export type TinyModel = {
  species: { id: string; boundary: boolean }[];
  reactions: TinyReaction[];
};

function decode(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(tag))) {
    out[match[1]] = decode(match[2] ?? match[3] ?? "");
  }
  return out;
}

function elementBlocks(xml: string, name: string): { attrs: Record<string, string>; inner: string }[] {
  const re = new RegExp(`<(?:[\\w.-]+:)?${name}(?![\\w:-])([^>]*)>`, "gi");
  const out: { attrs: Record<string, string>; inner: string }[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml))) {
    const raw = match[1] || "";
    const selfClosing = /\/\s*$/.test(raw);
    const attrText = selfClosing ? raw.replace(/\/\s*$/, "") : raw;
    if (selfClosing) {
      out.push({ attrs: attributes(attrText), inner: "" });
      continue;
    }
    const rest = xml.slice(match.index + match[0].length);
    const close = new RegExp(`</(?:[\\w.-]+:)?${name}\\s*>`, "i").exec(rest);
    if (!close) return [];
    out.push({ attrs: attributes(attrText), inner: rest.slice(0, close.index) });
    re.lastIndex = match.index + match[0].length + close.index + close[0].length;
  }
  return out;
}

function localName(key: string): string {
  const cut = key.lastIndexOf(":");
  return cut >= 0 ? key.slice(cut + 1) : key;
}

function attr(bag: Record<string, string>, name: string): string | undefined {
  for (const [key, value] of Object.entries(bag)) {
    if (localName(key) === name) return value;
  }
  return undefined;
}

function numberOrLookup(raw: string | undefined, parameters: Map<string, number>): number | undefined {
  if (raw === undefined || raw === "") return undefined;
  const direct = Number(raw);
  if (Number.isFinite(direct)) return direct;
  const looked = parameters.get(raw);
  return looked;
}

/** Parse a tiny SBML stoichiometric model. Returns null when the document is not that subset. */
export function parseTinySbml(xml: string): TinyModel | null {
  if (xml.includes("<![CDATA[") || /<(rateRule|algebraicRule|assignmentRule|event|constraint)\b/i.test(xml)) return null;
  if (!/<sbml\b/i.test(xml) || !/<model\b/i.test(xml)) return null;
  const text = xml.replace(/<!--[\s\S]*?-->/g, "");
  const parameters = new Map<string, number>();
  for (const block of elementBlocks(text, "parameter")) {
    const id = attr(block.attrs, "id");
    const value = Number(attr(block.attrs, "value"));
    if (id && Number.isFinite(value)) parameters.set(id, value);
  }
  const species: { id: string; boundary: boolean }[] = [];
  for (const block of elementBlocks(text, "species")) {
    const id = attr(block.attrs, "id");
    if (!id) return null;
    const boundary = /^(true|1)$/i.test(attr(block.attrs, "boundaryCondition") || "");
    species.push({ id, boundary });
  }
  const reactions: TinyReaction[] = [];
  for (const reaction of elementBlocks(text, "reaction")) {
    const id = attr(reaction.attrs, "id");
    if (!id) return null;
    const body = reaction.inner;
    const stoich = new Map<string, number>();
    const take = (blockName: string, sign: number) => {
      const blocks = elementBlocks(body, blockName);
      for (const block of blocks) {
        for (const ref of elementBlocks(block.inner, "speciesReference")) {
          const sid = attr(ref.attrs, "species");
          const coef = Number(attr(ref.attrs, "stoichiometry") ?? "1");
          if (!sid || !Number.isFinite(coef)) return null;
          stoich.set(sid, (stoich.get(sid) || 0) + sign * coef);
        }
      }
      return true;
    };
    if (take("listOfReactants", -1) === null || take("listOfProducts", 1) === null) return null;
    const localParams = new Map(parameters);
    for (const kinetic of elementBlocks(body, "kineticLaw")) {
      if (/<math\b/i.test(kinetic.inner)) return null;
      for (const item of elementBlocks(kinetic.inner, "parameter")) {
        const pid = attr(item.attrs, "id");
        const value = Number(attr(item.attrs, "value"));
        if (pid && Number.isFinite(value)) localParams.set(pid, value);
      }
    }
    const lower = numberOrLookup(attr(reaction.attrs, "lowerFluxBound"), localParams);
    const upper = numberOrLookup(attr(reaction.attrs, "upperFluxBound"), localParams);
    let objective = 0;
    const objCoef = localParams.get("OBJECTIVE_COEFFICIENT");
    if (objCoef !== undefined) objective = objCoef;
    const lowerKinetic = localParams.get("LOWER_BOUND");
    const upperKinetic = localParams.get("UPPER_BOUND");
    if (lower === undefined || upper === undefined) {
      if (lowerKinetic === undefined || upperKinetic === undefined) return null;
    }
    reactions.push({
      id,
      lower: lower ?? lowerKinetic ?? 0,
      upper: upper ?? upperKinetic ?? 0,
      objective,
      stoich,
    });
  }
  const fromFbc = new Map<string, number>();
  for (const flux of elementBlocks(text, "fluxObjective")) {
    const id = attr(flux.attrs, "reaction");
    const coef = Number(attr(flux.attrs, "coefficient") ?? "0");
    if (!id || !Number.isFinite(coef)) return null;
    fromFbc.set(id, (fromFbc.get(id) || 0) + coef);
  }
  if (fromFbc.size) {
    for (const item of reactions) item.objective = fromFbc.get(item.id) ?? 0;
  }
  if (!species.length || !reactions.length) return null;
  return { species, reactions };
}

export const TINY_FBA_LIMITS = { reactions: 12, internalSpecies: 8, species: 24 } as const;

export function stoichiometryOf(model: TinyModel): { ids: string[]; S: number[][]; c: number[]; lower: number[]; upper: number[] } | null {
  if (model.reactions.length > TINY_FBA_LIMITS.reactions || model.species.length > TINY_FBA_LIMITS.species) return null;
  const internal = model.species.filter((item) => !item.boundary).map((item) => item.id);
  if (internal.length > TINY_FBA_LIMITS.internalSpecies) return null;
  const known = new Set(model.species.map((item) => item.id));
  const S = internal.map(() => Array(model.reactions.length).fill(0));
  for (let j = 0; j < model.reactions.length; j++) {
    for (const [sid, coef] of model.reactions[j].stoich) {
      if (!known.has(sid)) return null;
      const row = internal.indexOf(sid);
      if (row >= 0) S[row][j] += coef;
    }
  }
  return {
    ids: model.reactions.map((item) => item.id),
    S,
    c: model.reactions.map((item) => item.objective),
    lower: model.reactions.map((item) => item.lower),
    upper: model.reactions.map((item) => item.upper),
  };
}
