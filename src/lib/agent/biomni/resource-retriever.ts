/**
 * T06 — 资源提示词检索与上下文（P2）。
 *
 * 上游 `biomni/model/retriever.py` 的 ToolRetriever 用 LLM 从
 * `{tools, data_lake, libraries, know_how}` 四类里选相关资源。本模块提供 TS 侧的
 * 确定性等价物：把四源资源（工具/数据湖/软件/know-how）分源索引，按词法检索返回
 * 候选，并逐条记录来源与匹配理由。
 *
 * 三条 T06 验收：
 * 1. 工具/数据/软件/know-how 分源 —— 四源独立索引、结果按源分组返回。
 * 2. 结果记录来源和选择 —— 每个命中带 source + matchedTokens（为什么选中）。
 * 3. 规则仅作入口建议 —— 结果只作为「入口建议」，绝不硬编码强制某工具。
 *
 * 资源来源：
 * - tools     ← data/biomni-tools/inventory.json（T10，224 工具）
 * - data_lake ← src/lib/agent/biomni/data-lake-catalog.json（76 资源，env_desc.py data_lake_dict）
 * - software  ← data/biomni-retrieval/software.json（env_desc.py library_content_dict，113 项）
 * - know_how  ← data/biomni-retrieval/know-how.json（know_how/*.md，2 篇）
 *
 * 数据湖与软件库这两个目录都要跟上游 `BIOMNI_COMMERCIAL_MODE` 收口（见
 * `biomniDataLakeCatalog` / `biomniSoftwareCatalog`）：检索若推荐了被排除的资源，
 * 模型据此去用会撞许可闸，等于把不可用资源当成可用资源介绍给用户。
 *
 * 第五源 `toolchain`：`toolchain-integrations.ts` 的 26 条工具链资产（GPU 权重、
 * 外部服务、具名外部程序）。它们不是上游函数（`inventory.json` 里没有），也不在
 * 软件库字典里，但注册表里确实有 `chain_<slug>`，`run_biomni_tool` 能按名调用。
 * 只登记不检索等于「模型不知道有这个入口」，所以这里补上检索侧的可寻址性，
 * 检索文本直接用资产清单的 display / requires / summary，不另抄一份字符串。
 */

import inventoryJson from "../../../../data/biomni-tools/inventory.json";
import { biomniDataLakeCatalog } from "./data-lake";
import softwareJson from "../../../../data/biomni-retrieval/software.json";
import softwareExclusionJson from "./software-commercial-exclusions.json";
import knowHowJson from "../../../../data/biomni-retrieval/know-how.json";
import { TOOLCHAIN_ASSETS, toolchainToolName } from "./toolchain-integrations";
import type { ToolchainAsset } from "./toolchain-integrations";
import { upstreamBiomniConfig } from "./upstream-config";

export type ResourceSource = "tool" | "data_lake" | "software" | "know_how" | "toolchain";

export interface ResourceHit {
  /** tool: `module.name`；data_lake/software/know_how: 资源 id。 */
  id: string;
  source: ResourceSource;
  /** 命中的查询 token（为什么选中）。 */
  matchedTokens: string[];
  /** 词法匹配得分，仅用于排序，不代表语义相关性。 */
  score: number;
  /** 入口建议摘要（含来源标注）。 */
  summary: string;
  /**
   * toolchain 源专用：驱动这条资产的**上游 Biomni 函数名**（权重/程序的真正实现）。
   * `undefined` 表示没有上游函数（如 Cell Ranger / Bismark），这条资产就是唯一入口。
   */
  upstreamTool?: string;
}

export interface ResourceRetrieval {
  query: string;
  tools: ResourceHit[];
  dataLake: ResourceHit[];
  software: ResourceHit[];
  knowHow: ResourceHit[];
  /** 26 条工具链资产（`chain_<slug>`），单独成源，不与上游 224 函数混排。 */
  toolchain: ResourceHit[];
}

interface ToolEntry {
  name: string;
  module: string;
  required?: { name: string }[];
  optional?: { name: string }[];
}
interface DataLakeEntry {
  id: string;
  description: string;
}
interface SoftwareEntry {
  id: string;
  type: string;
  description: string;
}
interface KnowHowEntry {
  id: string;
  title: string;
  shortDescription: string | null;
  license: string | null;
  commercialUse: boolean;
}

