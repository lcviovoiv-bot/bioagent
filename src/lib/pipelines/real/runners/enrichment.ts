import { loadCuratedGeneSets } from "@/lib/pipelines/real/genesets";
import { dotplotSvg } from "@/lib/pipelines/real/plots";
import { benjaminiHochberg, gseaPreranked, hypergeomSurvival } from "@/lib/pipelines/real/stats";
import { headerIndex, parseTable, requireInput, tsv } from "@/lib/pipelines/real/tables";
import type { RealRunner } from "@/lib/pipelines/real/types";
import { RunnerUserError } from "@/lib/pipelines/real/types";

const DATA_DEPS = [
  { id: "geneset.go_bp", kind: "data" as const, required: true, path: "data/genesets/go_bp.gmt", purpose: "离线 GO 生物过程精选基因集" },
  { id: "geneset.kegg_lite", kind: "data" as const, required: true, path: "data/genesets/kegg_lite.gmt", purpose: "离线 KEGG 风格精选通路" },
  { id: "geneset.reactome_lite", kind: "data" as const, required: true, path: "data/genesets/reactome_lite.gmt", purpose: "离线 Reactome 风格精选通路" },
];

export const enrichmentRunner: RealRunner = {
  pipelineId: "enrichment-v1",
  deps: [
    ...DATA_DEPS,
    { id: "node", kind: "node", required: true, purpose: "超几何 ORA 与预排序 GSEA 在 Node 内计算" },
    { id: "Rscript", kind: "r", required: false, command: "Rscript", purpose: "可选：与 clusterProfiler 对照，不是本 runner 的必需依赖" },
  ],
  demoFiles: [{ src: "data/demo/deg.tsv", dest: "deg.tsv" }],
  async run(ctx) {
    const input = requireInput(
      ctx.inputs,
      ["deg.tsv", "table.tsv", "genes.txt", "genelist.txt"],
      "GO/KEGG 富集需要差异表（含 gene 与 log2FC/padj）或一列基因名。请上传文件，或提交时选择演示数据。",
    );
    const sets = await loadCuratedGeneSets();
    if (!sets.length) throw new RunnerUserError("离线基因集为空，请检查 data/genesets。");
    const table = parseTable(input.text);
    const geneCol = headerIndex(table.header, ["gene", "symbol", "genes"]);
    const fcCol = headerIndex(table.header, ["log2fc", "log2"]);
    const padjCol = headerIndex(table.header, ["padj", "fdr", "qvalue"]);
    const pCol = headerIndex(table.header, ["pvalue", "p.value", "p_value"]);
    let universe: string[] = [];
    let hits: string[] = [];
    let ranked: { gene: string; score: number }[] = [];
    if (geneCol >= 0 && (fcCol >= 0 || padjCol >= 0) && table.rows.length >= 10) {
      for (const row of table.rows) {
        const gene = row[geneCol]?.toUpperCase();
        if (!gene) continue;
        universe.push(gene);
        const fc = fcCol >= 0 ? Number(row[fcCol]) : 0;
        const padj = padjCol >= 0 ? Number(row[padjCol]) : Number(row[pCol] || 1);
        const p = pCol >= 0 ? Number(row[pCol]) : padj;
        const score = Math.sign(fc || 0) * -Math.log10(Math.min(1, Math.max(p || padj || 1, 1e-300)));
        ranked.push({ gene, score: Number.isFinite(score) ? score : 0 });
        if ((padjCol >= 0 ? padj : p) < 0.05 && Math.abs(fc) >= 1) hits.push(gene);
      }
    } else {
      const genes = (geneCol >= 0 ? table.rows.map((r) => r[geneCol]) : input.text.split(/\r?\n/))
        .map((g) => g.trim().toUpperCase())
        .filter((g) => g && g !== "GENE");
      hits = [...new Set(genes)];
      universe = [...new Set([...hits, ...sets.flatMap((s) => s.genes)])];
      ranked = hits.map((gene, i) => ({ gene, score: hits.length - i }));
    }
    universe = [...new Set(universe)];
    hits = [...new Set(hits)].filter((g) => universe.includes(g));
    if (hits.length < 5) {
      throw new RunnerUserError(`显著基因只有 ${hits.length} 个（需要至少 5 个：padj<0.05 且 |log2FC|≥1，或基因列表不少于 5 行）。`);
    }
    ctx.log(`[enrichment] universe=${universe.length} hits=${hits.length} sets=${sets.length}`);
    const uni = new Set(universe);
    const hitSet = new Set(hits);
    const raw: { id: string; description: string; source: string; overlap: number; setSize: number; p: number; genes: string }[] = [];
    for (const set of sets) {
      const inUni = set.genes.filter((g) => uni.has(g));
      const overlapGenes = inUni.filter((g) => hitSet.has(g));
      if (inUni.length < 5 || overlapGenes.length < 1) continue;
      const p = hypergeomSurvival(overlapGenes.length, universe.length, inUni.length, hits.length);
      raw.push({
        id: set.id,
        description: set.description,
        source: set.source,
        overlap: overlapGenes.length,
        setSize: inUni.length,
        p,
        genes: overlapGenes.join(","),
      });
    }
    const padj = benjaminiHochberg(raw.map((r) => r.p));
    const ora = raw
      .map((r, i) => ({ ...r, padj: padj[i], ratio: r.overlap / hits.length }))
      .sort((a, b) => a.padj - b.padj || a.p - b.p);
    const gseaRows: { id: string; source: string; es: string; nes: string; pvalue: string; leading: string }[] = [];
    for (const set of sets) {
      const gsea = gseaPreranked(ranked, new Set(set.genes), 99, 7);
      if (!gsea) continue;
      gseaRows.push({
        id: set.id,
        source: set.source,
        es: gsea.es.toFixed(4),
        nes: gsea.nes.toFixed(4),
        pvalue: gsea.pvalue.toExponential(3),
        leading: gsea.leading.slice(0, 12).join(","),
      });
    }
    gseaRows.sort((a, b) => Number(a.pvalue) - Number(b.pvalue));
    const sig = ora.filter((r) => r.padj < 0.05);
    ctx.log(`[enrichment] ora_sig=${sig.length} gsea=${gseaRows.length}`);
    const oraTsv = tsv(
      ["term", "source", "description", "overlap", "set_size", "gene_ratio", "pvalue", "padj", "genes"],
      ora.map((r) => [r.id, r.source, r.description, r.overlap, r.setSize, r.ratio.toFixed(4), r.p.toExponential(3), r.padj.toExponential(3), r.genes]),
    );
    const gseaTsv = tsv(
      ["term", "source", "es", "nes", "pvalue", "leading_edge"],
      gseaRows.map((r) => [r.id, r.source, r.es, r.nes, r.pvalue, r.leading]),
    );
    const plot = dotplotSvg(
      (sig.length ? sig : ora).slice(0, 12).map((r) => ({
        label: r.id,
        ratio: r.ratio,
        negLog: -Math.log10(Math.max(r.padj, 1e-12)),
        count: r.overlap,
      })),
      "ORA gene sets",
    );
    const top = (sig.length ? sig : ora).slice(0, 5).map((r) => `- ${r.id}（${r.source}）overlap=${r.overlap}/${r.setSize} padj=${r.padj.toExponential(2)}`).join("\n");
    return {
      logs: [],
      summary: `背景基因 ${universe.length}，显著基因 ${hits.length}，padj<0.05 的基因集 ${sig.length} 个。\n\n${top || "没有基因集达到 padj<0.05。"}`,
      method:
        "超几何检验（Fisher 精确检验的集合形式）做过度表示分析，Benjamini–Hochberg 校正。若输入是带 log2FC 与 p 值的差异表，同时做预排序 GSEA（权重为 |score|，99 次分数置换，固定种子）。基因集是仓库内精选离线库，不是完整 GO/KEGG/Reactome 发行版。",
      limitations:
        "离线库只覆盖凋亡、周期、干扰素、糖酵解等常见通路的代表基因，不能代替 clusterProfiler + org.Hs.eg.db 的全库结果。KEGG 官方库有许可限制，这里的 KEGG_CURATED 是手工整理的子集。",
      outputs: [
        { id: "enrichment.ora", filename: "ora.tsv", contents: oraTsv, kind: "table" },
        { id: "enrichment.gsea", filename: "gsea.tsv", contents: gseaTsv, kind: "table" },
        { id: "enrichment.dotplot", filename: "dotplot.svg", contents: plot, kind: "figure" },
      ],
    };
  },
};
