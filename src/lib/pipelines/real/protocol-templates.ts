/**
 * Parameterised wet-lab protocols.
 *
 * The product currently answers protocol questions from three static cards
 * (`protocols-lookup-v1`), so `get_oligo_annealing_protocol`,
 * `get_golden_gate_assembly_protocol` and `get_bacterial_transformation_protocol`
 * from Biomni are reported as missing in `docs/biomni-parity`. This module turns
 * those three into rules: the caller supplies the numbers it already knows
 * (primer pair, fragment lengths, antibiotic) and gets a deterministic plan.
 *
 * It is deliberately pure: no I/O, no randomness, no clock. Every number in the
 * output can be recomputed by hand from the input, which is what makes the
 * protocol auditable.
 */

export interface ProtocolStep {
  title: string;
  detail: string;
  temperatureC?: number;
  durationMin?: number;
}

export interface Protocol {
  id: string;
  title: string;
  summary: string;
  steps: ProtocolStep[];
  warnings: string[];
}

export interface AnnealingInput {
  primer1: string;
  primer2: string;
  /** Final concentration of each oligo in the anneal, in µM. */
  concentrationUm?: number;
}

export interface GoldenGateInput {
  /** Length of each insert in bp, in assembly order. */
  insertLengths: number[];
  vectorLength: number;
  enzyme?: "BsaI" | "BsmBI" | "BbsI";
  /** Vector mass in ng; the inserts are scaled from it. */
  vectorMassNg?: number;
  cycles?: number;
}

export interface TransformationInput {
  antibiotic: string;
  method?: "heat-shock" | "electroporation";
  plasmidLengthBp?: number;
  /** Homology/repeat-rich constructs are unstable in standard cloning strains. */
  hasRepeats?: boolean;
}

const COMPLEMENT: Record<string, string> = { A: "T", T: "A", G: "C", C: "G" };

function normalize(input: string): string {
  const seq = input.toUpperCase().replace(/U/g, "T").replace(/\s+/g, "");
  if (!/^[ACGT]+$/.test(seq)) throw new Error("invalid_oligo_alphabet");
  return seq;
}

export function reverseComplement(input: string): string {
  const seq = normalize(input);
  let out = "";
  for (let i = seq.length - 1; i >= 0; i--) out += COMPLEMENT[seq[i]];
  return out;
}

function tm(seq: string): number {
  const at = seq.split("").filter((b) => b === "A" || b === "T").length;
  const gc = seq.split("").filter((b) => b === "G" || b === "C").length;
  return 2 * at + 4 * gc;
}

/** Longest complementary overlap between the two oligos, in nt. */
export function overlapLength(primer1: string, primer2: string): number {
  const a = normalize(primer1);
  const b = normalize(primer2);
  const target = reverseComplement(b);
  for (let length = Math.min(a.length, target.length); length >= 4; length--) {
    if (a.slice(-length) === target.slice(0, length)) return length;
  }
  return 0;
}

export function oligoAnnealingProtocol(input: AnnealingInput): Protocol {
  const p1 = normalize(input.primer1);
  const p2 = normalize(input.primer2);
  const concentration = input.concentrationUm ?? 10;
  if (concentration <= 0 || concentration > 200) throw new Error("concentration_out_of_range");
  const overlap = overlapLength(p1, p2);
  const warnings: string[] = [];
  if (overlap === 0) warnings.push("两条寡核苷酸没有找到 4 nt 以上的互补重叠，退火产物会以单链为主。");
  if (overlap > 0 && overlap < 12) warnings.push(`重叠只有 ${overlap} nt，建议延长到 12 nt 以上。`);
  const duplexTm = overlap > 0 ? tm(p1.slice(-overlap)) : 0;
  const annealC = overlap > 0 ? Math.max(25, Math.round(duplexTm - 5)) : 37;

  return {
    id: "oligo-annealing",
    title: "寡核苷酸退火（不磷酸化）",
    summary: `按等摩尔混合 ${p1.length} nt / ${p2.length} nt 两条寡核苷酸，95 °C 变性后降到 ${annealC} °C 形成双链。`,
    steps: [
      { title: "稀释", detail: `用 TE 缓冲液把两条寡核苷酸稀释到 ${concentration} µM。` },
      { title: "混合", detail: "等体积混合两条寡核苷酸，加 1/10 体积 10× 退火缓冲液（100 mM Tris-HCl pH 7.5，500 mM NaCl，10 mM EDTA）。" },
      { title: "变性", detail: "95 °C 加热 5 分钟，让二级结构完全打开。", temperatureC: 95, durationMin: 5 },
      { title: "退火", detail: `在热块中缓慢降到 ${annealC} °C（约 1 °C/分钟），并在 ${annealC} °C 保持 30 分钟。`, temperatureC: annealC, durationMin: 30 },
      { title: "保存", detail: "产物可直接用于连接，或 −20 °C 保存。" },
    ],
    warnings,
  };
}

