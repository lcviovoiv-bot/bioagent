/**
 * Specialized renderers for the Plot Agent kinds that need more than a
 * statistical panel: atomic structures, density, meshes, helical diagrams,
 * and word or tag layouts.
 *
 * The Tianhe `zs_viz` image ships NumPy and Matplotlib only. py3Dmol, NGL,
 * PyMOL, and the matplotlib wordcloud package are not installed and need a
 * browser or a GUI. These renderers stay inside the SVG publication master:
 * orthographic shaded geometry, surface nets, contour extraction, and a
 * ray-marched density image embedded in the SVG.
 */
import { deflateSync, crc32 } from "node:zlib";
import {
  ZS_DOWN,
  ZS_FONT,
  ZS_INK,
  ZS_PAPER,
  ZS_UP,
  divergeColor,
  pubTitle,
  seriesColor,
} from "@/lib/plot/publication-style";

type Vec3 = [number, number, number];

export type Atom = {
  serial: number;
  element: string;
  name: string;
  resName: string;
  resSeq: number;
  chain: string;
  x: number;
  y: number;
  z: number;
  ss: "H" | "E" | "C";
};

export type DensityGrid = {
  nx: number;
  ny: number;
  nz: number;
  origin: Vec3;
  spacing: Vec3;
  values: Float64Array;
};

export type TriangleMesh = {
  vertices: Vec3[];
  faces: Array<[number, number, number]>;
};

type Token = { text: string; weight: number };
type Residue = { aa: string; score: number; pos: number; p?: Vec3 };
type Structure = { atoms: Atom[]; grid?: DensityGrid; mesh?: TriangleMesh };

export type SpecializedFigure = {
  svg: string;
  table: string;
  indexNote: string;
  metrics: Record<string, string | number>;
};

export const SPECIALIZED_PLOT_KINDS = [
  "mol3d",
  "ball_stick",
  "cartoon",
  "surface_protein",
  "electron",
  "ribbon",
  "raycast_volume",
  "iso_surface",
  "mesh",
  "helix_track",
  "wordcloud",
  "tagcloud",
] as const;

const AA3: Record<string, string> = {
  ALA: "A", ARG: "R", ASN: "N", ASP: "D", CYS: "C", GLN: "Q", GLU: "E", GLY: "G",
  HIS: "H", ILE: "I", LEU: "L", LYS: "K", MET: "M", PHE: "F", PRO: "P", SER: "S",
  THR: "T", TRP: "W", TYR: "Y", VAL: "V",
};

const KD: Record<string, number> = {
  A: 1.8, R: -4.5, N: -3.5, D: -3.5, C: 2.5, Q: -3.5, E: -3.5, G: -0.4, H: -3.2,
  I: 4.5, L: 3.8, K: -3.9, M: 1.9, F: 2.8, P: -1.6, S: -0.8, T: -0.7, W: -0.9,
  Y: -1.3, V: 4.2,
};

const COVALENT: Record<string, number> = { H: 0.31, C: 0.76, N: 0.71, O: 0.66, S: 1.05, P: 1.07 };
const VDW: Record<string, number> = { H: 1.2, C: 1.7, N: 1.55, O: 1.52, S: 1.8, P: 1.8 };

function covalent(el: string): number {
  return COVALENT[el] ?? 0.77;
}

function vdw(el: string): number {
  return VDW[el] ?? 1.7;
}

