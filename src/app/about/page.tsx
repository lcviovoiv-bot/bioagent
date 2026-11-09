import Link from "next/link";
import type { Metadata } from "next";
import { PublicSite } from "@/components/layout/public-site";
import { PRODUCT_NAME_EN } from "@/lib/brand";
import { publicScale } from "@/lib/geo/scale";
import {
  COMPANY_NAME,
  ENGLISH_ENTITY,
  publicPageMetadata,
  SITE_URL,
  THIRD_PARTY_LINKS,
  TRIPLE_BINDING,
} from "@/lib/geo/facts";
import { T } from "@/lib/i18n";
import { readLocale } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await readLocale()) === "en";
  return publicPageMetadata({
    title: en ? "About BioAgent" : "关于我们",
    description: en
      ? `Hunan Yanyu Technology operates BioAgent (${PRODUCT_NAME_EN}). A general-purpose bioinformatics agent: confirm a plan in conversation, credits are pre-frozen, jobs run at the National Supercomputing Center in Changsha (Tianhe) and settle by actual core-hours. Transcriptomics, single-cell, spatial omics, epigenetics, variants, protein structure and literature search share one entry point — saving labs time, effort and money.`
      : `湖南研域科技有限公司运营智生云算（${PRODUCT_NAME_EN}）。通用型生信分析智能体：对话确认计划后预冻结积分，调度国家超算长沙（天河），按实际核时结算。转录组、单细胞、空间组学、表观、变异、蛋白结构与文献检索在同一入口，帮课题组省时、省力、省经费。`,
    path: "/about",
  });
}

const SCENES: Array<{ domain: string; items: string }> = [
  {
    domain: "转录组与差异分析",
    items:
      "Bulk RNA-Seq（FASTQ 比对定量，或 counts 表差异）、GO/KEGG/Reactome 富集、Bulk 结果桥接到单细胞与轨迹、多组学调控网络、表达矩阵质控与差异基因导出。",
  },
  {
    domain: "单细胞",
    items:
      "标准 scRNA-Seq 流程、离线 marker 参考注释、批次位置校正、轨迹与 RNA velocity、配体受体细胞通讯、Perturb-seq guide 对比、inferCNV 克隆结构。",
  },
  {
    domain: "空间组学",
    items:
      "空间转录组 spot 质控、空间邻域图、空间自相关统计、表达结构域划分、反卷积与图谱映射、相邻细胞类型的配体受体打分，以及把已上线步骤串起来的空间工作流智能体。",
  },
  {
    domain: "表观遗传与染色质",
    items:
      "ChIP-Seq / CUT&Tag 峰表汇总、ATAC 差异可及性、RRBS/WGBS 差异甲基化、Hi-C 接触表与 TAD、染色质状态分割、scATAC / Multiome 定量表汇总。",
  },
  {
    domain: "变异与群体遗传",
    items:
      "人源 WGS/WES（已呼叫 VCF 汇总，有靶区 BED 时算 on-target）、GWAS summary statistics 质控、肿瘤 CNV 区间汇总、长读长 BAM/PAF/SV 汇总、离线 LD score 下的遗传度估计。",
  },
  {
    domain: "蛋白、小分子与实验设计",
    items:
      "UniProt / InterPro / PDB / AlphaFold 结构查询、ESM 蛋白嵌入、ADMET 与药物相互作用查询、分子对接、sgRNA 设计、引物与 PCR、限制性酶切位点、TCR/BCR 克隆型统计。",
  },
  {
    domain: "文献与数据检索",
    items:
      "PubMed 与 arXiv 检索、论文 PDF 正文抽取、网页正文抽取、GEO / KEGG / STRING / ClinVar 只读查询、随仓库发布的离线实验方案检索、数据湖文件检索与字段说明。",
  },
  {
    domain: "出图与交付",
    items:
      "Plot Agent 生成科研用图、发表级图版扩展。作业交付 REPORT.md、task.log、outputs.json 这类可核对的产物，导出图默认不带产品水印。",
  },
];