export function goldenGateAssemblyProtocol(input: GoldenGateInput): Protocol {
  const enzyme = input.enzyme ?? "BsaI";
  const vectorMass = input.vectorMassNg ?? 100;
  const cycles = input.cycles ?? 30;
  if (input.vectorLength <= 0) throw new Error("vector_length_invalid");
  if (input.insertLengths.length === 0) throw new Error("insert_lengths_empty");
  if (input.insertLengths.some((length) => length <= 0)) throw new Error("insert_length_invalid");
  if (vectorMass <= 0) throw new Error("vector_mass_invalid");
  if (cycles < 1 || cycles > 60) throw new Error("cycles_out_of_range");

  const totalInsertLength = input.insertLengths.reduce((sum, length) => sum + length, 0);
  const fragments = input.insertLengths.map((length, index) => {
    const mass = (vectorMass * length) / input.vectorLength;
    return { index: index + 1, length, massNg: Math.round(mass * 10) / 10 };
  });

  const programs: Record<string, { temperatureC: number; heatKillC: number }> = {
    BsaI: { temperatureC: 37, heatKillC: 60 },
    BsmBI: { temperatureC: 55, heatKillC: 60 },
    BbsI: { temperatureC: 37, heatKillC: 65 },
  };
  const program = programs[enzyme];

  const warnings: string[] = [];
  if (input.insertLengths.length > 6) warnings.push("片段数超过 6 个，建议先做两轮分段组装以降低错配。");
  if (totalInsertLength > 3 * input.vectorLength) warnings.push("插入片段总长超过载体 3 倍，转化效率会明显下降。");

  return {
    id: "golden-gate-assembly",
    title: `Golden Gate 组装（${enzyme}）`,
    summary: `载体 ${vectorMass} ng（${input.vectorLength} bp），插入 ${input.insertLengths.length} 段共 ${totalInsertLength} bp，按等摩尔比缩放。`,
    steps: [
      { title: "配制反应", detail: `载体 ${vectorMass} ng + ${fragments.map((f) => `片段${f.index} ${f.massNg} ng`).join(" + ")}，加 1 µL ${enzyme}、1 µL T4 DNA ligase、1× T4 ligase buffer，补水到 20 µL。` },
      { title: "热循环", detail: `${cycles} 个循环：${program.temperatureC} °C 5 分钟 → 16 °C 5 分钟。`, temperatureC: program.temperatureC, durationMin: cycles * 10 },
      { title: "终止", detail: `${program.heatKillC} °C 5 分钟热失活，随后 4 °C 暂存。`, temperatureC: program.heatKillC, durationMin: 5 },
      { title: "转化", detail: "取 2–5 µL 反应液转化 50 µL 感受态细胞。" },
    ],
    warnings,
  };
}

export function bacterialTransformationProtocol(input: TransformationInput): Protocol {
  const method = input.method ?? "heat-shock";
  const antibiotic = input.antibiotic.trim();
  if (!antibiotic) throw new Error("antibiotic_required");
  const plasmidLength = input.plasmidLengthBp ?? 0;
  const warnings: string[] = [];
  if (input.hasRepeats) warnings.push("构建体含重复序列，建议改用 Stbl3 等重组缺陷菌株，并在 30 °C 培养。");
  if (plasmidLength > 10000) warnings.push(`质粒 ${plasmidLength} bp 偏大，热激转化效率会下降，可考虑电转。`);

  const steps: ProtocolStep[] =
    method === "heat-shock"
      ? [
          { title: "预冷", detail: "感受态细胞冰上解冻 10 分钟，同时预冷 1.5 mL 管。" },
          { title: "加样", detail: "加 1–5 µL 连接产物或 1 ng 纯质粒，轻弹混匀，冰上静置 30 分钟。", durationMin: 30 },
          { title: "热激", detail: "42 °C 水浴 45 秒，立即转冰 2 分钟。", temperatureC: 42, durationMin: 1 },
          { title: "复苏", detail: "加 900 µL 无抗 LB，37 °C 220 rpm 复苏 60 分钟。", temperatureC: 37, durationMin: 60 },
          { title: "涂板", detail: `取 50–100 µL 涂 ${antibiotic} 抗性 LB 平板，37 °C 过夜。`, temperatureC: 37 },
        ]
      : [
          { title: "预冷", detail: "电转杯与感受态细胞冰上预冷，DNA 用去离子水透析除盐。" },
          { title: "加样", detail: "50 µL 感受态 + 1 µL DNA 加入 0.1 cm 电转杯，避免气泡。" },
          { title: "电击", detail: "1.8 kV、200 Ω、25 µF，时间常数应在 4.5–5.5 ms。" },
          { title: "复苏", detail: "立即加 950 µL 无抗 LB，37 °C 220 rpm 复苏 60 分钟。", temperatureC: 37, durationMin: 60 },
          { title: "涂板", detail: `取 50–100 µL 涂 ${antibiotic} 抗性 LB 平板，37 °C 过夜。`, temperatureC: 37 },
        ];

  return {
    id: "bacterial-transformation",
    title: `细菌转化（${method === "heat-shock" ? "热激" : "电转"}，${antibiotic} 筛选）`,
    summary: `用 ${antibiotic} 抗性平板筛选转化子；${method === "heat-shock" ? "42 °C 热激 45 秒" : "1.8 kV 电击"}。`,
    steps,
    warnings,
  };
}