function elementColor(el: string): string {
  switch (el) {
    case "H":
      return "#D9D9D9";
    case "C":
      return "#4D4D4D";
    case "N":
      return "#0072B2";
    case "O":
      return "#D55E00";
    case "S":
      return "#F0E442";
    case "P":
      return "#CC79A7";
    case "F":
    case "CL":
      return "#009E73";
    default:
      return "#E69F00";
  }
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function mul(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function norm(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

function normalize(a: Vec3): Vec3 {
  const l = norm(a);
  if (l < 1e-8) return [1, 0, 0];
  return [a[0] / l, a[1] / l, a[2] / l];
}

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function xml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function mixHex(hex: string, target: string, t: number): string {
  const parse = (h: string) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
  const a = parse(hex);
  const b = parse(target);
  const u = Math.max(0, Math.min(1, t));
  const m = a.map((v, i) => Math.round(v + (b[i] - v) * u));
  return `#${m.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function rowsOf(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => (line.includes("\t") ? line.split("\t") : line.split(",")).map((cell) => cell.trim()));
}

function col(header: string[], names: string[]): number {
  const lower = header.map((cell) => cell.toLowerCase());
  for (const name of names) {
    const idx = lower.indexOf(name);
    if (idx >= 0) return idx;
  }
  return -1;
}

function num(cell: string | undefined): number {
  if (!cell) return Number.NaN;
  const value = Number(cell);
  return Number.isFinite(value) ? value : Number.NaN;
}

function elementFromName(name: string): string {
  const letters = name.replace(/[^A-Za-z]/g, "");
  if (!letters) return "C";
  if (letters.length >= 2 && /^(CL|BR|FE|MG|ZN|CA|NA|MN|CU|CO|NI)$/i.test(letters) && letters.toUpperCase() !== "CA") {
    return letters.slice(0, 2).toUpperCase();
  }
  if (letters[0] === "H" || letters[0] === "h") return "H";
  return letters[0].toUpperCase();
}

function emptyAtom(partial: Omit<Atom, "ss" | "serial"> & { serial?: number }): Atom {
  return {
    serial: partial.serial ?? 0,
    element: partial.element.toUpperCase(),
    name: partial.name,
    resName: partial.resName || "UNK",
    resSeq: partial.resSeq,
    chain: partial.chain || "A",
    x: partial.x,
    y: partial.y,
    z: partial.z,
    ss: "C",
  };
}

function looksLikePdb(text: string): boolean {
  return /^(?:ATOM|HETATM|HEADER|MODEL|COMPND|TITLE|CRYST1|REMARK)\b/m.test(text);
}

function parsePdb(text: string): Atom[] {
  const atoms: Atom[] = [];
  const helix: Array<{ chain: string; start: number; end: number }> = [];
  const sheet: Array<{ chain: string; start: number; end: number }> = [];
  let ended = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.padEnd(80, " ");
    const rec = line.slice(0, 6).trim();
    if (rec === "ENDMDL" && atoms.length) ended = true;
    if (ended && (rec === "ATOM" || rec === "HETATM")) continue;
    if (rec === "HELIX") {
      const chain = line[19]?.trim() || "A";
      const start = Number.parseInt(line.slice(21, 25), 10);
      const end = Number.parseInt(line.slice(33, 37), 10);
      if (Number.isFinite(start) && Number.isFinite(end)) helix.push({ chain, start, end });
    } else if (rec === "SHEET") {
      const chain = line[21]?.trim() || "A";
      const start = Number.parseInt(line.slice(22, 26), 10);
      const end = Number.parseInt(line.slice(33, 37), 10);
      if (Number.isFinite(start) && Number.isFinite(end)) sheet.push({ chain, start, end });
    } else if (rec === "ATOM" || rec === "HETATM") {
      const alt = line[16] ?? " ";
      if (alt !== " " && alt !== "A") continue;
      const name = line.slice(12, 16).trim();
      const x = Number.parseFloat(line.slice(30, 38));
      const y = Number.parseFloat(line.slice(38, 46));
      const z = Number.parseFloat(line.slice(46, 54));
      if (![x, y, z].every(Number.isFinite)) continue;
      const listed = line.slice(76, 78).trim();
      atoms.push(emptyAtom({
        serial: Number.parseInt(line.slice(6, 11), 10) || atoms.length + 1,
        element: listed || elementFromName(name),
        name,
        resName: line.slice(17, 20).trim() || "UNK",
        chain: line[21]?.trim() || "A",
        resSeq: Number.parseInt(line.slice(22, 26), 10) || 0,
        x,
        y,
        z,
      }));
    }
  }
  for (const atom of atoms) {
    if (helix.some((h) => h.chain === atom.chain && atom.resSeq >= h.start && atom.resSeq <= h.end)) atom.ss = "H";
    else if (sheet.some((h) => h.chain === atom.chain && atom.resSeq >= h.start && atom.resSeq <= h.end)) atom.ss = "E";
  }
  return atoms;
}

function parseXyz(text: string): Atom[] | null {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!/^\d+$/.test(lines[0] ?? "")) return null;
  const n = Number(lines[0]);
  if (!Number.isFinite(n) || n < 1 || lines.length < n + 2) return null;
  const atoms: Atom[] = [];
  for (let i = 0; i < n; i += 1) {
    const parts = lines[i + 2]?.split(/\s+/) ?? [];
    if (parts.length < 4) return null;
    const x = Number(parts[1]);
    const y = Number(parts[2]);
    const z = Number(parts[3]);
    if (![x, y, z].every(Number.isFinite)) return null;
    atoms.push(emptyAtom({
      serial: i + 1,
      element: elementFromName(parts[0] ?? "C"),
      name: parts[0] ?? "C",
      resName: "UNK",
      resSeq: 1,
      chain: "A",
      x,
      y,
      z,
    }));
  }
  return atoms;
}

function parseWhitespaceAtoms(text: string): Atom[] | null {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  if (lines.length < 1) return null;
  const atoms: Atom[] = [];
  for (const line of lines) {
    const parts = line.split(/\s+/);
    if (parts.length < 4 || !/^[A-Za-z]{1,2}$/.test(parts[0] ?? "")) return null;
    const x = Number(parts[1]);
    const y = Number(parts[2]);
    const z = Number(parts[3]);
    if (![x, y, z].every(Number.isFinite)) return null;
    atoms.push(emptyAtom({
      element: elementFromName(parts[0] ?? "C"),
      name: parts[0] ?? "C",
      resName: "UNK",
      resSeq: atoms.length + 1,
      chain: "A",
      x,
      y,
      z,
    }));
  }
  return atoms;
}

function parseTableStructure(rows: string[][]): Structure {
  if (rows.length < 2) return { atoms: [] };
  const header = rows[0] ?? [];
  const xi = col(header, ["x", "umap_1", "pc1", "dim_1"]);
  const yi = col(header, ["y", "umap_2", "pc2", "dim_2"]);
  const zi = col(header, ["z", "umap_3", "pc3", "dim_3"]);
  const ei = col(header, ["element", "elem", "el", "symbol", "atom"]);
  const ni = col(header, ["name", "atom_name", "aname"]);
  const ri = col(header, ["resname", "resn", "residue_name"]);
  const si = col(header, ["resi", "resseq", "res_seq", "resid"]);
  const ci = col(header, ["chain"]);
  const ssi = col(header, ["ss", "secondary"]);
  const ii = col(header, ["i"]);
  const ji = col(header, ["j"]);
  const ki = col(header, ["k"]);
  const vi = col(header, ["value", "density", "rho"]);
  const record = col(header, ["record", "kind", "type"]);

  const vertices: Vec3[] = [];
  const faces: Array<[number, number, number]> = [];
  const density: Array<{ i: number; j: number; k: number; v: number }> = [];
  const atoms: Atom[] = [];

  for (const row of rows.slice(1)) {
    const tag = record >= 0 ? (row[record] ?? "").toLowerCase() : "";
    const faceI = num(row[ii]);
    const faceJ = num(row[ji]);
    const faceK = num(row[ki]);
    const x = num(row[xi]);
    const y = num(row[yi]);
    const z = num(row[zi]);
    const value = num(row[vi]);
    const isFace = tag === "face" || tag === "f" || (record < 0 && vi < 0 && ii >= 0 && Number.isFinite(faceI) && Number.isFinite(faceJ) && Number.isFinite(faceK) && !Number.isFinite(x));
    if (isFace) {
      faces.push([faceI, faceJ, faceK]);
      continue;
    }
    if (ii >= 0 && ji >= 0 && ki >= 0 && vi >= 0 && Number.isFinite(faceI) && Number.isFinite(value) && xi < 0) {
      density.push({ i: faceI, j: faceJ, k: faceK, v: value });
      continue;
    }
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) && tag !== "face") {
      const point: Vec3 = [x, y, z];
      if (tag === "vertex" || tag === "v") {
        vertices.push(point);
        continue;
      }
      if (ei >= 0 || ni >= 0 || ri >= 0 || si >= 0 || tag === "atom") {
        const name = (ni >= 0 ? row[ni] : "") || (ei >= 0 ? row[ei] : "") || "C";
        const ssRaw = (ssi >= 0 ? row[ssi] : "")?.toUpperCase();
        const listed = ei >= 0 ? (row[ei] ?? "").trim() : "";
        const atom = emptyAtom({
          element: /^[A-Za-z]{1,2}$/.test(listed) ? listed.toUpperCase() : elementFromName(name),
          name,
          resName: (ri >= 0 ? row[ri] : "") || "UNK",
          chain: (ci >= 0 ? row[ci] : "") || "A",
          resSeq: Number.isFinite(num(row[si])) ? num(row[si]) : atoms.length + 1,
          x,
          y,
          z,
        });
        if (ssRaw === "H" || ssRaw === "E" || ssRaw === "C") atom.ss = ssRaw;
        atoms.push(atom);
        continue;
      }
      vertices.push(point);
    }
  }

  let mesh: TriangleMesh | undefined;
  if (faces.length && (vertices.length || atoms.length)) {
    const source = vertices.length ? vertices : atoms.map((atom) => [atom.x, atom.y, atom.z] as Vec3);
    const zeroBased = faces.some((face) => face.some((index) => index === 0));
    mesh = {
      vertices: source,
      faces: faces.map((face) => face.map((index) => index - (zeroBased ? 0 : 1)) as [number, number, number]),
    };
  }

  let grid: DensityGrid | undefined;
  if (density.length) {
    const maxI = Math.max(...density.map((cell) => cell.i));
    const maxJ = Math.max(...density.map((cell) => cell.j));
    const maxK = Math.max(...density.map((cell) => cell.k));
    if (maxI > 47 || maxJ > 47 || maxK > 47) {
      throw new Error("density grid is larger than 48^3; downsample i, j, k before plotting");
    }
    const nx = maxI + 1;
    const ny = maxJ + 1;
    const nz = maxK + 1;
    const values = new Float64Array(nx * ny * nz);
    for (const cell of density) values[(cell.k * ny + cell.j) * nx + cell.i] = cell.v;
    grid = { nx, ny, nz, origin: [0, 0, 0], spacing: [1, 1, 1], values };
  }

  if (!atoms.length && vertices.length && !mesh) {
    vertices.forEach((point, index) => {
      atoms.push(emptyAtom({
        element: "C",
        name: "C",
        resName: "UNK",
        resSeq: index + 1,
        chain: "A",
        x: point[0],
        y: point[1],
        z: point[2],
      }));
    });
  }
  return { atoms, grid, mesh };
}

function parseStructure(text: string): Structure {
  if (looksLikePdb(text)) return { atoms: parsePdb(text) };
  const xyz = parseXyz(text);
  if (xyz) return { atoms: xyz };
  const rows = rowsOf(text);
  if (rows.length >= 2 && (rows[0]?.length ?? 0) >= 2) return parseTableStructure(rows);
  const loose = parseWhitespaceAtoms(text);
  if (loose) return { atoms: loose };
  return { atoms: [] };
}

function inferBonds(atoms: Atom[]): Array<[number, number]> {
  const bonds: Array<[number, number]> = [];
  const n = atoms.length;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const left = atoms[i];
      const right = atoms[j];
      if (!left || !right) continue;
      const d = Math.hypot(left.x - right.x, left.y - right.y, left.z - right.z);
      const limit = (covalent(left.element) + covalent(right.element)) * 1.25 + 0.45;
      if (d > 0.4 && d <= limit) bonds.push([i, j]);
    }
  }
  return bonds;
}

function assignSecondary(atoms: Atom[]): void {
  const cas = traceAtoms(atoms);
  const byKey = new Map<string, Atom[]>();
  for (const atom of atoms) {
    const key = `${atom.chain}:${atom.resSeq}`;
    const list = byKey.get(key) ?? [];
    list.push(atom);
    byKey.set(key, list);
  }
  const recorded = atoms.some((atom) => atom.ss === "H" || atom.ss === "E");
  if (recorded) return;
  const ss = cas.map(() => "C" as "H" | "E" | "C");
  for (let i = 0; i < cas.length; i += 1) {
    const here = cas[i];
    const plus4 = cas[i + 4];
    if (!here || !plus4 || here.atom.chain !== plus4.atom.chain) continue;
    const d4 = dist([here.atom.x, here.atom.y, here.atom.z], [plus4.atom.x, plus4.atom.y, plus4.atom.z]);
    if (d4 > 4.8 && d4 < 6.6) {
      for (let k = 0; k <= 4 && i + k < ss.length; k += 1) ss[i + k] = "H";
    }
  }
  for (let i = 0; i < cas.length; i += 1) {
    if (ss[i] === "H") continue;
    const here = cas[i];
    const plus2 = cas[i + 2];
    if (!here || !plus2 || here.atom.chain !== plus2.atom.chain) continue;
    const d2 = dist([here.atom.x, here.atom.y, here.atom.z], [plus2.atom.x, plus2.atom.y, plus2.atom.z]);
    if (d2 > 5.6 && d2 < 7.6) {
      for (let k = 0; k <= 2 && i + k < ss.length; k += 1) if (ss[i + k] !== "H") ss[i + k] = "E";
    }
  }
  cas.forEach((entry, index) => {
    const mark = ss[index] ?? "C";
    for (const atom of byKey.get(`${entry.atom.chain}:${entry.atom.resSeq}`) ?? []) atom.ss = mark;
  });
}

function traceAtoms(atoms: Atom[]): Array<{ atom: Atom }> {
  const named = atoms.filter((atom) => atom.name.toUpperCase() === "CA");
  const source = named.length >= 3 ? named : atoms;
  const groups = new Map<string, Atom>();
  for (const atom of source) {
    const key = `${atom.chain}:${atom.resSeq}`;
    if (!groups.has(key)) groups.set(key, atom);
  }
  return [...groups.values()]
    .sort((a, b) => a.chain.localeCompare(b.chain) || a.resSeq - b.resSeq || a.serial - b.serial)
    .map((atom) => ({ atom }));
}

type Camera = {
  project: (p: Vec3) => { x: number; y: number; z: number };
  scale: number;
};

function cameraFrame(): { right: Vec3; up: Vec3; eye: Vec3 } {
  const az = 0.9;
  const el = 0.55;
  const eye = normalize([
    Math.cos(el) * Math.sin(az),
    Math.sin(el),
    Math.cos(el) * Math.cos(az),
  ]);
  const view = mul(eye, -1);
  let right = cross(view, [0, 1, 0]);
  if (norm(right) < 1e-6) right = cross(view, [1, 0, 0]);
  right = normalize(right);
  const up = normalize(cross(right, view));
  return { right, up, eye };
}

function makeCamera(points: Array<{ p: Vec3; r: number }>, view: { x: number; y: number; w: number; h: number }): Camera {
  const frame = cameraFrame();
  const finite = points.length ? points : [{ p: [0, 0, 0] as Vec3, r: 1 }];
  const center = finite.reduce((acc, item) => add(acc, item.p), [0, 0, 0] as Vec3).map((v) => v / finite.length) as Vec3;
  const cam = finite.map((item) => {
    const rel = sub(item.p, center);
    return { x: dot(rel, frame.right), y: dot(rel, frame.up), z: dot(rel, frame.eye), r: item.r };
  });
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const item of cam) {
    minX = Math.min(minX, item.x - item.r);
    maxX = Math.max(maxX, item.x + item.r);
    minY = Math.min(minY, item.y - item.r);
    maxY = Math.max(maxY, item.y + item.r);
  }
  const spanX = Math.max(1e-3, maxX - minX);
  const spanY = Math.max(1e-3, maxY - minY);
  const scale = Math.min((view.w * 0.86) / spanX, (view.h * 0.86) / spanY);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  const cx = view.x + view.w / 2;
  const cy = view.y + view.h / 2;
  return {
    scale,
    project(p: Vec3) {
      const rel = sub(p, center);
      return {
        x: cx + (dot(rel, frame.right) - midX) * scale,
        y: cy - (dot(rel, frame.up) - midY) * scale,
        z: dot(rel, frame.eye),
      };
    },
  };
}

function svgDoc(body: string, w: number, h: number, renderer: string, geometry: string, extra = ""): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" data-zs-renderer="${renderer}" data-zs-geometry="${geometry}"${extra}>
  <rect width="100%" height="100%" fill="${ZS_PAPER}"/>
  ${body}
</svg>`;
}

function caption(text: string): string {
  return `<text x="8" y="34" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">${xml(text)}</text>`;
}

function scaleBar(camera: Camera, y: number): string {
  const px = Math.max(36, camera.scale * 5);
  const angstrom = px / camera.scale;
  const label = angstrom >= 8 ? "10 A" : angstrom >= 3 ? "5 A" : "2 A";
  const width = label === "10 A" ? camera.scale * 10 : label === "5 A" ? camera.scale * 5 : camera.scale * 2;
  return `<line data-scale="1" x1="24" y1="${y}" x2="${(24 + width).toFixed(1)}" y2="${y}" stroke="${ZS_INK}" stroke-width="1.4"/>
  <text x="24" y="${y + 14}" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">${label}</text>`;
}

type Primitive = { z: number; svg: string };

function spherePrimitives(atoms: Atom[], camera: Camera, radiusFor: (atom: Atom) => number): Primitive[] {
  const colors = [...new Set(atoms.map((atom) => elementColor(atom.element)))];
  const defs = colors.map((color) => {
    const id = `g${color.slice(1)}`;
    return `<radialGradient id="${id}" cx="32%" cy="30%" r="68%"><stop offset="0%" stop-color="#ffffff"/><stop offset="42%" stop-color="${color}"/><stop offset="100%" stop-color="${mixHex(color, "#000000", 0.45)}"/></radialGradient>`;
  }).join("");
  const projected = atoms.map((atom) => ({ atom, q: camera.project([atom.x, atom.y, atom.z]) }));
  const zMid = projected.reduce((sum, item) => sum + item.q.z, 0) / Math.max(1, projected.length);
  const circles = projected.map(({ atom, q }) => {
    const depth = Math.max(0.75, Math.min(1.25, 1 + 0.02 * (q.z - zMid)));
    const r = Math.max(1.4, radiusFor(atom) * camera.scale * depth);
    const color = elementColor(atom.element);
    return {
      z: q.z,
      svg: `<circle data-atom="1" data-world="${atom.x.toFixed(3)},${atom.y.toFixed(3)},${atom.z.toFixed(3)}" cx="${q.x.toFixed(2)}" cy="${q.y.toFixed(2)}" r="${r.toFixed(2)}" fill="url(#g${color.slice(1)})"/>`,
    };
  });
  return [{ z: -1e9, svg: `<defs>${defs}</defs>` }, ...circles];
}

function bondPrimitives(atoms: Atom[], bonds: Array<[number, number]>, camera: Camera): Primitive[] {
  const width = Math.max(1.3, 0.14 * camera.scale);
  return bonds.flatMap(([i, j]) => {
    const a = atoms[i];
    const b = atoms[j];
    if (!a || !b) return [];
    const pa = camera.project([a.x, a.y, a.z]);
    const pb = camera.project([b.x, b.y, b.z]);
    const mx = (pa.x + pb.x) / 2;
    const my = (pa.y + pb.y) / 2;
    const z = (pa.z + pb.z) / 2;
    return [{
      z,
      svg: `<line data-bond="1" x1="${pa.x.toFixed(2)}" y1="${pa.y.toFixed(2)}" x2="${mx.toFixed(2)}" y2="${my.toFixed(2)}" stroke="${elementColor(a.element)}" stroke-width="${width.toFixed(2)}" stroke-linecap="round"/>
        <line data-bond="1" x1="${mx.toFixed(2)}" y1="${my.toFixed(2)}" x2="${pb.x.toFixed(2)}" y2="${pb.y.toFixed(2)}" stroke="${elementColor(b.element)}" stroke-width="${width.toFixed(2)}" stroke-linecap="round"/>`,
    }];
  });
}

function paint(primitives: Primitive[]): string {
  return primitives.sort((a, b) => a.z - b.z).map((item) => item.svg).join("");
}

function elementLegend(atoms: Atom[], y: number): string {
  const seen: string[] = [];
  for (const atom of atoms) if (!seen.includes(atom.element)) seen.push(atom.element);
  return seen.slice(0, 8).map((el, index) => {
    const x = 24 + index * 48;
    return `<circle cx="${x}" cy="${y}" r="5" fill="${elementColor(el)}"/><text x="${x + 8}" y="${y + 3}" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">${xml(el)}</text>`;
  }).join("");
}

function atomTable(atoms: Atom[]): string {
  return [
    "element\tname\tresname\tchain\tresi\tx\ty\tz\tss",
    ...atoms.map((atom) => [atom.element, atom.name, atom.resName, atom.chain, atom.resSeq, atom.x.toFixed(3), atom.y.toFixed(3), atom.z.toFixed(3), atom.ss].join("\t")),
  ].join("\n") + "\n";
}

function limitAtoms(atoms: Atom[], metrics: Record<string, string | number>): Atom[] {
  metrics.n_atoms = atoms.length;
  if (atoms.length <= 1500) return atoms;
  metrics.truncated = atoms.length - 1500;
  return atoms.slice(0, 1500);
}

function requireAtoms(kind: string, atoms: Atom[]): Atom[] {
  if (!atoms.length) {
    throw new Error(`${kind} needs PDB, XYZ, or a table with x, y, and z columns`);
  }
  return atoms;
}

const VIEW = { x: 16, y: 46, w: 688, h: 390 };
const CANVAS = { w: 720, h: 500 };

function renderMol3d(atoms: Atom[], title: string): SpecializedFigure {
  const metrics: Record<string, string | number> = { renderer: "cpk-spheres" };
  const drawn = limitAtoms(requireAtoms("mol3d", atoms), metrics);
  const heavy = drawn.filter((atom) => atom.element !== "H");
  const show = drawn.length > 120 && heavy.length ? heavy : drawn;
  const camera = makeCamera(show.map((atom) => ({ p: [atom.x, atom.y, atom.z], r: vdw(atom.element) })), VIEW);
  const body = [
    pubTitle(title),
    caption("CPK space-filling projection"),
    paint(spherePrimitives(show, camera, (atom) => vdw(atom.element) * 0.92)),
    elementLegend(show, 478),
    scaleBar(camera, 456),
  ].join("");
  return {
    svg: svgDoc(body, CANVAS.w, CANVAS.h, "cpk-spheres", "orthographic-3d", ` data-zs-atoms="${show.length}"`),
    table: atomTable(show),
    indexNote: "CPK space-filling orthographic render of atomic coordinates",
    metrics: { ...metrics, n_atoms_drawn: show.length },
  };
}

function renderBallStick(atoms: Atom[], title: string): SpecializedFigure {
  const metrics: Record<string, string | number> = { renderer: "ball-and-stick" };
  const drawn = limitAtoms(requireAtoms("ball_stick", atoms), metrics);
  const bonds = inferBonds(drawn);
  const camera = makeCamera(drawn.map((atom) => ({ p: [atom.x, atom.y, atom.z], r: covalent(atom.element) })), VIEW);
  const body = [
    pubTitle(title),
    caption("Ball-and-stick projection"),
    paint([
      ...bondPrimitives(drawn, bonds, camera),
      ...spherePrimitives(drawn, camera, (atom) => Math.max(0.28, covalent(atom.element) * 0.55)),
    ]),
    elementLegend(drawn, 478),
    scaleBar(camera, 456),
  ].join("");
  metrics.n_bonds = bonds.length;
  return {
    svg: svgDoc(body, CANVAS.w, CANVAS.h, "ball-and-stick", "orthographic-3d", ` data-zs-atoms="${drawn.length}" data-zs-bonds="${bonds.length}"`),
    table: atomTable(drawn),
    indexNote: "Ball-and-stick model with covalent bonds from interatomic distance",
    metrics: { ...metrics, n_atoms_drawn: drawn.length },
  };
}

function catmull(points: Vec3[]): Vec3[] {
  if (points.length < 2) return points.slice();
  const padded = [points[0] as Vec3, ...points, points[points.length - 1] as Vec3];
  const out: Vec3[] = [];
  for (let i = 0; i < padded.length - 3; i += 1) {
    const p0 = padded[i] as Vec3;
    const p1 = padded[i + 1] as Vec3;
    const p2 = padded[i + 2] as Vec3;
    const p3 = padded[i + 3] as Vec3;
    const steps = 4;
    for (let s = 0; s < steps; s += 1) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      out.push([
        0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
        0.5 * ((2 * p1[2]) + (-p0[2] + p2[2]) * t + (2 * p0[2] - 5 * p1[2] + 4 * p2[2] - p3[2]) * t2 + (-p0[2] + 3 * p1[2] - 3 * p2[2] + p3[2]) * t3),
      ]);
    }
  }
  out.push(points[points.length - 1] as Vec3);
  return out;
}

function framesOf(points: Vec3[]): Array<{ b: Vec3 }> {
  const tangents = points.map((point, index) => {
    const prev = points[Math.max(0, index - 1)] as Vec3;
    const next = points[Math.min(points.length - 1, index + 1)] as Vec3;
    return normalize(sub(next, prev));
  });
  let normal = cross(tangents[0] ?? [0, 0, 1], Math.abs((tangents[0] ?? [0, 0, 1])[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  normal = normalize(normal);
  return tangents.map((tangent) => {
    normal = normalize(sub(normal, mul(tangent, dot(normal, tangent))));
    return { b: normalize(cross(tangent, normal)) };
  });
}

type RibbonQuad = { poly: [Vec3, Vec3, Vec3, Vec3]; ss: string; color: string };

function ribbonQuads(atoms: Atom[], mode: "cartoon" | "ribbon"): RibbonQuad[] {
  assignSecondary(atoms);
  const cas = traceAtoms(atoms);
  if (cas.length < 3) {
    throw new Error(`${mode} needs at least three CA atoms (PDB atom name CA, or one atom per residue)`);
  }
  const segments: Array<{ ss: "H" | "E" | "C"; points: Vec3[] }> = [];
  for (const entry of cas) {
    const ss = mode === "ribbon" ? "C" : entry.atom.ss;
    const point: Vec3 = [entry.atom.x, entry.atom.y, entry.atom.z];
    const prev = segments[segments.length - 1];
    const prevPoint = prev?.points[prev.points.length - 1];
    const broken = prevPoint ? dist(prevPoint, point) > 4.8 || prev?.ss !== ss : false;
    if (!prev || broken) segments.push({ ss, points: [point] });
    else prev.points.push(point);
  }
  const quads: RibbonQuad[] = [];
  for (const segment of segments) {
    if (segment.points.length < 2) continue;
    const smooth = catmull(segment.points);
    const frames = framesOf(smooth);
    const color = mode === "ribbon"
      ? ZS_DOWN
      : segment.ss === "H"
        ? "#E69F00"
        : segment.ss === "E"
          ? "#56B4E9"
          : "#999999";
    const base = mode === "ribbon" ? 0.72 : segment.ss === "H" ? 1.25 : segment.ss === "E" ? 1.45 : 0.32;
    for (let i = 0; i < smooth.length - 1; i += 1) {
      const t = segment.ss === "E" ? i / Math.max(1, smooth.length - 2) : 0;
      const taper = segment.ss === "E" && t > 0.72 ? 1 - (t - 0.72) / 0.28 * 0.75 : 1;
      const width = base * taper;
      const a = smooth[i] as Vec3;
      const b = smooth[i + 1] as Vec3;
      const ba = frames[i]?.b ?? [1, 0, 0];
      const bb = frames[i + 1]?.b ?? ba;
      const mark = mode === "ribbon" ? "trace" : segment.ss;
      quads.push({
        poly: [add(a, mul(ba, -width)), add(a, mul(ba, width)), add(b, mul(bb, width)), add(b, mul(bb, -width))],
        ss: mark,
        color,
      });
    }
  }
  return quads;
}

function renderTrace(kind: "cartoon" | "ribbon", atoms: Atom[], title: string): SpecializedFigure {
  const quads = ribbonQuads(requireAtoms(kind, atoms), kind);
  if (!quads.length) throw new Error(`${kind} could not build a backbone trace from the CA atoms`);
  const samples = quads.flatMap((quad) => quad.poly.map((p) => ({ p, r: 1.2 })));
  const camera = makeCamera(samples, VIEW);
  const light = normalize([0.3, 0.7, 0.6]);
  const frame = cameraFrame();
  const lightWorld = normalize(add(add(mul(frame.right, light[0]), mul(frame.up, light[1])), mul(frame.eye, light[2])));
  const primitives: Primitive[] = quads.map((quad) => {
    const projected = quad.poly.map((p) => camera.project(p));
    const z = projected.reduce((sum, p) => sum + p.z, 0) / 4;
    const n = normalize(cross(sub(quad.poly[1], quad.poly[0]), sub(quad.poly[3], quad.poly[0])));
    const intensity = 0.42 + 0.58 * Math.abs(dot(n, lightWorld));
    const fill = mixHex(quad.color, intensity > 0.7 ? "#ffffff" : "#000000", intensity > 0.7 ? (intensity - 0.7) / 1.2 : (0.7 - intensity) / 1.4);
    const points = projected.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
    return { z, svg: `<polygon data-tri="1" data-ss="${quad.ss}" points="${points}" fill="${fill}" stroke="${quad.color}" stroke-width="0.3"/>` };
  });
  const legend = kind === "cartoon"
    ? `<rect x="24" y="470" width="10" height="10" fill="#E69F00"/><text x="38" y="479" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">helix</text>
       <rect x="90" y="470" width="10" height="10" fill="#56B4E9"/><text x="104" y="479" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">sheet</text>
       <rect x="160" y="470" width="10" height="10" fill="#999999"/><text x="174" y="479" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">coil</text>`
    : `<rect x="24" y="470" width="10" height="10" fill="${ZS_DOWN}"/><text x="38" y="479" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">N to C ribbon</text>`;
  const renderer = kind === "cartoon" ? "cartoon-ribbon" : "backbone-ribbon";
  const body = [
    pubTitle(title),
    caption(kind === "cartoon" ? "Secondary-structure cartoon" : "Backbone ribbon"),
    paint(primitives),
    scaleBar(camera, 448),
    legend,
  ].join("");
  const helixCount = atoms.filter((atom) => atom.name.toUpperCase() === "CA" && atom.ss === "H").length;
  return {
    svg: svgDoc(body, CANVAS.w, CANVAS.h, renderer, "orthographic-3d", ` data-zs-triangles="${quads.length}"`),
    table: atomTable(traceAtoms(atoms).map((entry) => entry.atom)),
    indexNote: kind === "cartoon"
      ? "Protein cartoon from CA trace with helix and sheet assignment"
      : "Backbone ribbon following the CA trace",
    metrics: { renderer, n_ca: traceAtoms(atoms).length, n_quads: quads.length, n_helix_ca: helixCount },
  };
}

function gridIndex(grid: DensityGrid, i: number, j: number, k: number): number {
  return (k * grid.ny + j) * grid.nx + i;
}

function fieldFromAtoms(atoms: Atom[], mode: "gaussian" | "vdw"): DensityGrid {
  const heavy = atoms.filter((atom) => atom.element !== "H");
  const source = heavy.length ? heavy : atoms;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const atom of source) {
    const reach = mode === "vdw" ? vdw(atom.element) + 1.6 : 3.2;
    minX = Math.min(minX, atom.x - reach);
    minY = Math.min(minY, atom.y - reach);
    minZ = Math.min(minZ, atom.z - reach);
    maxX = Math.max(maxX, atom.x + reach);
    maxY = Math.max(maxY, atom.y + reach);
    maxZ = Math.max(maxZ, atom.z + reach);
  }
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1);
  const spacingN = Math.min(0.9, Math.max(span / 16, 0.35));
  const nx = Math.max(8, Math.min(18, Math.ceil((maxX - minX) / spacingN) + 1));
  const ny = Math.max(8, Math.min(18, Math.ceil((maxY - minY) / spacingN) + 1));
  const nz = Math.max(8, Math.min(18, Math.ceil((maxZ - minZ) / spacingN) + 1));
  const spacing: Vec3 = [(maxX - minX) / Math.max(1, nx - 1), (maxY - minY) / Math.max(1, ny - 1), (maxZ - minZ) / Math.max(1, nz - 1)];
  const origin: Vec3 = [minX, minY, minZ];
  const values = new Float64Array(nx * ny * nz);
  const sigma = mode === "gaussian" ? 1.05 : 1;
  for (const atom of source) {
    const reach = mode === "vdw" ? vdw(atom.element) + 1.4 : 3.1 * sigma;
    const i0 = Math.max(0, Math.floor((atom.x - reach - origin[0]) / spacing[0]));
    const j0 = Math.max(0, Math.floor((atom.y - reach - origin[1]) / spacing[1]));
    const k0 = Math.max(0, Math.floor((atom.z - reach - origin[2]) / spacing[2]));
    const i1 = Math.min(nx - 1, Math.ceil((atom.x + reach - origin[0]) / spacing[0]));
    const j1 = Math.min(ny - 1, Math.ceil((atom.y + reach - origin[1]) / spacing[1]));
    const k1 = Math.min(nz - 1, Math.ceil((atom.z + reach - origin[2]) / spacing[2]));
    for (let k = k0; k <= k1; k += 1) {
      for (let j = j0; j <= j1; j += 1) {
        for (let i = i0; i <= i1; i += 1) {
          const x = origin[0] + i * spacing[0];
          const y = origin[1] + j * spacing[1];
          const z = origin[2] + k * spacing[2];
          const d = Math.hypot(x - atom.x, y - atom.y, z - atom.z);
          const idx = (k * ny + j) * nx + i;
          if (mode === "gaussian") {
            if (d < reach) values[idx] += Math.exp(-(d * d) / (sigma * sigma));
          } else if (d < reach) {
            values[idx] = Math.max(values[idx], 1 - d / reach);
          }
        }
      }
    }
  }
  return { nx, ny, nz, origin, spacing, values };
}

function surfaceNet(grid: DensityGrid, threshold: number): TriangleMesh {
  const { nx, ny, nz } = grid;
  const cell = (i: number, j: number, k: number) => (k * (ny - 1) + j) * (nx - 1) + i;
  const vertAt = new Int32Array((nx - 1) * (ny - 1) * (nz - 1));
  vertAt.fill(-1);
  const vertices: Vec3[] = [];
  const corners: Array<[number, number, number]> = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  const edges: Array<[number, number]> = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < nz - 1; k += 1) {
    for (let j = 0; j < ny - 1; j += 1) {
      for (let i = 0; i < nx - 1; i += 1) {
        const vals = corners.map(([di, dj, dk]) => grid.values[gridIndex(grid, i + di, j + dj, k + dk)] ?? 0);
        const inside = vals.map((value) => value >= threshold);
        const count = inside.reduce((sum, flag) => sum + (flag ? 1 : 0), 0);
        if (count === 0 || count === 8) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let n = 0;
        for (const [a, b] of edges) {
          if (inside[a] === inside[b]) continue;
          const va = vals[a] ?? 0;
          const vb = vals[b] ?? 0;
          const t = (threshold - va) / (vb - va || 1e-9);
          const ca = corners[a] ?? [0, 0, 0];
          const cb = corners[b] ?? [0, 0, 0];
          sx += i + ca[0] + (cb[0] - ca[0]) * t;
          sy += j + ca[1] + (cb[1] - ca[1]) * t;
          sz += k + ca[2] + (cb[2] - ca[2]) * t;
          n += 1;
        }
        if (!n) continue;
        vertices.push([
          grid.origin[0] + (sx / n) * grid.spacing[0],
          grid.origin[1] + (sy / n) * grid.spacing[1],
          grid.origin[2] + (sz / n) * grid.spacing[2],
        ]);
        vertAt[cell(i, j, k)] = vertices.length - 1;
      }
    }
  }
  const vid = (i: number, j: number, k: number) => {
    if (i < 0 || j < 0 || k < 0 || i >= nx - 1 || j >= ny - 1 || k >= nz - 1) return -1;
    return vertAt[cell(i, j, k)] ?? -1;
  };
  const faces: Array<[number, number, number]> = [];
  const push = (ids: number[], flip: boolean) => {
    const v = ids.filter((id) => id >= 0);
    if (v.length < 3) return;
    const order = flip ? [v[0] as number, v[v.length - 1] as number, v[v.length - 2] as number, v.length > 3 ? v[1] as number : -1] : v;
    const a = order[0] as number;
    const b = order[1] as number;
    const c = order[2] as number;
    if (a !== b && b !== c && a !== c) faces.push([a, b, c]);
    if (v.length > 3) {
      const d = flip ? v[1] as number : v[3] as number;
      const mid = flip ? v[2] as number : c;
      if (a !== mid && mid !== d && a !== d) faces.push([a, mid, d]);
    }
  };
  const edgePass = (
    axis: "x" | "y" | "z",
  ) => {
    const iMax = axis === "x" ? nx - 1 : nx;
    const jMax = axis === "y" ? ny - 1 : ny;
    const kMax = axis === "z" ? nz - 1 : nz;
    for (let k = 0; k < kMax; k += 1) {
      for (let j = 0; j < jMax; j += 1) {
        for (let i = 0; i < iMax; i += 1) {
          const a = axis === "x" ? [i, j, k] : axis === "y" ? [i, j, k] : [i, j, k];
          const b = axis === "x" ? [i + 1, j, k] : axis === "y" ? [i, j + 1, k] : [i, j, k + 1];
          const va = grid.values[gridIndex(grid, a[0], a[1], a[2])] ?? 0;
          const vb = grid.values[gridIndex(grid, b[0], b[1], b[2])] ?? 0;
          if ((va >= threshold) === (vb >= threshold)) continue;
          const quad = axis === "x"
            ? [vid(i, j - 1, k - 1), vid(i, j, k - 1), vid(i, j, k), vid(i, j - 1, k)]
            : axis === "y"
              ? [vid(i - 1, j, k - 1), vid(i, j, k - 1), vid(i, j, k), vid(i - 1, j, k)]
              : [vid(i - 1, j - 1, k), vid(i, j - 1, k), vid(i, j, k), vid(i - 1, j, k)];
          push(quad, va >= threshold);
        }
      }
    }
  };
  edgePass("x");
  edgePass("y");
  edgePass("z");
  return { vertices, faces };
}

function shadeMesh(
  mesh: TriangleMesh,
  colorFor: (face: [number, number, number], index: number) => string,
  stroke: string | null,
  markVertices = false,
): { body: string; triangles: number } {
  const samples = mesh.vertices.map((p) => ({ p, r: 0.2 }));
  const camera = makeCamera(samples, VIEW);
  const frame = cameraFrame();
  const light = normalize([0.25, 0.55, 0.8]);
  const lightWorld = normalize(add(add(mul(frame.right, light[0]), mul(frame.up, light[1])), mul(frame.eye, light[2])));
  const primitives: Primitive[] = [];
  mesh.faces.forEach((face, index) => {
    const a = mesh.vertices[face[0]];
    const b = mesh.vertices[face[1]];
    const c = mesh.vertices[face[2]];
    if (!a || !b || !c) return;
    const pa = camera.project(a);
    const pb = camera.project(b);
    const pc = camera.project(c);
    const area = Math.abs((pb.x - pa.x) * (pc.y - pa.y) - (pc.x - pa.x) * (pb.y - pa.y));
    if (area < 0.35) return;
    const n = normalize(cross(sub(b, a), sub(c, a)));
    const intensity = 0.4 + 0.6 * Math.abs(dot(n, lightWorld));
    const base = colorFor(face, index);
    const fill = mixHex(base, intensity > 0.72 ? "#ffffff" : "#000000", intensity > 0.72 ? (intensity - 0.72) : (0.72 - intensity) / 1.5);
    const strokeAttr = stroke ? ` stroke="${stroke}" stroke-width="0.45"` : ` stroke="${fill}" stroke-width="0.2"`;
    primitives.push({
      z: (pa.z + pb.z + pc.z) / 3,
      svg: `<polygon data-tri="1" points="${pa.x.toFixed(2)},${pa.y.toFixed(2)} ${pb.x.toFixed(2)},${pb.y.toFixed(2)} ${pc.x.toFixed(2)},${pc.y.toFixed(2)}" fill="${fill}"${strokeAttr}/>`,
    });
  });
  const markers = markVertices
    ? mesh.vertices.map((vertex) => {
      const q = camera.project(vertex);
      return `<circle data-vertex="1" data-world="${vertex[0].toFixed(3)},${vertex[1].toFixed(3)},${vertex[2].toFixed(3)}" cx="${q.x.toFixed(2)}" cy="${q.y.toFixed(2)}" r="2.2" fill="${ZS_INK}"/>`;
    }).join("")
    : "";
  return { body: paint(primitives) + markers, triangles: primitives.length };
}

function chainColor(chain: string): string {
  let hash = 0;
  for (let i = 0; i < chain.length; i += 1) hash = (Math.imul(hash, 31) + chain.charCodeAt(i)) >>> 0;
  return seriesColor(hash);
}

function nearestChain(atoms: Atom[], p: Vec3): string {
  let best = atoms[0]?.chain ?? "A";
  let bestD = Infinity;
  for (const atom of atoms) {
    const d = (atom.x - p[0]) ** 2 + (atom.y - p[1]) ** 2 + (atom.z - p[2]) ** 2;
    if (d < bestD) {
      bestD = d;
      best = atom.chain;
    }
  }
  return best;
}

function renderSurface(structure: Structure, title: string): SpecializedFigure {
  const atoms = structure.atoms.filter((atom) => atom.element !== "H");
  const grid = structure.grid ?? (atoms.length ? fieldFromAtoms(atoms.length ? atoms : structure.atoms, "vdw") : undefined);
  if (!grid) throw new Error("surface_protein needs atomic coordinates or a density grid (i, j, k, value)");
  const max = grid.values.reduce((m, v) => Math.max(m, v), 0);
  if (!(max > 0)) throw new Error("surface_protein density is empty");
  const threshold = structure.grid ? max * 0.35 : 0.18;
  const mesh = surfaceNet(grid, threshold);
  if (mesh.faces.length < 4) throw new Error("surface_protein could not extract a solvent-accessible surface");
  const shaded = shadeMesh(mesh, (face) => {
    const a = mesh.vertices[face[0]];
    const b = mesh.vertices[face[1]];
    const c = mesh.vertices[face[2]];
    if (!a || !b || !c || !atoms.length) return "#56B4E9";
    const mid: Vec3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    return chainColor(nearestChain(atoms, mid));
  }, null);
  if (shaded.triangles < 4) throw new Error("surface_protein could not extract a solvent-accessible surface");
  const body = [pubTitle(title), caption("Solvent-accessible surface"), shaded.body].join("");
  return {
    svg: svgDoc(body, CANVAS.w, CANVAS.h, "solvent-accessible-surface", "isosurface-3d", ` data-zs-triangles="${shaded.triangles}"`),
    table: atoms.length ? atomTable(atoms) : "i\tj\tk\tvalue\n",
    indexNote: "Solvent-accessible surface extracted with a surface net",
    metrics: { renderer: "solvent-accessible-surface", n_triangles: shaded.triangles, n_atoms: atoms.length },
  };
}

const MARCH: Record<number, Array<[number, number]>> = {
  1: [[3, 0]],
  2: [[0, 1]],
  3: [[3, 1]],
  4: [[1, 2]],
  5: [[3, 0], [1, 2]],
  6: [[0, 2]],
  7: [[3, 2]],
  8: [[2, 3]],
  9: [[0, 2]],
  10: [[0, 1], [2, 3]],
  11: [[1, 2]],
  12: [[1, 3]],
  13: [[0, 1]],
  14: [[0, 3]],
};

function contourLines(grid: DensityGrid): Array<{ a: Vec3; b: Vec3; level: number }> {
  let max = 0;
  let pi = 0;
  let pj = 0;
  let pk = 0;
  for (let k = 0; k < grid.nz; k += 1) {
    for (let j = 0; j < grid.ny; j += 1) {
      for (let i = 0; i < grid.nx; i += 1) {
        const value = grid.values[gridIndex(grid, i, j, k)] ?? 0;
        if (value > max) {
          max = value;
          pi = i;
          pj = j;
          pk = k;
        }
      }
    }
  }
  if (!(max > 0)) return [];
  const levels = [0.28, 0.48, 0.68, 0.86].map((t) => max * t);
  const planes: Array<{ fixed: "i" | "j" | "k"; at: number }> = [
    { fixed: "k", at: pk },
    { fixed: "j", at: pj },
    { fixed: "i", at: pi },
  ];
  const lines: Array<{ a: Vec3; b: Vec3; level: number }> = [];
  for (const plane of planes) {
    for (const level of levels) {
      const height = plane.fixed === "k" ? grid.ny : plane.fixed === "j" ? grid.nz : grid.nz;
      const width = plane.fixed === "i" ? grid.ny : grid.nx;
      const sample = (u: number, v: number) => {
        if (plane.fixed === "k") return grid.values[gridIndex(grid, u, v, plane.at)] ?? 0;
        if (plane.fixed === "j") return grid.values[gridIndex(grid, u, plane.at, v)] ?? 0;
        return grid.values[gridIndex(grid, plane.at, u, v)] ?? 0;
      };
      const toWorld = (u: number, v: number): Vec3 => {
        if (plane.fixed === "k") return [grid.origin[0] + u * grid.spacing[0], grid.origin[1] + v * grid.spacing[1], grid.origin[2] + plane.at * grid.spacing[2]];
        if (plane.fixed === "j") return [grid.origin[0] + u * grid.spacing[0], grid.origin[1] + plane.at * grid.spacing[1], grid.origin[2] + v * grid.spacing[2]];
        return [grid.origin[0] + plane.at * grid.spacing[0], grid.origin[1] + u * grid.spacing[1], grid.origin[2] + v * grid.spacing[2]];
      };
      for (let v = 0; v < height - 1; v += 1) {
        for (let u = 0; u < width - 1; u += 1) {
          const vals = [sample(u, v), sample(u + 1, v), sample(u + 1, v + 1), sample(u, v + 1)];
          let mask = 0;
          if ((vals[0] ?? 0) >= level) mask |= 1;
          if ((vals[1] ?? 0) >= level) mask |= 2;
          if ((vals[2] ?? 0) >= level) mask |= 4;
          if ((vals[3] ?? 0) >= level) mask |= 8;
          const pairs = MARCH[mask];
          if (!pairs) continue;
          const edgePoint = (edge: number): Vec3 => {
            const map: Array<[[number, number], [number, number], number, number]> = [
              [[u, v], [u + 1, v], 0, 1],
              [[u + 1, v], [u + 1, v + 1], 1, 2],
              [[u, v + 1], [u + 1, v + 1], 3, 2],
              [[u, v], [u, v + 1], 0, 3],
            ];
            const spec = map[edge];
            if (!spec) return toWorld(u, v);
            const [p0, p1, ia, ib] = spec;
            const va = vals[ia] ?? 0;
            const vb = vals[ib] ?? 0;
            const t = (level - va) / (vb - va || 1e-9);
            return toWorld(p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t);
          };
          for (const [ea, eb] of pairs) lines.push({ a: edgePoint(ea), b: edgePoint(eb), level });
        }
      }
    }
  }
  return lines;
}

function renderElectron(structure: Structure, title: string): SpecializedFigure {
  const atoms = structure.atoms;
  const grid = structure.grid ?? (atoms.length ? fieldFromAtoms(atoms, "gaussian") : undefined);
  if (!grid) throw new Error("electron needs a density grid (i, j, k, value) or atomic coordinates");
  const lines = contourLines(grid);
  if (lines.length < 4) throw new Error("electron could not trace density contours on the orthogonal peak slices");
  const camera = makeCamera(lines.flatMap((line) => [{ p: line.a, r: 0.1 }, { p: line.b, r: 0.1 }]), VIEW);
  const maxLevel = Math.max(...lines.map((line) => line.level));
  const svgLines = lines.map((line) => {
    const a = camera.project(line.a);
    const b = camera.project(line.b);
    const color = line.level > maxLevel * 0.75 ? ZS_UP : line.level > maxLevel * 0.5 ? "#0072B2" : "#56B4E9";
    return `<line data-contour="1" x1="${a.x.toFixed(2)}" y1="${a.y.toFixed(2)}" x2="${b.x.toFixed(2)}" y2="${b.y.toFixed(2)}" stroke="${color}" stroke-width="1.15"/>`;
  }).join("");
  const body = [pubTitle(title), caption("Electron-density contours"), svgLines, scaleBar(camera, 456)].join("");
  return {
    svg: svgDoc(body, CANVAS.w, CANVAS.h, "electron-density-contours", "density-3d", ` data-zs-contours="${lines.length}"`),
    table: atoms.length ? atomTable(atoms) : "i\tj\tk\tvalue\n",
    indexNote: "Electron-density contours on three orthogonal slices through the peak",
    metrics: { renderer: "electron-density-contours", n_segments: lines.length, n_atoms: atoms.length },
  };
}

function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const dest = y * (width * 4 + 1);
    raw[dest] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), dest + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const chunk = (type: string, data: Buffer) => {
    const name = Buffer.from(type, "latin1");
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([name, data])) >>> 0, 0);
    return Buffer.concat([length, name, data, crc]);
  };
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function sampleGrid(grid: DensityGrid, p: Vec3): number {
  const gx = (p[0] - grid.origin[0]) / grid.spacing[0];
  const gy = (p[1] - grid.origin[1]) / grid.spacing[1];
  const gz = (p[2] - grid.origin[2]) / grid.spacing[2];
  if (gx < 0 || gy < 0 || gz < 0 || gx > grid.nx - 1 || gy > grid.ny - 1 || gz > grid.nz - 1) return 0;
  const i = Math.min(grid.nx - 2, Math.floor(gx));
  const j = Math.min(grid.ny - 2, Math.floor(gy));
  const k = Math.min(grid.nz - 2, Math.floor(gz));
  const tx = gx - i;
  const ty = gy - j;
  const tz = gz - k;
  const at = (ii: number, jj: number, kk: number) => grid.values[gridIndex(grid, ii, jj, kk)] ?? 0;
  const c000 = at(i, j, k);
  const c100 = at(i + 1, j, k);
  const c010 = at(i, j + 1, k);
  const c110 = at(i + 1, j + 1, k);
  const c001 = at(i, j, k + 1);
  const c101 = at(i + 1, j, k + 1);
  const c011 = at(i, j + 1, k + 1);
  const c111 = at(i + 1, j + 1, k + 1);
  const c00 = c000 * (1 - tx) + c100 * tx;
  const c10 = c010 * (1 - tx) + c110 * tx;
  const c01 = c001 * (1 - tx) + c101 * tx;
  const c11 = c011 * (1 - tx) + c111 * tx;
  const c0 = c00 * (1 - ty) + c10 * ty;
  const c1 = c01 * (1 - ty) + c11 * ty;
  return c0 * (1 - tz) + c1 * tz;
}