function toolEntries(): ToolEntry[] {
  const doc = inventoryJson as unknown as { sources: { source: { label: string }; tools: ToolEntry[] }[] };
  const src = doc.sources.find((s) => s.source?.label === "upstream/biomni");
  return src?.tools ?? [];
}
function dataLakeEntries(env: NodeJS.ProcessEnv = process.env): DataLakeEntry[] {
  // 用工具侧同一份生效目录（含 BIOMNI_COMMERCIAL_MODE 过滤）：检索若推荐了被排除的
  // 数据集，模型据此去读会撞许可闸，等于把不可用资源当成可用资源介绍给用户。
  //
  // 这里**必须**把 env 透传下去，不能读模块常量 `BIOMNI_DATA_LAKE_CATALOG`：那个常量
  // 在模块加载时按 process.env 定了一次，测试注入 env 时它不会变，于是会出现
  // 「数据湖 81 + 软件 111」这种自相矛盾的摘要 —— 与 data-lake.ts 里「工具、检索、状态
  // 三处必须看到同一份」的约定直接冲突。
  return biomniDataLakeCatalog(env) as unknown as DataLakeEntry[];
}

/**
 * 商用模式下被上游排除的软件库条目。
 *
 * 上游实现 `commercial_mode` 的方式是「换一份环境描述文件」：
 * `env_desc.py`(113 项) → `env_desc_cm.py`(111 项)。这份 JSON 就是两份清单的差集
 * （2 项：`PyLabRobot` 液手机器人控制包、`nnunet` 医学影像分割框架），来源与 SHA
 * 写在文件内，可回溯到上游原文。
 */
const SOFTWARE_COMMERCIAL_EXCLUDED = new Set(softwareExclusionJson.excluded as string[]);

/**
 * 按上游 `BIOMNI_COMMERCIAL_MODE` 过滤后的生效软件库目录。
 *
 * 语义与 `data-lake.ts#biomniDataLakeCatalog` 一致：同一个开关、同一种口径，关时
 * 113 项、开时 111 项。id 大小写敏感、按字符串精确匹配（与上游字典键一致）。
 *
 * 与数据湖那侧唯一的差别是**不缓存成模块常量**：数据湖目录在网关侧是部署级只读
 * 快照，而这里每次读取传入的 `env`，好让测试能直接注入 env 验证开关，不必改
 * `process.env` 或重载模块。
 */
export function biomniSoftwareCatalog(env: NodeJS.ProcessEnv = process.env): SoftwareEntry[] {
  const resources = (softwareJson as unknown as { resources: SoftwareEntry[] }).resources;
  if (!upstreamBiomniConfig(env).commercialMode) return resources;
  return resources.filter((entry) => !SOFTWARE_COMMERCIAL_EXCLUDED.has(entry.id));
}

function softwareEntries(env: NodeJS.ProcessEnv = process.env): SoftwareEntry[] {
  return biomniSoftwareCatalog(env);
}
function knowHowEntries(): KnowHowEntry[] {
  return (knowHowJson as unknown as { resources: KnowHowEntry[] }).resources;
}

/**
 * 一条工具链资产的可检索文本。
 *
 * 全部取自 `toolchain-integrations.ts` 的资产定义，**不在这里另抄一份名字表**：
 * - `chain_<slug>`：模型真正要填给 `run_biomni_tool` 的注册名
 * - `id` / `display`：slug 与用户口语名（"Cell Ranger"、"甲基化比对" 用 Bismark）
 * - `requires`：权重包 / 可执行文件名 / 服务端点，用户说「我有 h5ad 想跑嵌入」时靠它命中
 * - `summary`：一句话能力描述（含中文场景词，如「甲基化位点提取」）
 * - `pipelineId`：SKU，覆盖 "methylation" 这类只出现在 SKU 里的词
 * - `upstreamTool`：按上游函数名反查资产（"get_uce_embeddings_scRNA 用哪个权重"）
 */
function toolchainTexts(asset: ToolchainAsset): string[] {
  return [
    toolchainToolName(asset),
    asset.id,
    asset.display,
    asset.group,
    asset.pipelineId,
    asset.upstreamTool ?? "",
    ...asset.requires,
    asset.summary,
  ];
}

/**
 * 工具链命中摘要：显式带上**调用名**与**上游函数**，让模型知道「这个权重/程序由谁驱动」。
 *
 * `requires` 不重复写进建议行（工具 schema 里已有），但它是检索文本的一部分——
 * 「我有 refdata-gex 想跑 count」这类查询要靠它命中。
 */
function toolchainSummary(asset: ToolchainAsset, matchedTokens: string[]): string {
  const upstream = asset.upstreamTool
    ? `上游函数：${asset.upstreamTool}；`
    : "唯一入口（无上游函数）；";
  return (
    `[toolchain:${asset.group}] ${toolchainToolName(asset)}（${asset.display}）：${asset.summary}` +
    `〔${upstream}命中：${matchedTokens.join(", ")}〕`
  );
}

