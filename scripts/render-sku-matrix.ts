import { writeFileSync } from "node:fs";
import { PIPELINES, pipelineMaturity, requiredOutputsFor } from "../src/lib/pipelines/catalog";
import { isHeavyTianheRunner, isLightInProcessRunner, isServerRealRunner } from "../src/lib/pipelines/real/ids";

const LIVE = new Set(["plot-agent-v1", "biogenius-v1", "bulk-rnaseq-v1", "bulk-rnaseq-fastq-v1"]);

function phaseOf(id: string, requiresTianhe: string): "1" | "2" | "3" {
  if (LIVE.has(id) || isServerRealRunner(id)) return "1";
  if (requiresTianhe !== "local") return "2";
  return "3";
}

function whereOf(id: string, requiresTianhe: string, phase: string): string {
  if (id === "plot-agent-v1" || id === "bulk-rnaseq-v1") return "生产机轻量（已上线，不占天河）";
  if (id === "biogenius-v1") return "生产机 Python 网关（已上线）";
  if (id === "bulk-rnaseq-fastq-v1") return "天河 yhbatch / STAR（已上线）";
  if (id === "protein-design-v1" || id === "sc-foundation-v1") {
    return "天河 GPU 分区（BIOGENIUS_TIANHE_GPU_QUEUE，不改投 ft_test）或本机 BIOGENIUS_GPU_IN_PROCESS=1。缺 GPU、权重或推理程序时拒绝";
  }
  if (isLightInProcessRunner(id)) return "生产机进程内（已上线，有输入规模上限，超过即拒绝）";
  if (isHeavyTianheRunner(id)) return "天河 yhbatch（pipelines/tianhe/run_task.sh，已上线）；生产机拒绝进程内运行";
  if (phase === "2") return "天河（脚本未接通，生产环境拒绝提交）";
  return "未接通（生产环境拒绝提交，不返回占位结果）";
}

function runnerOf(id: string): string {
  if (id === "protein-design-v1" || id === "sc-foundation-v1") return "real";
  if (LIVE.has(id) || isServerRealRunner(id)) return "real";
  return "stub";
}