function raymarch(grid: DensityGrid): { png: Buffer; span: number } {
  const width = 220;
  const height = 220;
  const rgba = new Uint8Array(width * height * 4);
  const frame = cameraFrame();
  const max = grid.values.reduce((m, v) => Math.max(m, v), 0);
  if (!(max > 0)) throw new Error("raycast_volume density is empty");
  const center: Vec3 = [
    grid.origin[0] + ((grid.nx - 1) * grid.spacing[0]) / 2,
    grid.origin[1] + ((grid.ny - 1) * grid.spacing[1]) / 2,
    grid.origin[2] + ((grid.nz - 1) * grid.spacing[2]) / 2,
  ];
  const extent = Math.max(grid.nx * grid.spacing[0], grid.ny * grid.spacing[1], grid.nz * grid.spacing[2]) * 0.62;
  const steps = 36;
  const step = (2 * extent) / steps;
  const forward = mul(frame.eye, -1);
  let minL = 255;
  let maxL = 0;
  const upColor = [0xd5, 0x5e, 0x00];
  const downColor = [0x00, 0x72, 0xb2];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const fx = ((x + 0.5) / width - 0.5) * extent * 2;
      const fy = (0.5 - (y + 0.5) / height) * extent * 2;
      let pos = add(add(add(center, mul(frame.right, fx)), mul(frame.up, fy)), mul(forward, -extent));
      let r = 0;
      let g = 0;
      let b = 0;
      let alpha = 0;
      for (let s = 0; s < steps; s += 1) {
        const value = sampleGrid(grid, pos) / max;
        if (value > 0.04) {
          const absorb = 1 - Math.exp(-value * 1.8);
          const a = absorb * (1 - alpha);
          const cr = downColor[0] + (upColor[0] - downColor[0]) * value;
          const cg = downColor[1] + (upColor[1] - downColor[1]) * value;
          const cb = downColor[2] + (upColor[2] - downColor[2]) * value;
          r += cr * a;
          g += cg * a;
          b += cb * a;
          alpha += a;
          if (alpha > 0.97) break;
        }
        pos = add(pos, mul(forward, step));
      }
      const R = Math.round(r + 255 * (1 - alpha));
      const G = Math.round(g + 255 * (1 - alpha));
      const B = Math.round(b + 255 * (1 - alpha));
      const o = (y * width + x) * 4;
      rgba[o] = R;
      rgba[o + 1] = G;
      rgba[o + 2] = B;
      rgba[o + 3] = 255;
      const lum = 0.2126 * R + 0.7152 * G + 0.0722 * B;
      minL = Math.min(minL, lum);
      maxL = Math.max(maxL, lum);
    }
  }
  return { png: encodePng(width, height, rgba), span: (maxL - minL) / 255 };
}