/** 连续 CJK 片段（中文查询「做个甲基化比对」整句只是一个 token）。 */
function cjkRuns(text: string): string[] {
  return text.match(/[\u3400-\u4dbf\u4e00-\u9fff]+/g) ?? [];
}

/** 中文子串匹配的最短 / 最长片段：太短（2 字）噪音大，太长（>6）在资产文本里几乎不出现。 */
const CJK_MIN_GRAM = 3;
const CJK_MAX_GRAM = 6;

/**
 * 中文查询的补充匹配（**只用于 toolchain 源**）。
 *
 * 上游的 `tokensOf` 按空白/标点切词，对中文整句等于一个超长 token，`includes`
 * 自然全灭——「做个甲基化比对」「结构变异检测」这类没有任何空格的中文查询会一条都
 * 命中不了。这里不改正切词规则（那会连带改掉四个既有源的得分与排序），只在工具链
 * 这一源上补一层汉字 n-gram 子串匹配：命中取最长片段，3 字 60 分、4 字及以上 80 分。
 * 分值刻意低于 display 精确/前缀命中（100/70），避免「基因组」这类通用词把
 * HOMER 顶到 Cell Ranger 之上；它只是让人能搜到，不争夺排序。
 *
 * 最短 3 字是关键——2 字（"数据""分析""文件"）会让几乎所有资产都命中。
 */
function scoreCjkAgainst(token: string, texts: string[]): { hit: string; score: number } | null {
  let bestHit = "";
  for (const run of cjkRuns(token)) {
    const maxLen = Math.min(CJK_MAX_GRAM, run.length);
    for (let len = maxLen; len >= CJK_MIN_GRAM; len -= 1) {
      for (let i = 0; i + len <= run.length; i += 1) {
        const gram = run.slice(i, i + len);
        if (gram.length <= bestHit.length) continue;
        const normGram = norm(gram);
        if (texts.some((text) => norm(text).includes(normGram))) bestHit = gram;
      }
      if (bestHit.length >= len) break; // 已找到该 token 下最长的可用片段
    }
  }
  if (!bestHit) return null;
  return { hit: bestHit, score: bestHit.length >= 4 ? 80 : 60 };
}

/** 工具链单条资产的打分：拉丁 token 走通用 `scoreAgainst`，中文补 n-gram 子串。 */
function scoreToolchainAsset(
  tokens: string[],
  texts: string[],
): { matchedTokens: string[]; score: number } {
  const base = scoreAgainst(tokens, texts);
  const matchedTokens = [...base.matchedTokens];
  let score = base.score;
  for (const token of tokens) {
    if (base.matchedTokens.includes(token)) continue;
    const cjk = scoreCjkAgainst(token, texts);
    if (!cjk) continue;
    matchedTokens.push(cjk.hit);
    score += cjk.score;
  }
  return { matchedTokens, score };
}

