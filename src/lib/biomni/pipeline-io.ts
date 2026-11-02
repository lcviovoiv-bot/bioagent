/** Public nf-core reference descriptions, captured from the linked usage pages. */
export type PipelineIO = {
  inputs: { zh: readonly string[]; en: readonly string[] };
  outputs: { zh: readonly string[]; en: readonly string[] };
  sourceUrl: `https://nf-co.re/${string}`;
};

export const pipelineIO = {
  atacseq: {
    inputs: {
      zh: ['包含样本和重复信息的样本表', '单端或双端 FASTQ 文件', '参考基因组'],
      en: ['Samplesheet with sample and replicate metadata', 'Single-end or paired-end FASTQ files', 'A reference genome'],
    },
    outputs: {
      zh: ['开放染色质峰及差异可及性结果', '比对后的 reads', '质量控制报告'],
      en: ['Accessible chromatin peaks and differential accessibility results', 'Aligned reads', 'Quality-control reports'],
    },
    sourceUrl: 'https://nf-co.re/atacseq/2.1.2/docs/usage',
  },
  chipseq: {
    inputs: {
      zh: ['关联 ChIP 和输入对照重复的样本表', '单端或双端 FASTQ 文件', '参考基因组'],
      en: ['Samplesheet linking ChIP and input-control replicates', 'Single-end or paired-end FASTQ files', 'A reference genome'],
    },
    outputs: {
      zh: ['检出的峰及差异结合结果', '比对后的 reads', '质量控制报告'],
      en: ['Called peaks and differential binding results', 'Aligned reads', 'Quality-control reports'],
    },
    sourceUrl: 'https://nf-co.re/chipseq/2.1.0/docs/usage',
  },
  fetchngs: {
    inputs: {
      zh: ['SRA、ENA、DDBJ 或 GEO 登录号及下载选项'],
      en: ['SRA, ENA, DDBJ, or GEO accessions and download options'],
    },
    outputs: {
      zh: ['下载的 FASTQ 文件', '用于下游分析的样本表和研究元数据'],
      en: ['Downloaded FASTQ files', 'A samplesheet and study metadata for downstream analysis'],
    },
    sourceUrl: 'https://nf-co.re/fetchngs/1.13.0/docs/usage',
  },
  methylseq: {
    inputs: {
      zh: ['样本表及单端或双端亚硫酸氢盐测序 FASTQ 文件', '参考基因组'],
      en: ['Samplesheet and single-end or paired-end bisulfite FASTQ files', 'A reference genome'],
    },
    outputs: {
      zh: ['各样本的甲基化检出结果及汇总报告', '去重后的比对 reads', '质量控制报告'],
      en: ['Per-sample methylation calls and summary reports', 'Deduplicated aligned reads', 'Quality-control reports'],
    },
    sourceUrl: 'https://nf-co.re/methylseq/4.2.0/docs/usage',
  },
  nanoseq: {
    inputs: {
      zh: ['样本表及 Oxford Nanopore FASTQ 文件', '用于比对和定量的可选参考 FASTA 和 GTF 文件'],
      en: ['Samplesheet and Oxford Nanopore FASTQ files', 'Optional reference FASTA and GTF for alignment and quantification'],
    },
    outputs: {
      zh: ['启用时生成经过质量控制和比对的 reads', '配置后生成变异检出和表达定量结果', '质量控制报告'],
      en: ['Quality-controlled and aligned reads when enabled', 'Variant calls and expression quantification when configured', 'Quality-control reports'],
    },
    sourceUrl: 'https://nf-co.re/nanoseq/3.1.0/docs/usage',
  },
  oncoanalyser: {
    inputs: {
      zh: ['肿瘤／正常样本表及 DNA 和／或 RNA FASTQ 或 BAM/CRAM 文件和索引', '癌症分析模式及参考配置'],
      en: ['Tumor/normal samplesheet with DNA and/or RNA FASTQ or BAM/CRAM files and indexes', 'Cancer analysis mode and reference configuration'],
    },
    outputs: {
      zh: ['体细胞和生殖系变异检出结果', '拷贝数、结构变异、融合及表达结果', '综合癌症汇总和质量控制报告'],
      en: ['Somatic and germline variant calls', 'Copy-number, structural-variant, fusion, and expression results', 'Integrated cancer summary and quality-control reports'],
    },
    sourceUrl: 'https://nf-co.re/oncoanalyser/3.0.0/docs/usage',
  },
  raredisease: {
    inputs: {
      zh: ['包含 FASTQ 文件和家系元数据的家族样本表', '必需的参考文件，以及用于 WES 的目标区间'],
      en: ['Family samplesheet with FASTQ files and pedigree metadata', 'Required reference files and, for WES, target intervals'],
    },
    outputs: {
      zh: ['SNV、插入缺失、结构变异和重复扩增检出结果', '启用时生成注释并排序的候选变异', '质量控制报告'],
      en: ['SNV, indel, structural-variant, and repeat-expansion calls', 'Annotated and ranked candidate variants when enabled', 'Quality-control reports'],
    },
    sourceUrl: 'https://nf-co.re/raredisease/3.1.2/docs/usage',
  },
  rnaseq: {
    inputs: {
      zh: ['样本表及单端或双端 FASTQ 文件', '基因组和基因注释，或预置基因组'],
      en: ['Samplesheet and single-end or paired-end FASTQ files', 'A genome and gene annotation, or a bundled genome'],
    },
    outputs: {
      zh: ['基因和转录本计数及表达量表', '质量控制报告', '启用时生成基因组比对 reads'],
      en: ['Gene and transcript count and expression tables', 'Quality-control reports', 'Genome-aligned reads when enabled'],
    },
    sourceUrl: 'https://nf-co.re/rnaseq/3.27.0/docs/usage',
  },
  sarek: {
    inputs: {
      zh: ['样本表中的患者和样本元数据', 'FASTQ 文件或比对后的 BAM/BAI 文件', '参考基因组及变异检测选项'],
      en: ['Patient and sample metadata in a samplesheet', 'FASTQ files or aligned BAM/BAI files', 'A reference genome and variant-calling options'],
    },
    outputs: {
      zh: ['生殖系或体细胞变异检出结果（VCF）', '比对后的 reads 和质量控制报告', '启用时生成变异注释文件'],
      en: ['Germline or somatic variant calls (VCF)', 'Aligned reads and quality-control reports', 'Variant annotation files when enabled'],
    },
    sourceUrl: 'https://nf-co.re/sarek/3.10.0/docs/usage',
  },
  scrnaseq: {
    inputs: {
      zh: ['样本表及 10x 单细胞双端 FASTQ 文件', '受支持的基因组和单细胞实验方案'],
      en: ['Samplesheet and 10x single-cell paired-end FASTQ files', 'A supported genome and single-cell protocol'],
    },
    outputs: {
      zh: ['细胞 × 基因计数矩阵', '细胞识别和测序质量控制报告', '可用于分析的细胞元数据'],
      en: ['Cell-by-gene count matrices', 'Cell-calling and sequencing quality-control reports', 'Analysis-ready cell metadata'],
    },
    sourceUrl: 'https://nf-co.re/scrnaseq/4.2.0/docs/usage',
  },
} as const satisfies Record<string, PipelineIO>;

export type PipelineIOId = keyof typeof pipelineIO;