function renderRaycast(structure: Structure, title: string): SpecializedFigure {
  const atoms = structure.atoms;
  const grid = structure.grid ?? (atoms.length ? fieldFromAtoms(atoms, "gaussian") : undefined);
  if (!grid) throw new Error("raycast_volume needs a density grid (i, j, k, value) or atomic coordinates");
  const { png, span } = raymarch(grid);
  const href = `data:image/png;base64,${png.toString("base64")}`;
  const stops = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
    const t = i / 7;
    const fill = mixHex(ZS_DOWN, ZS_UP, t);
    return `<rect x="560" y="${80 + i * 28}" width="16" height="28" fill="${fill}"/>`;
  }).join("");
  const body = `${pubTitle(title)}
    ${caption("Ray-marched volume")}
    <image x="70" y="56" width="420" height="420" href="${href}" xlink:href="${href}"/>
    ${stops}
    <text x="582" y="88" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">high</text>
    <text x="582" y="292" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">low</text>`;
  return {
    svg: svgDoc(body, CANVAS.w, CANVAS.h, "raymarch", "volume-3d", ` data-zs-shade-span="${span.toFixed(3)}"`),
    table: atoms.length ? atomTable(atoms) : "i\tj\tk\tvalue\n",
    indexNote: "Front-to-back ray march of the scalar volume, embedded as a PNG master",
    metrics: { renderer: "raymarch", shade_span: Number(span.toFixed(3)), n_atoms: atoms.length },
  };
}

