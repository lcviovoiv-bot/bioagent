export type ZhishengIntent =
  | "wallet"
  | "plot"
  | "rnaseq"
  | "biogenius"
  | "data_qa"
  | "coming_soon"
  | "catalog"
  | "help";

export function classifyZhishengQuery(query: string): ZhishengIntent {
  const q = query.trim();
  if (/积分|钱包|余额/.test(q)) return "wallet";
  if (/96.?核|租核/.test(q)) return "coming_soon";
  if (/人类遗传|人源.*(wgs|wes|全基因组)/i.test(q)) return "coming_soon";
  if (/检查.*数据|数据.*(质控|体检|清洗|对不对)|体检|清洗数据|看看.*(文件|数据)|上传.*(对不对|什么)/.test(q)) {
    return "data_qa";
  }
  if (/画图|火山|pca|plot|柱状/i.test(q)) return "plot";
  if (/单细胞|scrna|chip-?seq|hic|空间转录|nanopore|宏基因|methyl|biogenius|多智能体|分析流程|wes|wgs|全基因组/i.test(q)) {
    return "biogenius";
  }
  if (/rna|转录组|差异|deseq|bulk/i.test(q)) return "rnaseq";
  if (/流程|pipeline|能做什么|服务|目录/.test(q)) return "catalog";
  return "help";
}