/** 把查询拆成规范化 token（小写、去空白/下划线/连字符）。 */
function tokensOf(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[\s,_./\\-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

function norm(text: string): string {
  return text.toLowerCase();
}

/** 对一列「可检索文本」做 token 打分。 */
function scoreAgainst(tokens: string[], texts: string[]): { matchedTokens: string[]; score: number } {
  const matchedTokens: string[] = [];
  let score = 0;
  for (const token of tokens) {
    let best = 0;
    for (const text of texts) {
      const t = norm(text);
      if (!t) continue;
      if (t === token) best = Math.max(best, 100);
      else if (t.startsWith(token) || t.endsWith(token)) best = Math.max(best, 70);
      else if (t.includes(token)) best = Math.max(best, 40);
    }
    if (best > 0) {
      matchedTokens.push(token);
      score += best;
    }
  }
  return { matchedTokens, score };
}

function topHits(hits: ResourceHit[], limit: number): ResourceHit[] {
  return hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, limit);
}

const DEFAULT_LIMIT = 8;

/**
 * 分源检索四类资源。空查询返回各源的空列表（不返回全量，避免噪音）。
 *
 * `env` 用于解析 `BIOMNI_COMMERCIAL_MODE`，**软件库与数据湖两侧都受它控制**
 * （软件 113/111、数据湖 81/45）；生产调用不传即用 `process.env`，测试可显式注入。
 * 两侧必须用同一个 `env`，否则会出现「软件已过滤、数据湖没过滤」的分裂目录。
 */
export function retrieveResources(
  query: string,
  options?: { limit?: number; env?: NodeJS.ProcessEnv },
): ResourceRetrieval {
  const tokens = tokensOf(query);
  const limit = Math.max(1, Math.min(options?.limit ?? DEFAULT_LIMIT, 50));
  if (tokens.length === 0)
    return { query, tools: [], dataLake: [], software: [], knowHow: [], toolchain: [] };

  // tools：module.name + 参数名
  const tools: ResourceHit[] = [];
  for (const t of toolEntries()) {
    const paramNames = [...(t.required ?? []), ...(t.optional ?? [])].map((p) => p.name);
    const { matchedTokens, score } = scoreAgainst(tokens, [t.name, t.module, `${t.module}.${t.name}`, ...paramNames]);
    if (score === 0) continue;
    tools.push({
      id: `${t.module}.${t.name}`,
      source: "tool",
      matchedTokens,
      score,
      summary: `[tool] ${t.module}.${t.name}${paramNames.length ? `（参数：${paramNames.join(", ")}）` : ""}`,
    });
  }

  // toolchain：chain_<slug> + display + requires + summary（26 条资产，来源见模块注释）
  const toolchain: ResourceHit[] = [];
  for (const asset of TOOLCHAIN_ASSETS) {
    const { matchedTokens, score } = scoreToolchainAsset(tokens, toolchainTexts(asset));
    if (score === 0) continue;
    toolchain.push({
      id: toolchainToolName(asset),
      source: "toolchain",
      matchedTokens,
      score,
      summary: toolchainSummary(asset, matchedTokens),
      ...(asset.upstreamTool ? { upstreamTool: asset.upstreamTool } : {}),
    });
  }

  // data_lake：id + description
  const dataLake: ResourceHit[] = [];
  for (const r of dataLakeEntries(options?.env)) {
    const { matchedTokens, score } = scoreAgainst(tokens, [r.id, r.description]);
    if (score === 0) continue;
    dataLake.push({
      id: r.id,
      source: "data_lake",
      matchedTokens,
      score,
      summary: `[data_lake] ${r.id}：${r.description}`,
    });
  }

  // software：id + type + description
  const software: ResourceHit[] = [];
  for (const s of softwareEntries(options?.env)) {
    const { matchedTokens, score } = scoreAgainst(tokens, [s.id, s.type, s.description]);
    if (score === 0) continue;
    software.push({
      id: s.id,
      source: "software",
      matchedTokens,
      score,
      summary: `[software:${s.type}] ${s.id}：${s.description}`,
    });
  }

  // know_how：id + title + shortDescription
  const knowHow: ResourceHit[] = [];
  for (const k of knowHowEntries()) {
    const { matchedTokens, score } = scoreAgainst(tokens, [k.id, k.title, k.shortDescription ?? ""]);
    if (score === 0) continue;
    knowHow.push({
      id: k.id,
      source: "know_how",
      matchedTokens,
      score,
      summary: `[know_how] ${k.title}${k.shortDescription ? `：${k.shortDescription}` : ""}${k.license ? `（${k.license}）` : ""}`,
    });
  }

  return {
    query,
    tools: topHits(tools, limit),
    dataLake: topHits(dataLake, limit),
    software: topHits(software, limit),
    knowHow: topHits(knowHow, limit),
    toolchain: topHits(toolchain, limit),
  };
}

/** 把检索结果渲染成给 agent 的「入口建议」文本（明确声明非强制）。 */
export function formatRetrievalAsSuggestions(result: ResourceRetrieval): string {
  const sections: string[] = [];
  const append = (label: string, hits: ResourceHit[]) => {
    if (!hits.length) return;
    sections.push(`**${label}**（入口建议，非强制）：\n${hits.map((h) => `- ${h.summary}`).join("\n")}`);
  };
  append("工具", result.tools);
  append("工具链（按名可调，如 chain_cell_ranger）", result.toolchain);
  append("数据湖", result.dataLake);
  append("软件", result.software);
  append("Know-how", result.knowHow);
  if (!sections.length) return "未检索到匹配资源（入口建议，非强制）。";
  return sections.join("\n\n");
}

/**
 * 分源资源规模摘要。
 *
 * 软件数随 `BIOMNI_COMMERCIAL_MODE` 变化（关 113 / 开 111），**数据湖数同样随它变化**
 * （关 81 / 开 45：上游 76→41，平台补充 5→4）。两个数字必须来自同一个 `env`，否则会
 * 出现「数据湖 81 + 软件 111」这种自相矛盾的摘要 —— 数据湖那侧漏传 env 时就是这个症状。
 * 工具链 26 条与开关无关。
 */
export function resourceIndexSummary(env: NodeJS.ProcessEnv = process.env): string {
  return (
    `资源索引：工具 ${toolEntries().length}、数据湖 ${dataLakeEntries(env).length}、` +
    `软件 ${softwareEntries(env).length}、know-how ${knowHowEntries().length}、` +
    `工具链 ${TOOLCHAIN_ASSETS.length}`
  );
}