function renderIso(structure: Structure, title: string): SpecializedFigure {
  const atoms = structure.atoms;
  const grid = structure.grid ?? (atoms.length ? fieldFromAtoms(atoms, "gaussian") : undefined);
  if (!grid) throw new Error("iso_surface needs a density grid (i, j, k, value) or atomic coordinates");
  const max = grid.values.reduce((m, v) => Math.max(m, v), 0);
  if (!(max > 0)) throw new Error("iso_surface density is empty");
  const mesh = surfaceNet(grid, structure.grid ? max * 0.35 : max * 0.42);
  if (mesh.faces.length < 4) throw new Error("iso_surface could not extract a surface at the chosen level");
  const shaded = shadeMesh(mesh, () => "#0072B2", null);
  if (shaded.triangles < 4) throw new Error("iso_surface could not extract a surface at the chosen level");
  const body = [pubTitle(title), caption("Density isosurface"), shaded.body].join("");
  return {
    svg: svgDoc(body, CANVAS.w, CANVAS.h, "marching-surface", "isosurface-3d", ` data-zs-triangles="${shaded.triangles}"`),
    table: atoms.length ? atomTable(atoms) : "i\tj\tk\tvalue\n",
    indexNote: "Isosurface extracted from the scalar field with a surface net",
    metrics: { renderer: "marching-surface", n_triangles: shaded.triangles, n_atoms: atoms.length },
  };
}

