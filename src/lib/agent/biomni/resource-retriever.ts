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
 */

import inventoryJson from "../../../../data/biomni-tools/inventory.json";
import { BIOMNI_DATA_LAKE_CATALOG } from "./data-lake";
import softwareJson from "../../../../data/biomni-retrieval/software.json";
import knowHowJson from "../../../../data/biomni-retrieval/know-how.json";

export type ResourceSource = "tool" | "data_lake" | "software" | "know_how";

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
}

export interface ResourceRetrieval {
  query: string;
  tools: ResourceHit[];
  dataLake: ResourceHit[];
  software: ResourceHit[];
  knowHow: ResourceHit[];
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
function dataLakeEntries(): DataLakeEntry[] {
  // 用工具侧同一份生效目录（含 BIOMNI_COMMERCIAL_MODE 过滤）：检索若推荐了被排除的
  // 数据集，模型据此去读会撞许可闸，等于把不可用资源当成可用资源介绍给用户。
  return BIOMNI_DATA_LAKE_CATALOG as unknown as DataLakeEntry[];
}
function softwareEntries(): SoftwareEntry[] {
  return (softwareJson as unknown as { resources: SoftwareEntry[] }).resources;
}
function knowHowEntries(): KnowHowEntry[] {
  return (knowHowJson as unknown as { resources: KnowHowEntry[] }).resources;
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
 */
export function retrieveResources(query: string, options?: { limit?: number }): ResourceRetrieval {
  const tokens = tokensOf(query);
  const limit = Math.max(1, Math.min(options?.limit ?? DEFAULT_LIMIT, 50));
  if (tokens.length === 0) return { query, tools: [], dataLake: [], software: [], knowHow: [] };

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

  // data_lake：id + description
  const dataLake: ResourceHit[] = [];
  for (const r of dataLakeEntries()) {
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
  for (const s of softwareEntries()) {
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
  append("数据湖", result.dataLake);
  append("软件", result.software);
  append("Know-how", result.knowHow);
  if (!sections.length) return "未检索到匹配资源（入口建议，非强制）。";
  return sections.join("\n\n");
}

/** 分源资源规模摘要。 */
export function resourceIndexSummary(): string {
  return (
    `资源索引：工具 ${toolEntries().length}、数据湖 ${dataLakeEntries().length}、` +
    `软件 ${softwareEntries().length}、know-how ${knowHowEntries().length}`
  );
}
