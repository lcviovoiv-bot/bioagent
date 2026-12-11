/**
 * 产品域：把 biomni 的 22 个工具模块收成 8 个面向用户的入口。
 *
 * 对齐 biomni `domains` 命名空间的口径（Omics / Molecular Design / Genome
 * Engineering / Human Genetics / Small Molecule / Literature / Explore / BMS Demo）。
 *
 * 两个刻意的设计约束，别在后续改动里破掉：
 *
 * 1. **这是导航与归类，不是对话约束。** `src/lib/agent/scientific-dialogue.ts`
 *    明确写了研究对话是 domain-independent 的（没有固定流水线、没有固定问法）。
 *    本目录只回答"这个能力该摆在哪个入口下面"，不参与选模、不改提问策略。
 *    把域塞进对话层会退化成"按表单填空"，那正是现有实现特意避免的。
 *
 * 2. **`explore` 是兜底域，`bms_demo` 不是工具域。** 前 7 个域按工具模块归类；
 *    `bms_demo` 是企业定制的策展入口，本身没有专属模块 —— 它的内容来自其他域
 *    的子集。所以 `domainForToolModule()` 永远不返回 `bms_demo`。
 */

export const DOMAIN_IDS = [
  "omics",
  "molecular_design",
  "genome_engineering",
  "human_genetics",
  "small_molecule",
  "literature",
  "explore",
  "bms_demo",
] as const;

export type DomainId = (typeof DOMAIN_IDS)[number];

export type DomainEntry = {
  id: DomainId;
  label: string;
  labelEn: string;
  description: string;
  /** 归入本域的 biomni 工具模块（`biomni/tool/*.py` 的文件名主干）。 */
  toolModules: readonly string[];
  /** 企业策展域：不承接工具模块，内容来自其他域的子集。 */
  curated: boolean;
};

export const DOMAIN_CATALOG: readonly DomainEntry[] = [
  {
    id: "omics",
    label: "组学",
    labelEn: "Omics",
    description: "测序、组装、比对、变异与单细胞等大规模组学分析。",
    toolModules: ["genomics", "genetics", "systems_biology"],
    curated: false,
  },
  {
    id: "molecular_design",
    label: "分子设计",
    labelEn: "Molecular Design",
    description: "分子构建、糖基化改造、合成生物学线路与生化性质计算。",
    toolModules: ["molecular_biology", "glycoengineering", "synthetic_biology", "biochemistry"],
    curated: false,
  },
  {
    id: "genome_engineering",
    label: "基因组工程",
    labelEn: "Genome Engineering",
    description: "基因编辑、sgRNA 设计与工程化改造。",
    toolModules: ["genetics", "synthetic_biology"],
    curated: false,
  },
  {
    id: "human_genetics",
    label: "人类遗传学",
    labelEn: "Human Genetics",
    description: "人群变异、疾病关联与临床遗传解读。",
    toolModules: ["genetics", "genomics"],
    curated: false,
  },
  {
    id: "small_molecule",
    label: "小分子",
    labelEn: "Small Molecule",
    description: "药物、药理学、分子对接与生物物理性质。",
    toolModules: ["pharmacology", "biochemistry", "biophysics"],
    curated: false,
  },
  {
    id: "literature",
    label: "文献",
    labelEn: "Literature",
    description: "文献检索、知识抽取与公共数据库查询。",
    toolModules: ["literature", "database"],
    curated: false,
  },
  {
    id: "explore",
    label: "探索",
    labelEn: "Explore",
    description: "影像、细胞、微生物、免疫、病理等其余实验域与通用工具。",
    toolModules: [
      "bioimaging",
      "cell_biology",
      "microbiology",
      "immunology",
      "cancer_biology",
      "pathology",
      "physiology",
      "bioengineering",
      "lab_automation",
      "protocols",
      "support_tools",
    ],
    curated: false,
  },
  {
    id: "bms_demo",
    label: "BMS 演示",
    labelEn: "BMS Demo",
    description: "企业定制策展入口：内容取自其他域的子集，不对应独立工具模块。",
    toolModules: [],
    curated: true,
  },
];

const BY_ID = new Map<DomainId, DomainEntry>(DOMAIN_CATALOG.map((entry) => [entry.id, entry]));

/** 模块 → 域。一个模块可以落在多个域里（例如 `genetics` 同时在组学与遗传学）。 */
const BY_MODULE = new Map<string, DomainId[]>();
for (const entry of DOMAIN_CATALOG) {
  for (const module of entry.toolModules) {
    const list = BY_MODULE.get(module) ?? [];
    if (!list.includes(entry.id)) list.push(entry.id);
    BY_MODULE.set(module, list);
  }
}

export function isDomainId(value: unknown): value is DomainId {
  return typeof value === "string" && (DOMAIN_IDS as readonly string[]).includes(value);
}

export function findDomain(id: string): DomainEntry | undefined {
  return isDomainId(id) ? BY_ID.get(id) : undefined;
}

/**
 * 工具模块归属的域。
 *
 * 未收录的模块归到 `explore` —— 兜底域的存在意义就是"新加的模块默认可见"，
 * 否则每加一个工具模块都要改一次目录，而漏改的表现是"能力凭空消失"。
 */
export function domainForToolModule(module: string): DomainId {
  const key = module.trim().replace(/\.py$/i, "");
  const hit = BY_MODULE.get(key);
  if (hit?.length) return hit[0];
  return "explore";
}

/** 模块归属的全部域（`genetics` 这类跨域模块会有多个）。 */
export function domainsForToolModule(module: string): DomainId[] {
  const key = module.trim().replace(/\.py$/i, "");
  const hit = BY_MODULE.get(key);
  return hit?.length ? [...hit] : ["explore"];
}

/** 按域分组的模块清单，供导航渲染。`bms_demo` 恒为空（策展域不承接模块）。 */
export function modulesByDomain(): Record<DomainId, string[]> {
  const out = {} as Record<DomainId, string[]>;
  for (const id of DOMAIN_IDS) out[id] = [];
  for (const [module, domains] of BY_MODULE) {
    for (const id of domains) out[id].push(module);
  }
  for (const id of DOMAIN_IDS) out[id].sort();
  return out;
}

/**
 * 面向导航的域清单：只返回**实际有内容**的域，外加策展域。
 *
 * 空域不该出现在导航里 —— 点进去什么都没有比没有入口更糟。
 */
export function navigableDomains(): DomainEntry[] {
  const grouped = modulesByDomain();
  return DOMAIN_CATALOG.filter((entry) => entry.curated || grouped[entry.id].length > 0);
}