function renderMesh(structure: Structure, title: string): SpecializedFigure {
  let mesh = structure.mesh;
  let source: "triangles" | "sas" = "triangles";
  if (!mesh) {
    const atoms = structure.atoms.filter((atom) => atom.element !== "H");
    if (!atoms.length) throw new Error("mesh needs triangle faces (i, j, k) or atomic coordinates to extract a surface mesh");
    const grid = fieldFromAtoms(atoms, "vdw");
    const max = grid.values.reduce((m, v) => Math.max(m, v), 0);
    mesh = surfaceNet(grid, Math.max(0.18, max * 0.2));
    source = "sas";
  }
  if (!mesh.faces.length) throw new Error("mesh has no triangle faces");
  const shaded = shadeMesh(mesh, () => "#56B4E9", ZS_INK, source === "triangles");
  if (!shaded.triangles) throw new Error("mesh projection produced no visible triangles");
  const body = [pubTitle(title), caption(source === "triangles" ? "Triangle mesh" : "Surface mesh extracted from atoms"), shaded.body].join("");
  return {
    svg: svgDoc(body, CANVAS.w, CANVAS.h, "triangle-mesh", "orthographic-3d", ` data-zs-triangles="${shaded.triangles}" data-zs-mesh-source="${source}"`),
    table: ["x\ty\tz", ...mesh.vertices.map((v) => `${v[0]}\t${v[1]}\t${v[2]}`)].join("\n") + "\n",
    indexNote: source === "triangles" ? "Shaded triangle mesh" : "Triangle mesh extracted from the molecular surface",
    metrics: { renderer: "triangle-mesh", mesh_source: source, n_triangles: shaded.triangles, n_vertices: mesh.vertices.length },
  };
}

