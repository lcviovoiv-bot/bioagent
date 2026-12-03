/**
 * 上游技能正文里的「下游该用哪个技能」可能指向已经下线、或从未发布过的技能。
 *
 * 实测（2026-12-02，上游 `all-skills?include_user=true` 111 条 + 本站 101 条）：
 * `de-results-to-gene-lists` 与 `de-results-to-plots` 两边目录里都不存在。上游把它们
 * 合并进了 `functional-enrichment-from-degs` —— 那个包里就是 `load_de_results.R` /
 * `prepare_gene_lists.R` / `generate_plots.R` / `export_results.R`，正好覆盖
 * 「筛显著基因 + 注释 + 导出」与「进阶可视化」两件事。
 *
 * 归一只发生在把正文交给模型的那一刻：`skills-content*.ts` 存的是上游原文，
 * 技能页展示也不动，免得把镜像改成第二份真值、也免得同步时又对不上。
 */
const RETIRED_SKILL_ALIASES: Record<string, string> = {
  "de-results-to-gene-lists": "functional-enrichment-from-degs",
  "de-results-to-plots": "functional-enrichment-from-degs",
};

export const SKILL_REFERENCE_CURATION_NOTICE =
  "技能正文按当前目录口径归一过一次下游引用：de-results-to-gene-lists / de-results-to-plots 已并入 functional-enrichment-from-degs；上游原文未改。";

const RETIRED = /\b(de-results-to-gene-lists|de-results-to-plots)\b/g;
const DUPLICATE_SUCCESSOR =
  /\bfunctional-enrichment-from-degs(?:\s*[,、]\s*functional-enrichment-from-degs)+\b/g;

/**
 * 把退役技能名换成现存技能，并收敛映射后产生的重复项。
 *
 * 「Downstream: de-results-to-gene-lists, functional-enrichment-from-degs,
 * de-results-to-plots」这种列表替换完会是同一个名字出现三次，所以要再压一次。
 * 幂等：第二次调用 `rewritten` 为 0、正文不再变化。
 */
export function curateSkillReferences(source: string): { markdown: string; rewritten: number } {
  let rewritten = 0;
  const substituted = source.replace(RETIRED, (token) => {
    const successor = RETIRED_SKILL_ALIASES[token];
    if (!successor) return token;
    rewritten += 1;
    return successor;
  });
  const markdown = rewritten ? substituted.replace(DUPLICATE_SUCCESSOR, "functional-enrichment-from-degs") : substituted;
  return { markdown, rewritten };
}