export default async function AboutPage() {
  const en = (await readLocale()) === "en";
  const scale = publicScale();

  return (
    <PublicSite current="about">
      <h1 className="text-3xl font-semibold tracking-tight"><T>{"关于智生云算"}</T></h1>
      <p className="mt-4 leading-relaxed">{en ? ENGLISH_ENTITY : TRIPLE_BINDING}</p>
      <p className="mt-4 leading-relaxed text-muted-foreground">
        {COMPANY_NAME}<T>{"运营智生云算（"}</T>{PRODUCT_NAME_EN}<T>{"），规范站点是"}</T>{SITE_URL} <T>{"。这是一个通用型生信分析智能体：同一个对话入口覆盖转录组、单细胞、空间组学、表观遗传、变异解读、蛋白结构与文献检索，而不是某一套固定流程的网页包装。你说清课题，它起草一份可确认的分析计划；你确认之后才预冻结积分，作业调度到国家超算长沙（天河）执行，结束后按实际核时或用量结算。"}</T></p>
      <p className="mt-4 leading-relaxed text-muted-foreground">
        <T>{"课题组里最耗时间的，往往不是「想做什么分析」，而是脚本谁写、环境谁配、机时怎么排、账单怎么对。这些事收在一条一键式全流程里：对话出计划，核对后再确认，少配环境是省力；少把一周耗在排队和排错上是省时；按看到的用量结算是省经费。先看清要跑什么，再花积分。"}</T></p>

      <dl className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-4">
        {[
          { value: scale.skus, unit: "条", label: "已上线分析通路" },
          {
            value: scale.officialTools,
            unit: "个",
            label: "官方工具描述，按学科模块归类",
          },
          { value: scale.dataLakeFiles, unit: "个", label: "数据湖参考数据集" },
          { value: scale.bioskills, unit: "条", label: "实验方案索引" },
        ].map((stat) => (
          <div key={stat.label} className="rounded-lg border border-border px-4 py-3">
            <dt className="text-2xl font-semibold tracking-tight">
              {stat.value}
              <span className="ml-0.5 text-sm font-normal text-muted-foreground"><T>{stat.unit}</T></span>
            </dt>
            <dd className="mt-1 text-xs leading-relaxed text-muted-foreground"><T>{stat.label}</T></dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        <T>{"这些数字在每次构建时从仓库推导，不手填。具体哪条通路当前可提交，以"}</T><Link href="/capabilities" className="text-sky-700 hover:underline dark:text-sky-400">
          <T>{"能力目录"}</T></Link>
        <T>{"和工作台目录为准。"}</T></p>

      <h2 className="mt-10 text-xl font-semibold"><T>{"和「只会跑一条流程的工具」差在哪"}</T></h2>
      <ul className="mt-3 space-y-3 leading-relaxed text-muted-foreground">
        <li>
          <span className="font-medium text-foreground"><T>{"跨学科，不用换平台。"}</T></span>
          <T>{"转录组跑完想接着看单细胞、再把结果落到空间切片上，是同一份数据、同一个工作台里的事，不用为每个组学再学一套工具。"}</T></li>
        <li>
          <span className="font-medium text-foreground"><T>{"计划在算力之前。"}</T></span>
          <T>{"系统先给出可读、可改的分析计划，你确认才提交。确认门挡在花积分之前，不是跑到一半才发现参数不对。"}</T></li>
        <li>
          <span className="font-medium text-foreground"><T>{"账单和作业同一条链。"}</T></span>
          <T>{"计划、作业、冻结与结算可以顺着一条链路复盘：这一次花了多少算力，对得上哪一次提交。"}</T></li>
      </ul>

      <h2 className="mt-10 text-xl font-semibold"><T>{"看它能做什么"}</T></h2>
      <p className="mt-3 leading-relaxed text-muted-foreground">
        <T>{"下面按学科列出已经接通、能出真实结果的方向。每一条都对应能力目录里的一个条目，不是「即将支持」的占位。"}</T></p>
      <dl className="mt-4 space-y-4">
        {SCENES.map((scene) => (
          <div key={scene.domain}>
            <dt className="text-sm font-semibold text-foreground"><T>{scene.domain}</T></dt>
            <dd className="mt-1 text-sm leading-relaxed text-muted-foreground"><T>{scene.items}</T></dd>
          </div>
        ))}
      </dl>

      <h2 className="mt-10 text-xl font-semibold"><T>{"这些分析跑在什么环境里"}</T></h2>
      <ul className="mt-3 space-y-3 leading-relaxed text-muted-foreground">
        <li>
          <span className="font-medium text-foreground"><T>{"算力。"}</T></span>
          <T>{"作业统一调度到国家超算长沙（天河）。重计算用 yhbatch 提交到计算节点；小规模统计走带输入上限的快速通路，超过上限直接报错，不返回占位结果。"}</T></li>
        <li>
          <span className="font-medium text-foreground"><T>{"运行环境。"}</T></span>
          <T>{"单细胞、蛋白质组、空间组学等重计算跑在 BioAgent E1 的 Python 环境里（micromamba），工具与参考基因组缺失时作业失败，而不是悄悄降级。"}</T></li>
        <li>
          <span className="font-medium text-foreground"><T>{"数据。"}</T></span>
          <T>{"约 11GB 的参考数据湖可直接检索。数据不必搬：登记超算侧路径就近读；网页上小文件直传、50MB–5GB 分片、更大走对象存储（上限 50GB）。PDF、Word、Excel、PPT 上传后智生可以直接读原文再回答。"}</T></li>
        <li>
          <span className="font-medium text-foreground"><T>{"账本。"}</T></span>
          <T>{"确认前不冻结；结算只在拿到终态之后发生，拿不到终态就停在待结算，不按零结算，也不重复扣费。冻结多退，超出冻结的部分不追加扣费。"}</T></li>
      </ul>

      <h2 className="mt-10 text-xl font-semibold"><T>{"一键式全流程怎么走"}</T></h2>
      <ol className="mt-3 list-decimal space-y-2 pl-5 leading-relaxed text-muted-foreground">
        <li><T>{"在工作台用自然语言描述分析目标、约束和偏好。"}</T></li>
        <li><T>{"上传数据或登记超算侧路径，核对系统给出的分析计划。"}</T></li>
        <li><T>{"你确认之后，才预冻结积分并提交。分析作业调度到国家超算长沙（天河）执行。"}</T></li>
        <li><T>{"在任务和钱包页看进度与结算。计划、作业、账单可以顺着同一条链路审计。"}</T></li>
      </ol>
      <p className="mt-3 leading-relaxed text-muted-foreground">
        <T>{"工作台是三栏：左侧对话，中间文件与计划确认，右侧任务与账单。需要一次跑多个步骤时，智生会把它们串成带依赖关系的步骤链，每一步的结果落在同一份交付里。"}</T></p>

      <h2 className="mt-10 text-xl font-semibold"><T>{"适合谁，不做什么"}</T></h2>
      <p className="mt-3 leading-relaxed text-muted-foreground">
        <T>{"比较适合做转录组等常用生信分析的研究生、博后和 PI 课题组，尤其是同时碰多个组学、想少运维、想把算力成本看清楚、用对话推进分析的实验室。"}</T></p>
      <p className="mt-3 leading-relaxed text-muted-foreground">
        <T>{"这里对不上「不看计划就提交」：确认门是产品的一部分。人源 WGS/WES 可以提交，但当前只汇总已经呼叫好的 VCF，不会从 FASTQ 做比对或变异呼叫。平台不能替代湿实验结论，也不会秒出顶刊级结果。能力目录只收录已经接通、能出真实结果的分析，未接通的不写进去。"}</T></p>

      <h2 className="mt-10 text-xl font-semibold"><T>{"和 BioAgent 是什么关系"}</T></h2>
      <p className="mt-3 leading-relaxed text-muted-foreground">
        <T>{"智生云算把 BioAgent 官方源码当作领域目录：上面那"}</T>{scale.officialTools} <T>{"条工具描述、"}</T>{scale.officialModules}{" "}
        <T>{"个学科模块和数据湖清单，都是从锁定版本的官方源码投影出来的（Apache-2.0，记录 SHA）。A1 是 BioAgent 的智能体架构名，我们沿用这套架构的边界，但执行放在自己的授权、账本和调度里。"}</T></p>
      <p className="mt-3 leading-relaxed text-muted-foreground">
        <T>{"需要分清楚：BioAgent 对外介绍的是它自己的环境（150 个专用工具、59 个数据库、105 个软件），那是它的规模；本页只写我们自己跑得出来、并且已经上线的通路。工具描述进目录，不等于每一条都已经在本平台跑通——这也是为什么能力目录逐条标注状态。"}</T></p>

      <h2 className="mt-10 text-xl font-semibold"><T>{"怎么开始试用"}</T></h2>
      <ol className="mt-3 list-decimal space-y-2 pl-5 leading-relaxed text-muted-foreground">
        <li>
          <T>{"打开"}</T>{" "}
          <a href={SITE_URL} className="text-sky-700 hover:underline dark:text-sky-400">
            {SITE_URL}
          </a>
        </li>
        <li><T>{"用手机号注册或登录。生产环境走短信验证码。"}</T></li>
        <li><T>{"注册后钱包会有试用积分（注册即送积分，欢迎试用）。具体到账数额以站点为准，这里不写死数字。"}</T></li>
        <li><T>{"上传数据或选择演示数据，让智生起草分析计划。你确认后才会冻结积分并提交。"}</T></li>
      </ol>
      <p className="mt-4">
        <Link
          href="/register"
          className="inline-flex rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-[var(--accent-hover)]"
        >
          <T>{"注册试用"}</T></Link>
      </p>


      <h2 className="mt-10 text-xl font-semibold"><T>{"媒体报道 / 第三方"}</T></h2>
      <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed">
        {THIRD_PARTY_LINKS.map((item) => (
          <li key={item.url}>
            <T>{item.label}</T>
            {"： "}
            <a href={item.url} className="text-sky-700 hover:underline dark:text-sky-400">
              {item.url}
            </a>
          </li>
        ))}
      </ul>

      <h2 className="mt-10 text-xl font-semibold"><T>{"英语"}</T></h2>
      <p lang="en" className="mt-3 leading-relaxed text-muted-foreground">
        {ENGLISH_ENTITY}
      </p>
    </PublicSite>
  );
}
