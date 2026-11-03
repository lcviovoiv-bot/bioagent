import { readFile } from "fs/promises";
import { join } from "path";
import { fitMichaelisMenten } from "@/lib/pipelines/real/stats";
import { findInput, headerIndex, parseTable, readFasta, readMatrix, requireInput, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner } from "@/lib/pipelines/real/types";
import { pcrAmplify, restrictionDigest } from "./sequence-ops";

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

function nnParams(seq: string): { dh: number; ds: number } {
  let dh = 0.2;
  let ds = -5.7;
  for (let i = 0; i < seq.length - 1; i++) {
    const pair = seq.slice(i, i + 2);
    const rev = pair[1] + pair[0];
    const hit = NN[pair] || NN[rev];
    if (!hit) return { dh: NaN, ds: NaN };
    dh += hit[0];
    ds += hit[1];
  }
  return { dh, ds };
}

function primerTm(seq: string): number {
  const s = seq.toUpperCase().replace(/U/g, "T");
  if (!/^[ACGT]+$/.test(s) || s.length < 8) {
    const gc = (s.match(/[GC]/g) || []).length;
    const at = (s.match(/[AT]/g) || []).length;
    return 2 * at + 4 * gc;
  }
  const { dh, ds } = nnParams(s);
  if (!Number.isFinite(dh)) return 2 * (s.match(/[AT]/g) || []).length + 4 * (s.match(/[GC]/g) || []).length;
  const ct = 0.5e-6;
  return dh / (ds / 1000 + 0.001987 * Math.log(ct / 4)) - 273.15 + 16.6 * Math.log10(0.05);
}

export const kineticsRunner: RealRunner = {
  pipelineId: "enzyme-kinetics-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "米氏方程非线性最小二乘" }],
  demoFiles: [{ src: "data/demo/phase1/kinetics.tsv", dest: "kinetics.tsv" }],
  async run(ctx) {
    const input = requireInput(ctx.inputs, ["kinetics.tsv", "enzyme.tsv", "mm.tsv"], "酶动力学需要 substrate 与 velocity 两列。");
    const table = parseTable(input.text);
    const si = headerIndex(table.header, ["substrate", "s"]);
    const vi = headerIndex(table.header, ["velocity", "v", "rate"]);
    if (si < 0 || vi < 0) throw new RunnerUserError("需要 substrate 与 velocity 列");
    const s = table.rows.map((r) => Number(r[si]));
    const v = table.rows.map((r) => Number(r[vi]));
    const fit = fitMichaelisMenten(s, v);
    ctx.log(`[kinetics] n=${s.length} Km=${fit.km.toFixed(3)} Vmax=${fit.vmax.toFixed(3)} r2=${fit.r2.toFixed(3)}`);
    return {
      logs: [],
      summary: `Km=${fit.km.toFixed(3)}，Vmax=${fit.vmax.toFixed(3)}，R²=${fit.r2.toFixed(3)}（${s.length} 个测定点）。`,
      method: "米氏方程 v = Vmax·S/(Km+S)，Gauss–Newton 非线性最小二乘，参数限制为正。",
      limitations: "不是 ITC 全局拟合，也不是圆二色谱二级结构解析。抑制模型（竞争/非竞争）不在本期。",
      outputs: [
        {
          id: "kinetics.fit",
          filename: "mm_fit.tsv",
          contents: tsv(["Km", "Vmax", "r2", "n"], [[fit.km.toFixed(4), fit.vmax.toFixed(4), fit.r2.toFixed(4), s.length]]),
          kind: "table",
        },
      ],
    };
  },
};