function oneLetter(resName: string): string {
  const upper = resName.toUpperCase();
  if (upper.length === 1) return upper;
  return AA3[upper] ?? "X";
}

function parseResidues(text: string, atoms: Atom[]): Residue[] {
  const fasta = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (fasta.some((line) => line.startsWith(">"))) {
    const seq = fasta.filter((line) => !line.startsWith(">")).join("").replace(/[^A-Za-z]/g, "").toUpperCase();
    return [...seq].map((aa, index) => ({ aa, score: KD[aa] ?? 0, pos: index + 1 }));
  }
  const rows = rowsOf(text);
  if (rows.length >= 2) {
    const header = rows[0] ?? [];
    const ai = col(header, ["aa", "amino", "residue", "res", "seq"]);
    const scoreI = col(header, ["score", "value", "kd", "hydrophobicity", "signal"]);
    const posI = col(header, ["pos", "resi", "resseq", "i"]);
    if (ai >= 0) {
      const residues: Residue[] = [];
      for (const row of rows.slice(1)) {
        const cell = (row[ai] ?? "").trim();
        if (/^[A-Za-z]{2,}$/.test(cell) && cell.length > 3 && !AA3[cell.toUpperCase()]) {
          [...cell.toUpperCase()].forEach((aa, offset) => {
            residues.push({ aa, score: KD[aa] ?? 0, pos: residues.length + 1 + offset });
          });
          continue;
        }
        const aa = oneLetter(cell);
        if (!/^[A-Z]$/.test(aa)) continue;
        const score = Number.isFinite(num(row[scoreI])) ? num(row[scoreI]) : KD[aa] ?? 0;
        const pos = Number.isFinite(num(row[posI])) ? num(row[posI]) : residues.length + 1;
        residues.push({ aa, score, pos });
      }
      if (residues.length) return residues;
    }
    const chrom = col(header, ["chrom", "chr"]);
    const start = col(header, ["start", "from"]);
    const score = col(header, ["score", "value", "signal"]);
    if (chrom >= 0 && start >= 0) {
      return rows.slice(1).filter((row) => row[chrom]).map((row, index) => ({
        aa: `${row[chrom]}:${row[start] ?? index + 1}`.slice(0, 10),
        score: Number.isFinite(num(row[score])) ? num(row[score]) : index,
        pos: index + 1,
      }));
    }
  }
  if (atoms.length) {
    return traceAtoms(atoms).map((entry, index) => {
      const aa = oneLetter(entry.atom.resName);
      return {
        aa,
        score: KD[aa] ?? 0,
        pos: entry.atom.resSeq || index + 1,
        p: [entry.atom.x, entry.atom.y, entry.atom.z] as Vec3,
      };
    });
  }
  const letters = text.replace(/[^A-Za-z]/g, "").toUpperCase();
  const lines = text.trim().split(/\s+/);
  if (letters.length >= 4 && lines.every((word) => /^[A-Za-z]+$/.test(word))) {
    return [...letters].map((aa, index) => ({ aa, score: KD[aa] ?? 0, pos: index + 1 }));
  }
  return [];
}

function idealPoint(index: number): Vec3 {
  const angle = (index * 100 * Math.PI) / 180;
  return [2.3 * Math.cos(angle), 2.3 * Math.sin(angle), 1.5 * index];
}

