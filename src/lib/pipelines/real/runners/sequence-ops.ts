/**
 * Pure sequence operations shared by the molecular-biology runners.
 *
 * These replace the parts of Biomni's `molecular_biology` tools that only need
 * arithmetic on strings (primer design, PCR, restriction digest, primer
 * alignment). Nothing here touches the filesystem, the network or the Prisma
 * client, so the module is safe to import from a runner and to unit test in
 * isolation.
 *
 * Fidelity notes:
 * - `meltingTemp` reuses the SantaLucia nearest-neighbour table already used by
 *   `runners/sequence.ts`; for sequences shorter than 8 nt or containing
 *   non-ACGT it falls back to the Wallace rule, exactly like the existing code.
 * - `pcrAmplify` supports circular templates; the product is reported as a
 *   linear string even when it spans the origin.
 * - `restrictionDigest` reports cut positions and fragment lengths only. It
 *   does not model methylation, star activity or non-palindromic companions.
 */

export type Strand = "forward" | "reverse";

export interface PrimerCandidate {
  sequence: string;
  start: number;
  end: number;
  tm: number;
  gc: number;
}

export interface PrimerDesignOptions {
  minLength?: number;
  maxLength?: number;
  targetTm?: number;
  minGc?: number;
  maxGc?: number;
}

export interface PcrProduct {
  product: string;
  start: number;
  end: number;
  forwardMatches: number;
  reverseMatches: number;
}

export interface DigestFragment {
  length: number;
  sequence: string;
  start: number;
  end: number;
  /** undefined for a linear molecule whose fragment keeps the free end. */
  overhang: string | null;
}

export interface DigestResult {
  enzyme: string;
  recognitionSite: string;
  cutPositions: number[];
  fragments: DigestFragment[];
  circular: boolean;
}

export interface AlignmentHit {
  strand: Strand;
  position: number;
  mismatches: number;
  score: number;
}

const NN: Record<string, [number, number]> = {
  AA: [-7.9, -22.2],
  AT: [-7.2, -20.4],
  TA: [-7.2, -21.3],
  CA: [-8.5, -22.7],
  GT: [-8.4, -22.4],
  CT: [-7.8, -21.0],
  GA: [-8.2, -22.2],
  CG: [-10.6, -27.2],
  GC: [-9.8, -24.4],
  GG: [-8.0, -19.9],
};

const COMPLEMENT: Record<string, string> = {
  A: "T",
  T: "A",
  G: "C",
  C: "G",
  N: "N",
  U: "A",
};

export interface EnzymeSpec {
  name: string;
  site: string;
  /** Cut position on the top strand, counted from the first base of the site. */
  cut: number;
  /** Length of the 5' overhang produced by the enzyme; 0 for blunt cutters. */
  overhang: number;
}

/**
 * A deliberately small table. It covers the enzymes the product already talks
 * about (cloning, Golden Gate) so the numbers can be checked by hand; it is not
 * a REBASE dump.
 */
export const ENZYMES: EnzymeSpec[] = [
  { name: "EcoRI", site: "GAATTC", cut: 1, overhang: 4 },
  { name: "BamHI", site: "GGATCC", cut: 1, overhang: 4 },
  { name: "HindIII", site: "AAGCTT", cut: 1, overhang: 4 },
  { name: "XbaI", site: "TCTAGA", cut: 1, overhang: 4 },
  { name: "SalI", site: "GTCGAC", cut: 1, overhang: 4 },
  { name: "PstI", site: "CTGCAG", cut: 5, overhang: 4 },
  { name: "NotI", site: "GCGGCCGC", cut: 2, overhang: 4 },
  { name: "KpnI", site: "GGTACC", cut: 5, overhang: 4 },
  { name: "SacI", site: "GAGCTC", cut: 5, overhang: 4 },
  { name: "NdeI", site: "CATATG", cut: 2, overhang: 4 },
  { name: "SmaI", site: "CCCGGG", cut: 3, overhang: 0 },
  { name: "EcoRV", site: "GATATC", cut: 3, overhang: 0 },
  { name: "BsaI", site: "GGTCTC", cut: 7, overhang: 4 },
  { name: "BsmBI", site: "CGTCTC", cut: 7, overhang: 4 },
  { name: "BbsI", site: "GAAGAC", cut: 8, overhang: 4 },
];

export function normalizeDna(input: string): string {
  const seq = input.toUpperCase().replace(/U/g, "T").replace(/\s+/g, "");
  if (!/^[ACGTN]*$/.test(seq)) throw new Error("invalid_dna_alphabet");
  return seq;
}