export const glycoRunner: RealRunner = {
  pipelineId: "glycoengineering-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "N-X-S/T 序列模体与 S/T 富集窗口" }],
  demoFiles: [{ src: "data/demo/phase1/glycoprotein.fasta", dest: "protein.fasta" }],
  async run(ctx) {
    const input = requireInput(ctx.inputs, ["protein.fasta", "sequence.fasta", "protein.txt"], "糖基化扫描需要蛋白 FASTA 或纯氨基酸序列。");
    const records = readFasta(input.text).map((r) => ({ ...r, seq: r.seq.replace(/[^A-Z]/g, "") }));
    const residues = records.reduce((sum, rec) => sum + rec.seq.length, 0);
    if (records.length > 200 || residues > 200_000) {
      throw new RunnerUserError(`蛋白序列合计 ${residues} aa、${records.length} 条，超过进程内上限（200 条或 200000 aa）。`);
    }
    const sites: (string | number)[][] = [];
    for (const rec of records) {
      for (let i = 0; i < rec.seq.length - 2; i++) {
        const tri = rec.seq.slice(i, i + 3);
        if (tri[0] === "N" && tri[1] !== "P" && (tri[2] === "S" || tri[2] === "T")) {
          sites.push([rec.id, i + 1, tri, "N-linked sequon"]);
        }
      }
      for (let i = 0; i < rec.seq.length; i++) {
        const window = rec.seq.slice(Math.max(0, i - 4), Math.min(rec.seq.length, i + 5));
        const st = (window.match(/[ST]/g) || []).length / window.length;
        if ((rec.seq[i] === "S" || rec.seq[i] === "T") && st >= 0.5 && window.length >= 6) {
          sites.push([rec.id, i + 1, rec.seq[i], "O-linked hotspot window"]);
        }
      }
    }
    if (!sites.length) throw new RunnerUserError("序列里没有 N-X-S/T（X 不是 P），也没有 S/T 富集窗口。");
    ctx.log(`[glyco] records=${records.length} sites=${sites.length}`);
    return {
      logs: [],
      summary: `序列 ${records.length} 条，命中 ${sites.length} 个位点。N 连接模体 ${sites.filter((s) => s[3] === "N-linked sequon").length} 个。`,
      method: "N 连接：N-X-S/T 且 X≠P。O 连接：S/T 且左右各 4 个残基的窗口里 S/T 比例≥0.5。这是序列规则，不是 NetOGlyc/NetNGlyc。",
      limitations: "不预测占据率，也不使用结构可及性。",
      outputs: [{ id: "glyco.sites", filename: "sites.tsv", contents: tsv(["protein", "position", "motif", "class"], sites), kind: "table" }],
    };
  },
};