function needsOf(id: string, phase: string): string {
  if (id === "plot-agent-v1") return "Node SVG。无 R。";
  if (id === "bulk-rnaseq-v1") return "counts 表上的轻量差异分析，留在生产机。";
  if (id === "biogenius-v1") return "已有 gateway venv（fastapi/numpy）。重计算仍应下放到天河。";
  if (id === "bulk-rnaseq-fastq-v1") return "STAR/fastp/featureCounts + ref/<species>/<build>/manifest.json。36 bp 读段 length_required=20。";
  if (id === "scrna-seq-v1") return "矩阵 QC 走 biomni_e1。FASTQ 单细胞用 STARsolo 或 alevin-fry，不用 Cell Ranger（x86）。";
  if (id === "chipseq-v1") return "天河 run_task.sh：汇总 narrowPeak/BED，可选对照重叠。不跑 MACS2，不比对 FASTQ。";
  if (id === "atac-bulk-v1") return "天河 run_task.sh：peak×样本计数的差异可及性（Welch+BH）。不跑 MACS2 callpeak。";
  if (id === "mirna-seq-v1") return "天河 run_task.sh：miRNA 计数矩阵差异（Welch+BH）。不做短读比对。";
  if (id === "methylation-v1") return "天河 run_task.sh：beta 矩阵差异甲基化并合并邻近显著位点。不跑 Bismark。";
  if (id === "sc-annotation-v1") return "离线 marker 均值。请求 celltypist / SingleR / Azimuth / scPred 时失败，不下载模型。";
  if (id === "sc-batch-v1") return "log1p 后按批次减均值。缺 batch 列或请求 harmony / scvi 时失败。";
  if (id === "spatial-tx-v1") return "spot QC 与坐标 kNN Moran。缺坐标失败，不伪造网格。不是 Space Ranger / Scanpy / Squidpy。";
  if (id === "spatial-neighbors-v1") return "坐标欧氏距离 kNN（k=4）。缺坐标失败。";
  if (id === "spatial-stats-v1") return "坐标 kNN 上的 Moran’s I 与 Geary’s C。缺坐标失败。";
  if (id === "spatial-domains-v1") return "log1p 表达 k-means（k=2），按平均 x 命名。不是 SpaGCN。";
  if (id === "spatial-comm-v1") return "只对 kNN 相邻的不同细胞类型计算配体×受体。不是 COMMOT。";
  if (id === "spatial-deconv-v1") return "天河 run_task.sh：NNLS 把 spot 表达投影到签名。请求 RCTD / SPOTlight 时失败，不调用 spatial-r。";
  if (id === "cancer-cnv-v1") return "天河 run_task.sh：汇总 segment 表里绝对 log2 不低于 0.3 的区间。不跑 ASCAT，不做 NMF。";
  if (id === "enhancer-gene-v1") return "天河 run_task.sh：同染色体 100 kb 内连接增强子与基因。不是 ABC。";
  if (id === "ngs-analysis-v1") return "生产机进程内路由到已接通的 ChIP / ATAC / miRNA / 甲基化 runner，以及已呼叫 VCF 的 WGS/WES。FASTQ 比对不在这个进程里，生产机不改跑这些重表。";
  if (id === "tme-immune-v1") return "生产机进程内离线免疫签名均值，Cytotoxic≥TAM 为 hot。请求 CIBERSORTx 时失败。";
  if (id === "database-query-v1") return "生产机进程内只查 UniProt、GEO、ClinVar。超时或 HTTP 4xx 失败，不写占位记录。";
  if (id === "infercnv-v1") return "天河 run_task.sh：表达矩阵沿基因座滑动平均。请求 inferCNV / infercnvpy / R 时失败。";
  if (id === "hic-v1") return "天河 run_task.sh：已导出接触表和 TAD 的汇总与差异。拒绝 FASTQ，不跑 Juicer。";
  if (id === "scatac-multiome-v1") return "天河 run_task.sh：已汇总 peak×细胞表。拒绝 FASTQ / fragments，不跑 Cell Ranger ARC。";
  if (id === "spatial-agent-v1") return "生产机进程内只调用已上线的空间专家。不调用 st-agent，也不调用 spatial-deconv。";
  if (id === "enrichment-v1") return "进程内超几何 ORA + 99 次置换的预排序 GSEA。基因表上限约 2 万行。离线精选 GMT，不是官方全库。";
  if (id === "tcr-bcr-v1") return "克隆型表的频率、Shannon 与 Simpson。不是 MiXCR。FASTQ 拒绝。行数上限 20000。";
  if (id === "metagenome-v1") return "丰度表的相对丰度与 Shannon。不是 Kraken/HUMAnN/组装。FASTQ 拒绝。";
  if (id === "tumor-mut-pack-v1") return "已给出突变表的 class/gene/sample 计数。不呼叫变异，不给用药建议。已呼叫 VCF 请提交 wgs-v1 或 wes-v1。";
  if (id === "bacterial-genome-v1") return "生长曲线倍增时间或菌落 Welch。基因组注释和 FASTQ 拒绝。";
  if (id === "cell-free-tx-v1") return "产量表 Welch。不做序列设计。FASTA/FASTQ 拒绝。";
  if (id === "perturb-seq-v1") return "guide 相对 non-targeting 的 Welch + BH，天河 yhbatch（scratch $7，ft_test）。不是 Cell Ranger。";
  if (id === "chromatin-state-v1") return "天河 run_task.sh（scratch $7，ft_test）：组蛋白信号列最大值。不是 ChromHMM 或 Segway。";
  if (id === "literature-search-v1") return "进程内只读 PubMed esearch/efetch。网络关闭、超时或零命中则失败，不返回占位文献。不检索 Scholar/arXiv。";
  if (id === "st-agent-v1") return "进程内依次调用已上线的 spatial-tx/neighbors/stats/domains/comm。缺一步或失败则整单失败。不调用 spatial-r。";
  if (id === "longread-v1") return "天河 yhbatch（scratch $7，ft_test）汇总已有 BAM、PAF 或 SV 表。拒绝 Flye/Canu/hifiasm。";
  if (id === "gwas-v1") return "天河 yhbatch（scratch $7，ft_test）对 summary statistics 算 lambda GC 和 p<5e-8。不是 PLINK/REGENIE/SAIGE。小表可本地复算。";
  if (id === "heritability-v1") return "进程内最小二乘。必须同时有 summary statistics 和离线 LD score，否则失败。不下载 1000 Genomes，不是 ldsc。";
  if (id === "protocols-lookup-v1") return "只查仓库内离线索引。未命中或要求抓取网页时失败，不返回占位方案。";
  if (id === "sc-cellagent-v1") return "进程内只调用已上线的 sc-annotation。请求语言模型或 API key 时失败（needs_env），不返回占位标签。不是 CellTypist。";
  if (id === "tooluniverse-bus-v1") return "按 routes.tsv 调用已注册真实 SKU。缺凭证或未注册的边失败，不跳过。不是 Scanpy。";
  if (id === "structure-query-v1") return "只读 PDB 与 AlphaFold。Vina / DiffDock 没有引擎时失败。网络关闭、超时或 HTTP 错误时不返回占位结构。";
  if (id === "pharmacology-admet-v1") return "只读 openFDA 不良事件与药品标签相互作用。本地 ADMET 模型未安装时失败，不返回预测值。RxNav interaction 返回 HTTP 404，不使用。";
  if (id === "fba-metabolic-v1") return "进程内有界单纯形，只接受最多 12 个反应的化学计量 SBML。速率规则、扰动、COBRApy 或求解失败都拒绝。";
  if (id === "synbio-circuit-v1") return "短 DNA 的 GC 与密码子计数。不做密码子优化，不仿真 SBML。crispr-edit-v1 仍单独负责编辑结局。";
  if (id === "bioengineering-v1") return "只复用 crispr-edit 的短扩增子结局。钙成像、迁移、ODE 和其他模式拒绝。";
  if (id === "lab-liquid-handler-v1") return "Python ast 语法检查。不 exec，不连接移液工作站。";
  if (id === "pathology-image-v1") return "256×256 以内的数值 mask，或 5000 行以内的测量表。不读 SVS，不加载 GPU 权重。";
  if (id === "bioimaging-seg-v1") return "仅 method=threshold 的不超过 64×64 数值强度表。没有 GPU 权重，或请求 nnU-Net / 配准时失败。即使设置了权重路径，本进程也不加载模型。不解析 NIfTI/DICOM。";
  if (id === "wgs-v1") return "天河 run_task.sh：已呼叫 VCF 只汇总。FASTQ/BAM 用 manifest 的 bwa 与 fasta 做 BWA-MEM（或 BWA-MEM2）、samtools 排序索引、GATK HaplotypeCaller；肿瘤/正常用 Mutect2。未点名且 GATK 缺失时胚系回退 bcftools，否则失败，不返回占位位点。";
  if (id === "wes-v1") return "天河 run_task.sh：已呼叫 VCF 只汇总。FASTQ/BAM 同 wgs-v1，有靶区 BED 时传给呼叫器并计算 on-target。未点名且 GATK 缺失时胚系回退 bcftools，否则失败。";
  if (id === "protein-design-v1") return "LigandMPNN、BindCraft 或 ProteinMPNN。需要 BIOGENIUS_GPU_PRESENT=1 与 BIOGENIUS_PROTEIN_DESIGN_WEIGHTS。本机不能加载 CUDA 时用 BIOGENIUS_TIANHE_GPU_QUEUE，不改投 ft_test。缺程序则拒绝，不返回设计序列。";
  if (id === "sc-foundation-v1") return "scGPT embed_data 或 BIOGENIUS_SC_FOUNDATION。需要 BIOGENIUS_GPU_PRESENT=1 与 BIOGENIUS_SC_FOUNDATION_WEIGHTS。本机不能加载 CUDA 时用 BIOGENIUS_TIANHE_GPU_QUEUE。缺程序则拒绝，不跑 Foundation-lite。";
  if (isLightInProcessRunner(id)) return "Node 进程内统计，带行数或序列长度上限。超过上限返回明确错误，不返回占位结果。";
  if (isHeavyTianheRunner(id)) return "天河 micromamba（TIANHE_PY_ENV，默认 biomni_e1）。生产机进程内只接受演示规模，正式数据走 yhbatch。";
  if (phase === "2") return "比对、大参考或单细胞/空间/变异工具链，在 ft_test/mt_test 上补脚本后再开放。";
  return "需单独工具或数据；在脚本入库并同步到天河之前保持即将上线。";
}