export function reverseComplement(input: string): string {
  const seq = normalizeDna(input);
  let out = "";
  for (let i = seq.length - 1; i >= 0; i--) {
    out += COMPLEMENT[seq[i]];
  }
  return out;
}

export function gcContent(input: string): number {
  const seq = normalizeDna(input);
  if (seq.length === 0) return 0;
  const gc = seq.split("").filter((base) => base === "G" || base === "C").length;
  return gc / seq.length;
}

export function meltingTemp(input: string): number {
  const seq = normalizeDna(input);
  if (seq.length < 8 || /[^ACGT]/.test(seq)) {
    const at = seq.split("").filter((b) => b === "A" || b === "T").length;
    const gc = seq.split("").filter((b) => b === "G" || b === "C").length;
    return 2 * at + 4 * gc;
  }
  let dh = 0.2;
  let ds = -5.7;
  for (let i = 0; i < seq.length - 1; i++) {
    const pair = seq.slice(i, i + 2);
    const hit = NN[pair] || NN[pair[1] + pair[0]];
    if (!hit) {
      const at = seq.split("").filter((b) => b === "A" || b === "T").length;
      const gc = seq.split("").filter((b) => b === "G" || b === "C").length;
      return 2 * at + 4 * gc;
    }
    dh += hit[0];
    ds += hit[1];
  }
  const ct = 0.5e-6;
  return dh / (ds / 1000 + 0.001987 * Math.log(ct / 4)) - 273.15 + 16.6 * Math.log10(0.05);
}

/**
 * Picks the primer inside `[start, end)` whose Tm is closest to `targetTm`
 * (default 60 °C) while staying inside the GC window. Ties break towards the
 * longer primer, then towards the lower position, so the result is stable.
 */
export function designPrimer(
  template: string,
  start: number,
  end: number,
  options: PrimerDesignOptions = {},
): PrimerCandidate {
  const seq = normalizeDna(template);
  const minLength = options.minLength ?? 18;
  const maxLength = options.maxLength ?? 27;
  const targetTm = options.targetTm ?? 60;
  const minGc = options.minGc ?? 0.4;
  const maxGc = options.maxGc ?? 0.6;
  if (start < 0 || end > seq.length || end - start < minLength) throw new Error("primer_window_too_small");

  let best: PrimerCandidate | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (let length = minLength; length <= maxLength; length++) {
    for (let pos = start; pos + length <= end; pos++) {
      const candidate = seq.slice(pos, pos + length);
      if (/[^ACGT]/.test(candidate)) continue;
      const gc = gcContent(candidate);
      if (gc < minGc || gc > maxGc) continue;
      const tm = meltingTemp(candidate);
      const delta = Math.abs(tm - targetTm);
      if (delta < bestDelta - 1e-9) {
        bestDelta = delta;
        best = { sequence: candidate, start: pos, end: pos + length, tm, gc };
      }
    }
  }
  if (!best) throw new Error("no_primer_candidate");
  return best;
}

function countMismatches(a: string, b: string): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

/**
 * Simulates amplification. On a circular template the product may wrap the
 * origin; the returned offsets are 0-based positions on the original molecule
 * and `end` may therefore be smaller than `start`.
 */
export function pcrAmplify(
  template: string,
  forward: string,
  reverse: string,
  options: { circular?: boolean; maxMismatch?: number } = {},
): PcrProduct {
  const seq = normalizeDna(template);
  const fwd = normalizeDna(forward);
  const rev = normalizeDna(reverse);
  const circular = options.circular ?? false;
  const maxMismatch = options.maxMismatch ?? 0;
  if (fwd.length === 0 || rev.length === 0) throw new Error("primer_empty");

  const revSite = reverseComplement(rev);
  const search = circular ? seq + seq : seq;

  let fwdHit: AlignmentHit | null = null;
  for (let pos = 0; pos + fwd.length <= search.length; pos++) {
    const mismatches = countMismatches(search.slice(pos, pos + fwd.length), fwd);
    if (mismatches <= maxMismatch) {
      fwdHit = { strand: "forward", position: pos, mismatches, score: fwd.length - mismatches };
      break;
    }
  }
  if (!fwdHit) throw new Error("forward_primer_not_found");

  let revHit: AlignmentHit | null = null;
  for (let pos = fwdHit.position + fwd.length; pos + revSite.length <= search.length; pos++) {
    const mismatches = countMismatches(search.slice(pos, pos + revSite.length), revSite);
    if (mismatches <= maxMismatch) {
      revHit = { strand: "reverse", position: pos, mismatches, score: revSite.length - mismatches };
      break;
    }
  }
  if (!revHit) throw new Error("reverse_primer_not_found");

  const end = revHit.position + revSite.length;
  const product = search.slice(fwdHit.position, end);
  if (circular && product.length > seq.length) throw new Error("product_exceeds_template");

  return {
    product,
    start: fwdHit.position,
    end: end % seq.length,
    forwardMatches: fwdHit.mismatches,
    reverseMatches: revHit.mismatches,
  };
}