export const molbioRunner: RealRunner = {
  pipelineId: "molbio-clone-v1",
  deps: [
    { id: "node", kind: "node", required: true, purpose: "最近邻 Tm、酶切位点与 ORF" },
    { id: "enzymes", kind: "data", required: true, path: "data/genesets/restriction_enzymes.tsv", purpose: "常用限制酶识别位点" },
  ],
  demoFiles: [{ src: "data/demo/phase1/plasmid.fasta", dest: "plasmid.fasta" }],
  async run(ctx) {
    const input = requireInput(ctx.inputs, ["plasmid.fasta", "sequence.fasta", "dna.fasta", "primers.tsv", "pcr.tsv", "digest.tsv"], "分子克隆需要 DNA FASTA，或带 sequence 列的引物表。");
    const enzymeText = await readFile(join(process.cwd(), "data/genesets/restriction_enzymes.tsv"), "utf8");
    const enzymes = parseTable(enzymeText).rows.map((r) => ({ name: r[0], site: r[1].toUpperCase() }));
    const isTableInput = /\.tsv$/i.test(input.name);
    const fasta = isTableInput ? [] : readFasta(input.text).map((r) => ({ ...r, seq: r.seq.replace(/[^ACGTN]/gi, "").toUpperCase() }));
    const bases = fasta.reduce((sum, rec) => sum + rec.seq.length, 0);
    if (fasta.length > 50 || bases > 200_000) {
      throw new RunnerUserError(`DNA 合计 ${bases} bp、${fasta.length} 条，超过进程内上限（50 条或 200000 bp）。不做全基因组扫描。`);
    }
    const cuts: (string | number)[][] = [];
    const orfs: (string | number)[][] = [];
    for (const rec of fasta) {
      for (const enz of enzymes) {
        let from = 0;
        while (from >= 0) {
          const at = rec.seq.indexOf(enz.site, from);
          if (at < 0) break;
          cuts.push([rec.id, enz.name, enz.site, at + 1]);
          from = at + 1;
        }
      }
      for (const frame of [0, 1, 2]) {
        let start = -1;
        for (let i = frame; i + 2 < rec.seq.length; i += 3) {
          const codon = rec.seq.slice(i, i + 3);
          if (start < 0 && codon === "ATG") start = i;
          else if (start >= 0 && (codon === "TAA" || codon === "TAG" || codon === "TGA")) {
            const len = i + 3 - start;
            if (len >= 60) orfs.push([rec.id, start + 1, i + 3, len, frame + 1]);
            start = -1;
          }
        }
      }
    }
    const primerTable = findInput(ctx.inputs, ["primers.tsv"]);
    const primers: (string | number)[][] = [];
    if (primerTable) {
      const table = parseTable(primerTable.text);
      const col = headerIndex(table.header, ["sequence", "seq", "primer"]);
      if (col < 0) throw new RunnerUserError("引物表需要 sequence 列");
      for (const row of table.rows) {
        const seq = row[col].toUpperCase().replace(/[^ACGT]/g, "");
        if (seq.length < 8) continue;
        const gc = (seq.match(/[GC]/g) || []).length / seq.length;
        primers.push([row[0] || seq.slice(0, 12), seq.length, gc.toFixed(3), primerTm(seq).toFixed(1), seq]);
      }
    } else {
      for (const rec of fasta) {
        const left = rec.seq.slice(0, 20);
        const right = rec.seq.slice(-20);
        if (left.length >= 18) primers.push([`${rec.id}_F`, left.length, ((left.match(/[GC]/g) || []).length / left.length).toFixed(3), primerTm(left).toFixed(1), left]);
        if (right.length >= 18) primers.push([`${rec.id}_R`, right.length, ((right.match(/[GC]/g) || []).length / right.length).toFixed(3), primerTm(right).toFixed(1), right]);
      }
    }
    const grna: (string | number)[][] = [];
    for (const rec of fasta) {
      for (let i = 21; i < rec.seq.length - 1; i++) {
        const pam = rec.seq.slice(i - 1, i + 2);
        if (pam.length !== 3 || !pam.endsWith("GG")) continue;
        const guide = rec.seq.slice(i - 21, i - 1);
        if (guide.length !== 20 || !/^[ACGT]+$/.test(guide)) continue;
        const gc = (guide.match(/[GC]/g) || []).length / 20;
        if (gc < 0.3 || gc > 0.8) continue;
        grna.push([rec.id, i - 20, guide, pam, gc.toFixed(2)]);
        if (grna.length >= 12) break;
      }
    }
    const pcrRows: (string | number)[][] = [];
    const pcrTable = findInput(ctx.inputs, ["pcr.tsv"]);
    if (pcrTable) {
      const table = parseTable(pcrTable.text);
      const ti = headerIndex(table.header, ["template", "sequence", "seq"]);
      const fi = headerIndex(table.header, ["forward", "fwd"]);
      const ri = headerIndex(table.header, ["reverse", "rev"]);
      const ci = headerIndex(table.header, ["circular"]);
      if (ti < 0 || fi < 0 || ri < 0) throw new RunnerUserError("pcr.tsv 需要 template、forward、reverse 三列");
      for (const row of table.rows) {
        const circular = ci >= 0 ? /^(1|true|yes)$/i.test(row[ci] || "") : false;
        try {
          const product = pcrAmplify(row[ti], row[fi], row[ri], { circular });
          pcrRows.push([row[0] || `${row[fi]}/${row[ri]}`, product.start + 1, product.end, product.product.length, circular ? "circular" : "linear", product.product]);
        } catch (error) {
          pcrRows.push([row[0] || `${row[fi]}/${row[ri]}`, "", "", "", "", `FAILED: ${(error as Error).message}`]);
        }
      }
    }
    const digestRows: (string | number)[][] = [];
    const digestTable = findInput(ctx.inputs, ["digest.tsv"]);
    if (digestTable) {
      const table = parseTable(digestTable.text);
      const ei = headerIndex(table.header, ["enzyme", "name"]);
      const ci = headerIndex(table.header, ["circular"]);
      if (ei < 0) throw new RunnerUserError("digest.tsv 需要 enzyme 列");
      for (const row of table.rows) {
        const circular = ci >= 0 ? /^(1|true|yes)$/i.test(row[ci] || "") : false;
        for (const rec of fasta) {
          try {
            const result = restrictionDigest(rec.seq, row[ei], { circular });
            for (const fragment of result.fragments) {
              digestRows.push([rec.id, result.enzyme, fragment.start + 1, fragment.end, fragment.length, enzymeText ? "" : ""]);
            }
          } catch (error) {
            digestRows.push([rec.id, row[ei], "", "", "", `FAILED: ${(error as Error).message}`]);
          }
        }
      }
    }    ctx.log(`[molbio] cuts=${cuts.length} orfs=${orfs.length} primers=${primers.length} grna=${grna.length}`);
    return {
      logs: [],
      summary: `酶切位点 ${cuts.length} 个，ORF（≥60 bp）${orfs.length} 个，引物 Tm ${primers.length} 条，GC 合格的 NGG sgRNA ${grna.length} 条${pcrRows.length ? `，PCR 产物 ${pcrRows.length} 条` : ""}${digestRows.length ? `，酶切片段 ${digestRows.length} 条` : ""}。`,
      method: "限制酶按识别序列精确匹配。引物 Tm 用 SantaLucia 最近邻参数（0.5 µM、50 mM 盐的简化式），含 N 时退回 Wallace。ORF 为框内 ATG 到终止密码子。sgRNA 为 PAM=NGG 上游 20 bp 且 GC 在 0.3–0.8。",
      limitations: "不是完整质粒注释，也不做脱靶基因组搜索。Golden Gate 只报告 BsaI 位点是否存在。",
      outputs: [
        { id: "molbio.enzymes", filename: "restriction.tsv", contents: tsv(["sequence", "enzyme", "site", "position"], cuts), kind: "table" },
        { id: "molbio.orfs", filename: "orfs.tsv", contents: tsv(["sequence", "start", "end", "length_bp", "frame"], orfs), kind: "table" },
        { id: "molbio.primers", filename: "primers.tsv", contents: tsv(["name", "length", "gc", "tm_c", "sequence"], primers), kind: "table" },
        { id: "molbio.sgrna", filename: "sgrna.tsv", contents: tsv(["sequence", "start", "guide", "pam", "gc"], grna), kind: "table" },
        ...(pcrRows.length ? [{ id: "molbio.pcr", filename: "pcr_products.tsv", contents: tsv(["record", "start", "end", "length_bp", "topology", "product"], pcrRows), kind: "table" as const }] : []),
        ...(digestRows.length ? [{ id: "molbio.digest", filename: "digest_fragments.tsv", contents: tsv(["record", "enzyme", "start", "end", "length_bp", "overhang"], digestRows), kind: "table" as const }] : []),
      ],
    };
  },
};

