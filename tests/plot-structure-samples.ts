/** Shared structure fixtures for the specialized plot renderers. */

export type SampleAtom = {
  element: string;
  name: string;
  resname: string;
  chain: string;
  resi: number;
  x: number;
  y: number;
  z: number;
};

const RESIDUES = ["ALA", "LYS", "LEU", "ASP", "ILE", "GLU", "VAL", "SER"];

function vnorm(a: number[]): number[] {
  const l = Math.hypot(...a) || 1;
  return a.map((v) => v / l);
}

function vadd(a: number[], b: number[]): number[] {
  return a.map((v, i) => v + (b[i] ?? 0));
}

function vmul(a: number[], s: number): number[] {
  return a.map((v) => v * s);
}

function vsub(a: number[], b: number[]): number[] {
  return a.map((v, i) => v - (b[i] ?? 0));
}

function vcross(a: number[], b: number[]): number[] {
  return [
    (a[1] ?? 0) * (b[2] ?? 0) - (a[2] ?? 0) * (b[1] ?? 0),
    (a[2] ?? 0) * (b[0] ?? 0) - (a[0] ?? 0) * (b[2] ?? 0),
    (a[0] ?? 0) * (b[1] ?? 0) - (a[1] ?? 0) * (b[0] ?? 0),
  ];
}

/** Ideal alpha helix with N, CA, C, O, and CB placed at covalent distances. */
export function helixAtoms(n = 8): SampleAtom[] {
  const cas: number[][] = [];
  for (let i = 0; i < n; i += 1) {
    const angle = (i * 100 * Math.PI) / 180;
    cas.push([2.3 * Math.cos(angle), 2.3 * Math.sin(angle), 1.5 * i]);
  }
  const atoms: SampleAtom[] = [];
  for (let i = 0; i < n; i += 1) {
    const ca = cas[i] ?? [0, 0, 0];
    const prev = cas[Math.max(0, i - 1)] ?? ca;
    const next = cas[Math.min(n - 1, i + 1)] ?? ca;
    const tangent = vnorm(i === 0 ? vsub(next, ca) : i === n - 1 ? vsub(ca, prev) : vsub(next, prev));
    const radial = vnorm([ca[0] ?? 0, ca[1] ?? 0, 0]);
    const bin = vnorm(vcross(tangent, radial));
    const place = (dir: number[], bond: number) => vadd(ca, vmul(vnorm(dir), bond));
    const nitrogen = place(vadd(vmul(tangent, -1), vmul(bin, 0.45)), 1.46);
    const carbon = place(vadd(vmul(tangent, 1), vmul(bin, -0.35)), 1.53);
    const oxygen = vadd(carbon, vmul(vnorm(vadd(radial, vmul(bin, 0.2))), 1.23));
    const beta = place(radial, 1.54);
    const resname = RESIDUES[i % RESIDUES.length] ?? "ALA";
    const push = (element: string, name: string, p: number[]) => {
      atoms.push({
        element,
        name,
        resname,
        chain: "A",
        resi: i + 1,
        x: p[0] ?? 0,
        y: p[1] ?? 0,
        z: p[2] ?? 0,
      });
    };
    push("N", "N", nitrogen);
    push("C", "CA", ca);
    push("C", "C", carbon);
    push("O", "O", oxygen);
    push("C", "CB", beta);
  }
  return atoms;
}

export function helixAtomTable(n = 8): string {
  const lines = ["element\tname\tresname\tchain\tresi\tx\ty\tz"];
  for (const atom of helixAtoms(n)) {
    lines.push([atom.element, atom.name, atom.resname, atom.chain, atom.resi, atom.x.toFixed(3), atom.y.toFixed(3), atom.z.toFixed(3)].join("\t"));
  }
  return `${lines.join("\n")}\n`;
}

export function helixPdb(n = 8): string {
  const lines = helixAtoms(n).map((atom, index) => {
    const buf = Array.from({ length: 80 }, () => " ");
    const put = (start: number, text: string) => {
      for (let i = 0; i < text.length && start + i < buf.length; i += 1) buf[start + i] = text[i] ?? " ";
    };
    put(0, "ATOM");
    put(6, String(index + 1).padStart(5, " "));
    put(12, atom.name.length >= 4 ? atom.name.slice(0, 4) : ` ${atom.name}`.padEnd(4, " "));
    put(17, atom.resname.padStart(3, " ").slice(0, 3));
    put(21, atom.chain);
    put(22, String(atom.resi).padStart(4, " "));
    put(30, atom.x.toFixed(3).padStart(8, " "));
    put(38, atom.y.toFixed(3).padStart(8, " "));
    put(46, atom.z.toFixed(3).padStart(8, " "));
    put(54, "1.00".padStart(6, " "));
    put(60, "20.00".padStart(6, " "));
    put(76, atom.element.padStart(2, " "));
    return buf.join("");
  });
  return `${lines.join("\n")}\nEND\n`;
}

export const METHANE_XYZ = `5
methane
C 0.000 0.000 0.000
H 0.629 0.629 0.629
H 0.629 -0.629 -0.629
H -0.629 0.629 -0.629
H -0.629 -0.629 0.629
`;

export const Z_AXIS_ATOMS = `element\tx\ty\tz
C\t0\t0\t0
O\t0\t0\t4
`;

export const WORD_CLOUD = `word\tweight
kinase\t50
receptor\t36
phosphorylation\t28
membrane\t22
binding\t18
apoptosis\t14
helix\t12
ligand\t10
domain\t8
pathway\t6
`;

export const HELIX_SEQUENCE = `aa\tscore
A\t1.8
K\t-3.9
L\t3.8
D\t-3.5
I\t4.5
E\t-3.5
V\t4.2
S\t-0.8
`;

export const TETRA_MESH = `record\tx\ty\tz\ti\tj\tk
vertex\t0\t0\t0\t\t\t
vertex\t1.2\t0\t0\t\t\t
vertex\t0.2\t1.1\t0\t\t\t
vertex\t0.3\t0.4\t1.3\t\t\t
face\t\t\t\t0\t1\t2
face\t\t\t\t0\t1\t3
face\t\t\t\t0\t2\t3
face\t\t\t\t1\t2\t3
`;

export function densityBlob(): string {
  const lines = ["i\tj\tk\tvalue"];
  const n = 8;
  for (let k = 0; k < n; k += 1) {
    for (let j = 0; j < n; j += 1) {
      for (let i = 0; i < n; i += 1) {
        const d = Math.hypot(i - 3.5, j - 3.5, k - 3.5);
        lines.push(`${i}\t${j}\t${k}\t${Math.exp(-d * d / 3.2).toFixed(4)}`);
      }
    }
  }
  return `${lines.join("\n")}\n`;
}