function effortOf(phase: string, real: boolean): string {
  if (real) return "S";
  if (phase === "1") return "S";
  if (phase === "2") return "L";
  return "M";
}

function priorityOf(id: string, phase: string): string {
  if (LIVE.has(id)) return "P0";
  if (isServerRealRunner(id)) return "P1";
  if (phase === "2") return "P2";
  return "P3";
}

const lines: string[] = [];
lines.push("# SKU 能力矩阵");
lines.push("");
lines.push("生产机（2026-10-08 盘点）是 2 vCPU / 1.9 GB，没有 R，系统 Python 没有科学计算包。");
lines.push("轻量统计（富集、作图、酶动力学、糖基化扫描、克隆、ELISA、节律、短序列 motif、短扩增子编辑、克隆型、丰度表、突变表计数、生长曲线、无细胞产量、NGS 编排、免疫签名打分、UniProt/GEO/ClinVar 查询、PubMed 只读检索、已上线空间专家编排、离线 LD 遗传度、离线方案检索、CellAgent 对 sc-annotation 的转发、工具总线、PDB/AlphaFold 与 openFDA 只读查询、小型 FBA、短序列密码子、编辑结局复用、移液脚本语法、小型 mask、不超过 64×64 的影像阈值原型）留在生产机进程内，并有硬性输入上限。");
lines.push("单细胞聚类、蛋白组差异、WGCNA 式共表达、配体受体、流式分群、拟时序、反卷积，以及 ChIP 峰表、ATAC/miRNA 计数、甲基化 beta 表、Perturb-seq guide 对比、空间签名投影、segment 表、增强子-基因距离、染色质信号表、长读长 BAM/PAF/SV 汇总、GWAS summary statistics 和 WGS/WES，在天河计算节点跑（aarch64，分区 ft_test 64 核 / 126 GB，scratch 为 yhbatch 第 7 个参数）。生产机拒绝在进程内跑这些。遗传度只在离线 LD score 齐全时于进程内回归，方案检索只查离线索引。WGS/WES 的已呼叫 VCF 只汇总；FASTQ/BAM 在天河跑 BWA-MEM、samtools 与 GATK，工具或参考缺失则失败。");
lines.push("链路大约会断 10 分钟：SSH 在 `HPC_SSH_RETRY_BUDGET_MS`（默认 600000）内重试。进程内轮询带文件锁（`src/lib/hpc/ssh-poller.ts`），断线不会把作业记成失败。");
lines.push("");
lines.push("参考基因组目录：`$TIANHE_REF_ROOT/<species>/<build>/manifest.json`（默认 `/vol8/home/hnyy_lc/zhisheng-test/ref`）。");
lines.push("脚本以仓库为准，用 `scripts/sync-tianhe-pipelines.sh` 同步到天河，不要在 ln2 上手工改。");
lines.push("");
lines.push("| id | 名称 | 阶段 | 运行位置 | runner | 现成熟度 | 交付物 | 真实实现需要 | 工作量 | 优先级 |");
lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");