function renderHelix(residues: Residue[], title: string): SpecializedFigure {
  if (residues.length < 4) {
    throw new Error("helix_track needs a residue sequence (FASTA, an aa column, or CA atoms)");
  }
  const shown = residues.slice(0, 24);
  const points = shown.map((residue, index) => residue.p ?? idealPoint(index));
  const camera = makeCamera(points.map((p) => ({ p, r: 1.6 })), { x: 360, y: 48, w: 340, h: 400 });
  const wheel = shown.map((residue, index) => {
    const angle = -Math.PI / 2 + index * ((100 * Math.PI) / 180);
    const x = 200 + Math.cos(angle) * 128;
    const y = 292 + Math.sin(angle) * 128;
    const fill = divergeColor(residue.score, 4.5);
    const label = residue.aa.length === 1 ? residue.aa : String(residue.pos);
    return `<line x1="200" y1="292" x2="${(200 + Math.cos(angle) * 108).toFixed(1)}" y2="${(292 + Math.sin(angle) * 108).toFixed(1)}" stroke="#999999" stroke-width="0.6"/>
      <circle data-residue="1" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="12" fill="${fill}" stroke="${ZS_INK}" stroke-width="0.6"/>
      <text x="${x.toFixed(1)}" y="${(y + 3).toFixed(1)}" text-anchor="middle" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">${xml(label)}</text>`;
  }).join("");
  const frames = framesOf(points);
  const backbone = points.map((point, index) => {
    const q = camera.project(point);
    const prev = index > 0 ? camera.project(points[index - 1] as Vec3) : null;
    const bond = prev ? `<line data-helix-bond="1" x1="${prev.x.toFixed(1)}" y1="${prev.y.toFixed(1)}" x2="${q.x.toFixed(1)}" y2="${q.y.toFixed(1)}" stroke="${ZS_INK}" stroke-width="1.3"/>` : "";
    const bin = frames[index]?.b ?? [1, 0, 0];
    const score = shown[index]?.score ?? 0;
    const tip = camera.project(add(point, mul(bin, 0.9 * (score >= 0 ? 1 : -1))));
    const tick = `<line data-helix-track="1" x1="${q.x.toFixed(1)}" y1="${q.y.toFixed(1)}" x2="${tip.x.toFixed(1)}" y2="${tip.y.toFixed(1)}" stroke="${score >= 0 ? ZS_UP : ZS_DOWN}" stroke-width="1.6"/>`;
    const bead = `<circle cx="${q.x.toFixed(1)}" cy="${q.y.toFixed(1)}" r="4.2" fill="${divergeColor(score, 4.5)}" stroke="${ZS_INK}" stroke-width="0.4"/>`;
    return { z: q.z, svg: bond + tick + bead };
  });
  const nLabel = camera.project(points[0] as Vec3);
  const cLabel = camera.project(points[points.length - 1] as Vec3);
  const body = `${pubTitle(title)}
    ${caption("Helical wheel, 100 degrees per residue, and projected backbone track")}
    <circle cx="200" cy="292" r="148" fill="none" stroke="${ZS_INK}" stroke-width="0.8"/>
    ${wheel}
    <text x="70" y="470" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">hydrophobic</text>
    <rect x="148" y="461" width="12" height="12" fill="${ZS_UP}"/>
    <text x="168" y="470" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">hydrophilic</text>
    <rect x="248" y="461" width="12" height="12" fill="${ZS_DOWN}"/>
    ${paint(backbone)}
    <text x="${(nLabel.x + 8).toFixed(1)}" y="${nLabel.y.toFixed(1)}" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">N</text>
    <text x="${(cLabel.x + 8).toFixed(1)}" y="${cLabel.y.toFixed(1)}" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">C</text>
    ${residues.length > shown.length ? `<text x="360" y="470" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">residues 1-${shown.length} of ${residues.length}</text>` : ""}`;
  return {
    svg: svgDoc(body, CANVAS.w, CANVAS.h, "helical-wheel", "helix-diagram", ` data-zs-residues="${shown.length}"`),
    table: ["pos\taa\tscore\tx\ty\tz", ...shown.map((residue, index) => {
      const p = points[index] as Vec3;
      return `${residue.pos}\t${residue.aa}\t${residue.score}\t${p[0].toFixed(3)}\t${p[1].toFixed(3)}\t${p[2].toFixed(3)}`;
    })].join("\n") + "\n",
    indexNote: "Helical wheel plus a projected alpha-helix track colored by residue property",
    metrics: { renderer: "helical-wheel", n_residues: residues.length, n_shown: shown.length },
  };
}

function parseTokens(text: string): Token[] {
  const rows = rowsOf(text);
  if (rows.length < 2) return [];
  const header = rows[0] ?? [];
  const wi = col(header, ["word", "token", "tag", "term", "text", "label", "name"]);
  const vi = col(header, ["weight", "count", "n", "freq", "frequency", "value", "size"]);
  const tokens: Token[] = [];
  if (wi >= 0 && vi >= 0) {
    for (const row of rows.slice(1)) {
      const word = row[wi]?.trim() ?? "";
      const weight = num(row[vi]);
      if (word && Number.isFinite(weight) && weight > 0) tokens.push({ text: word, weight });
    }
    return tokens;
  }
  if ((header.length ?? 0) >= 2) {
    for (const row of rows.slice(1)) {
      const word = row[0]?.trim() ?? "";
      const weight = num(row[1]);
      if (word && Number.isFinite(weight) && weight > 0 && !/^-?\d/.test(word)) tokens.push({ text: word, weight });
    }
  }
  return tokens;
}

type Box = { x: number; y: number; w: number; h: number };

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function placeWord(box: { w: number; h: number }, placed: Box[], w: number, h: number): { x: number; y: number } | null {
  let theta = 0;
  for (let step = 0; step < 700; step += 1) {
    theta += 0.42;
    const radius = 2.6 * theta;
    const x = w / 2 + Math.cos(theta) * radius - box.w / 2;
    const y = h / 2 + 16 + Math.sin(theta) * radius - box.h / 2;
    if (x < 10 || y < 44 || x + box.w > w - 10 || y + box.h > h - 12) continue;
    const next = { x: x - 3, y: y - 3, w: box.w + 6, h: box.h + 6 };
    if (placed.every((item) => !overlaps(item, next))) return { x, y };
  }
  return null;
}

function renderCloud(kind: "wordcloud" | "tagcloud", tokens: Token[], title: string): SpecializedFigure {
  if (!tokens.length) throw new Error(`${kind} needs a word column and a weight or count column`);
  const ranked = [...tokens].sort((a, b) => b.weight - a.weight).slice(0, 60);
  const maxW = ranked[0]?.weight ?? 1;
  const minW = ranked[ranked.length - 1]?.weight ?? 1;
  const width = 720;
  const height = 480;
  if (kind === "tagcloud") {
    const measured = ranked.map((token, index) => {
      const t = maxW === minW ? 1 : (token.weight - minW) / (maxW - minW);
      const font = 11 + t * 16;
      const textW = token.text.length * font * 0.58 + 16;
      const textH = font + 10;
      return { token, font, textW, textH, color: seriesColor(index) };
    });
    const rows: typeof measured[] = [];
    let row: typeof measured = [];
    let used = 0;
    for (const item of measured) {
      if (used + item.textW > width - 32 && row.length) {
        rows.push(row);
        row = [];
        used = 0;
      }
      row.push(item);
      used += item.textW + 8;
    }
    if (row.length) rows.push(row);
    let y = 56;
    const glyphs = rows.map((items) => {
      const rowW = items.reduce((sum, item) => sum + item.textW, 0) + (items.length - 1) * 8;
      let x = Math.max(16, (width - rowW) / 2);
      const rowH = Math.max(...items.map((item) => item.textH));
      const svg = items.map((item) => {
        const rect = `<rect data-tag="1" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${item.textW.toFixed(1)}" height="${item.textH.toFixed(1)}" fill="${item.color}" fill-opacity="0.2" stroke="${item.color}" stroke-width="0.8"/>
          <text data-glyph="1" x="${(x + item.textW / 2).toFixed(1)}" y="${(y + item.textH / 2 + 4).toFixed(1)}" text-anchor="middle" fill="${ZS_INK}" font-size="${item.font.toFixed(1)}" font-family="${ZS_FONT}">${xml(item.token.text)}</text>`;
        x += item.textW + 8;
        return rect;
      }).join("");
      y += rowH + 8;
      return svg;
    }).join("");
    return {
      svg: svgDoc(`${pubTitle(title)}${glyphs}`, width, Math.max(height, y + 16), "tag-cloud", "glyph-flow", ` data-zs-glyphs="${ranked.length}"`),
      table: ["word\tweight", ...ranked.map((token) => `${token.text}\t${token.weight}`)].join("\n") + "\n",
      indexNote: "Tag layout sized by weight",
      metrics: { renderer: "tag-cloud", n_tokens: ranked.length },
    };
  }
  const placed: Box[] = [];
  const glyphs: string[] = [];
  ranked.forEach((token, index) => {
    const t = maxW === minW ? 1 : (token.weight - minW) / (maxW - minW);
    const font = 12 + t * 28;
    const vertical = index % 5 === 4 && token.text.length <= 12 && index > 0;
    const textW = token.text.length * font * 0.56;
    const textH = font * 1.05;
    const bw = vertical ? textH : textW;
    const bh = vertical ? textW : textH;
    const spot = placeWord({ w: bw, h: bh }, placed, width, height);
    if (!spot) return;
    placed.push({ x: spot.x, y: spot.y, w: bw, h: bh });
    const cx = spot.x + bw / 2;
    const cy = spot.y + bh / 2;
    const transform = vertical ? ` transform="rotate(-90 ${cx.toFixed(1)} ${cy.toFixed(1)})"` : "";
    glyphs.push(`<text data-glyph="1" x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" text-anchor="middle" dominant-baseline="middle"${transform} fill="${seriesColor(index)}" font-size="${font.toFixed(1)}" font-family="${ZS_FONT}">${xml(token.text)}</text>`);
  });
  if (glyphs.length < Math.min(3, ranked.length)) throw new Error("wordcloud could not place the tokens without overlap");
  return {
    svg: svgDoc(`${pubTitle(title)}${glyphs.join("")}`, width, height, "word-cloud", "glyph-spiral", ` data-zs-glyphs="${glyphs.length}"`),
    table: ["word\tweight", ...ranked.map((token) => `${token.text}\t${token.weight}`)].join("\n") + "\n",
    indexNote: "Spiral word cloud sized by weight",
    metrics: { renderer: "word-cloud", n_tokens: glyphs.length },
  };
}

export function renderSpecializedKind(kind: string, text: string, title: string): SpecializedFigure {
  if (kind === "wordcloud" || kind === "tagcloud") return renderCloud(kind, parseTokens(text), title);
  if (kind === "helix_track") {
    const structure = parseStructure(text);
    return renderHelix(parseResidues(text, structure.atoms), title);
  }
  const structure = parseStructure(text);
  switch (kind) {
    case "mol3d":
      return renderMol3d(structure.atoms, title);
    case "ball_stick":
      return renderBallStick(structure.atoms, title);
    case "cartoon":
      return renderTrace("cartoon", structure.atoms, title);
    case "ribbon":
      return renderTrace("ribbon", structure.atoms, title);
    case "surface_protein":
      return renderSurface(structure, title);
    case "electron":
      return renderElectron(structure, title);
    case "raycast_volume":
      return renderRaycast(structure, title);
    case "iso_surface":
      return renderIso(structure, title);
    case "mesh":
      return renderMesh(structure, title);
    default:
      throw new Error(`${kind} has no specialized renderer`);
  }
}