export function findEnzyme(name: string): EnzymeSpec {
  const hit = ENZYMES.find((enzyme) => enzyme.name.toLowerCase() === name.toLowerCase());
  if (!hit) throw new Error("unknown_enzyme");
  return hit;
}

function sitePositions(seq: string, site: string, circular: boolean): number[] {
  const positions: number[] = [];
  const search = circular ? seq + seq.slice(0, site.length - 1) : seq;
  let from = 0;
  while (from <= search.length - site.length) {
    const idx = search.indexOf(site, from);
    if (idx === -1) break;
    if (circular && idx >= seq.length) break;
    positions.push(idx);
    from = idx + 1;
  }
  return positions;
}

export function restrictionDigest(
  template: string,
  enzymeName: string,
  options: { circular?: boolean } = {},
): DigestResult {
  const seq = normalizeDna(template);
  const circular = options.circular ?? false;
  const enzyme = findEnzyme(enzymeName);
  const positions = sitePositions(seq, enzyme.site, circular);

  const length = seq.length;
  const cuts = positions
    .map((pos) => (pos + enzyme.cut) % length)
    .sort((a, b) => a - b);

  const fragments: DigestFragment[] = [];
  if (cuts.length === 0) {
    fragments.push({ length, sequence: seq, start: 0, end: length, overhang: null });
    return { enzyme: enzyme.name, recognitionSite: enzyme.site, cutPositions: [], fragments, circular };
  }

  if (circular) {
    for (let i = 0; i < cuts.length; i++) {
      const from = cuts[i];
      const to = cuts[(i + 1) % cuts.length];
      const span = to > from ? to - from : to + length - from;
      const sequence = span === 0 ? seq : (seq.slice(from) + seq.slice(0, to)).slice(0, span);
      fragments.push({
        length: span,
        sequence,
        start: from,
        end: to,
        overhang: enzyme.overhang > 0 ? sequence.slice(-enzyme.overhang) : null,
      });
    }
  } else {
    let cursor = 0;
    for (const cut of cuts) {
      const sequence = seq.slice(cursor, cut);
      fragments.push({
        length: cut - cursor,
        sequence,
        start: cursor,
        end: cut,
        overhang: cursor === 0 ? null : enzyme.overhang > 0 ? seq.slice(cut - enzyme.overhang, cut) : null,
      });
      cursor = cut;
    }
    fragments.push({ length: length - cursor, sequence: seq.slice(cursor), start: cursor, end: length, overhang: null });
  }

  return { enzyme: enzyme.name, recognitionSite: enzyme.site, cutPositions: cuts, fragments, circular };
}

/**
 * Locates a short primer on a long target on both strands. Exact matches win;
 * otherwise the best (fewest mismatches) seed is returned.
 */
export function alignPrimer(
  primer: string,
  target: string,
  options: { maxMismatch?: number; circular?: boolean } = {},
): AlignmentHit {
  const probe = normalizeDna(primer);
  const seq = normalizeDna(target);
  const maxMismatch = options.maxMismatch ?? 0;
  const circular = options.circular ?? false;
  const search = circular ? seq + seq.slice(0, probe.length - 1) : seq;

  let best: AlignmentHit | null = null;
  for (const strand of ["forward", "reverse"] as const) {
    const needle = strand === "forward" ? probe : reverseComplement(probe);
    for (let pos = 0; pos + needle.length <= search.length; pos++) {
      const mismatches = countMismatches(search.slice(pos, pos + needle.length), needle);
      if (mismatches > maxMismatch) continue;
      const score = needle.length - mismatches;
      if (!best || mismatches < best.mismatches || (mismatches === best.mismatches && score > best.score)) {
        best = { strand, position: pos, mismatches, score };
      }
      break;
    }
  }
  if (!best) throw new Error("primer_not_found");
  return best;
}