const sorted = [...PIPELINES].sort((a, b) => phaseOf(a.id, a.requiresTianhe).localeCompare(phaseOf(b.id, b.requiresTianhe)) || a.id.localeCompare(b.id));
for (const pipeline of sorted) {
  const phase = phaseOf(pipeline.id, pipeline.requiresTianhe);
  const real = runnerOf(pipeline.id) === "real";
  const outputs = requiredOutputsFor(pipeline.id).join(", ") || "—";
  const cells = [
    pipeline.id,
    pipeline.name.replace(/\|/g, "/"),
    phase,
    whereOf(pipeline.id, pipeline.requiresTianhe, phase),
    runnerOf(pipeline.id),
    pipelineMaturity(pipeline.id),
    outputs,
    needsOf(pipeline.id, phase).replace(/\|/g, "/"),
    effortOf(phase, real),
    priorityOf(pipeline.id, phase),
  ];
  lines.push(`| ${cells.join(" | ")} |`);
}

lines.push("");
lines.push(`共 ${PIPELINES.length} 个 SKU。`);
lines.push("");
lines.push("## 阶段");
lines.push("");
lines.push("- 阶段 1：已经能出真实结果。轻量条目在生产机进程内；重矩阵走 `pipelines/tianhe/run_task.sh`。");
lines.push("- 阶段 2：要比对、大参考、单细胞 FASTQ、空间或变异。Cell Ranger 不能在 aarch64 上跑。");
lines.push("- 阶段 3：其余。生产环境 `BIOGENIUS_ALLOW_STUB_PRODUCTION=0` 时提交会被拒绝，不会返回占位文件。");
lines.push("");
lines.push("## 仍未接通");
lines.push("");
lines.push("下面这些没有阶段 1 的真实 runner。它们在生产环境拒绝提交，不会返回占位结果。原因和分组见 `docs/batch-d-leftovers.md`。");
lines.push("`physiology-v1`、`tf-motif-v1`、`crispr-edit-v1` 已在阶段 1 进程内运行，故意没有 `analysis.py` 副本。");
lines.push("`wgs-v1` / `wes-v1` 在天河对 FASTQ/BAM 做 BWA-MEM（或 BWA-MEM2）、samtools 与 GATK；未点名且 GATK 缺失时胚系才回退 bcftools。已呼叫 VCF 仍只汇总。工具、参考或点名的其他 caller 缺失则失败，不返回占位位点。生产机进程内不跑这条比对。`ngs-analysis-v1` 会把 WGS/WES assay 转给这两条。RCTD / SPOTlight、CIBERSORTx、ABC、ASCAT / NMF 在对应 SKU 上请求即失败，不用表级结果冒充。");
lines.push("`fba-metabolic-v1`、`synbio-circuit-v1`、`bioengineering-v1`、`lab-liquid-handler-v1`、`pathology-image-v1` 也在阶段 1 进程内运行，故意没有 `analysis.py` 副本。`protein-design-v1` 与 `sc-foundation-v1` 在 GPU、权重和推理程序都到位时调用真实程序；本机不能加载 CUDA 时走天河 GPU 分区，不改投 ft_test。缺任一项则拒绝，不写占位序列或 Foundation-lite 标签。`bioimaging-seg-v1` 只做小图阈值原型，不把阈值结果写成 nnU-Net。");
lines.push("");
const leftovers = sorted.filter((pipeline) => runnerOf(pipeline.id) !== "real");
for (const pipeline of leftovers) {
  lines.push(`- \`${pipeline.id}\` ${pipeline.name}`);
}
lines.push("");

writeFileSync("docs/sku-capability-matrix.md", lines.join("\n"));
console.log(`wrote docs/sku-capability-matrix.md (${PIPELINES.length} rows)`);