export const cellCommRunner: RealRunner = {
  pipelineId: "cell-comm-v1",
  deps: [
    { id: "node", kind: "node", required: true, purpose: "配体×受体平均表达打分" },
    { id: "lr.table", kind: "data", required: true, path: "data/genesets/ligand_receptor.tsv", purpose: "精选配体-受体对" },
  ],
  demoFiles: [{ src: "data/demo/phase1/celltype_expr.tsv", dest: "celltype_expr.tsv" }],
  async run(ctx) {
    const input = requireInput(
      ctx.inputs,
      ["celltype_expr.tsv", "expression.tsv", "counts.tsv"],
      "细胞通讯需要细胞类型 × 基因的平均表达（基因在行，细胞类型在列）。",
    );
    const matrix = readMatrix(input.text);
    const expr = new Map<string, Map<string, number>>();
    matrix.rowIds.forEach((gene, i) => {
      const row = new Map<string, number>();
      matrix.colIds.forEach((ct, j) => row.set(ct, matrix.values[i][j]));
      expr.set(gene.toUpperCase(), row);
    });
    const lrText = await readFile(join(process.cwd(), "data/genesets/ligand_receptor.tsv"), "utf8");
    const pairs = parseTable(lrText).rows;
    const types = matrix.colIds;
    const scores: (string | number)[][] = [];
    for (const row of pairs) {
      const ligand = row[0].toUpperCase();
      const receptor = row[1].toUpperCase();
      const pathway = row[2] || "";
      const lig = expr.get(ligand);
      const rec = expr.get(receptor);
      if (!lig || !rec) continue;
      for (const sender of types) {
        for (const receiver of types) {
          const score = (lig.get(sender) || 0) * (rec.get(receiver) || 0);
          if (score <= 0) continue;
          scores.push([sender, receiver, ligand, receptor, pathway, score.toFixed(4)]);
        }
      }
    }
    scores.sort((a, b) => Number(b[5]) - Number(a[5]));
    if (!scores.length) throw new RunnerUserError("表达矩阵里对不上任何配体-受体对。请使用基因符号，或检查细胞类型列。");
    ctx.log(`[cell-comm] pairs_scored=${scores.length}`);
    return {
      logs: [],
      summary: `细胞类型 ${types.join(", ")}，有表达支持的配体-受体打分 ${scores.length} 条。最高：${scores.slice(0, 3).map((s) => `${s[0]}→${s[1]} ${s[2]}-${s[3]} (${s[5]})`).join("；")}`,
      method: "分数 = 发送细胞类型的配体平均表达 × 接收细胞类型的受体平均表达。配体受体表是仓库内精选对，不是 CellChat 全库。",
      limitations: "没有置换检验的细胞级 p 值，也没有空间邻近约束。单细胞原始矩阵请先汇总成细胞类型平均表达。",
      outputs: [
        { id: "cellcomm.scores", filename: "lr_scores.tsv", contents: tsv(["sender", "receiver", "ligand", "receptor", "pathway", "score"], scores), kind: "table" },
      ],
    };
  },
};
