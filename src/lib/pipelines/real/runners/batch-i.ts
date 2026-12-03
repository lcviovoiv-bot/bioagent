import { externalDbsEnabled } from "@/lib/bio-databases";
import { externalDepsOfSku, hasLlmApiKeyConfigured } from "@/lib/pipelines/external-deps";
import { isServerRealRunner } from "@/lib/pipelines/real/ids";
import { scAnnotationRunner } from "@/lib/pipelines/real/runners/single-cell";
import { headerIndex, parseTable, requireInput, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner, type RunnerContext, type RunnerOutput } from "@/lib/pipelines/real/types";

const PDB_HOST = "data.rcsb.org";
const AF_HOST = "alphafold.ebi.ac.uk";
const FDA_HOST = "api.fda.gov";

const STRUCTURE_HOSTS = new Set([PDB_HOST, AF_HOST]);
const PHARMACOLOGY_HOSTS = new Set([FDA_HOST]);

export type PublicResponse = { status: number; body: string };
export type PublicFetch = (url: string, timeoutMs: number) => Promise<PublicResponse>;

function cleanCell(value: string, max = 300): string {
  return value.replace(/[\t\r\n]+/g, " ").trim().slice(0, max);
}

function requested(params: Record<string, unknown>): string {
  return `${params.method ?? ""} ${params.tool ?? ""} ${params.mode ?? ""} ${params.backend ?? ""} ${params.model ?? ""}`.toLowerCase();
}

function assertId(id: string, pattern: RegExp, label: string): string {
  const clean = id.trim();
  if (!pattern.test(clean)) throw new RunnerUserError(`${label}「${clean.slice(0, 48)}」不合法。不写入占位行。`);
  return clean;
}

export function requestsCellAgentModel(params: Record<string, unknown>): boolean {
  return /llm|cellagent|openai|deepseek|api[_ -]?key|gpt-|claude|语言模型|大模型/.test(requested(params));
}

export function requestsDocking(params: Record<string, unknown>): boolean {
  return /vina|diffdock|autodock|dock|glide|smina|gnina|autosite|口袋/.test(requested(params));
}

export function requestsBinderDesign(params: Record<string, unknown>): boolean {
  return /opengerminal|open-germinal|rfantibody|freebindcraft|boltzgen|nanobody[_ -]?design|binder[_ -]?design|抗体设计|纳米抗体设计/.test(
    requested(params),
  );
}

export function requestsLocalAdmetModel(params: Record<string, unknown>): boolean {
  return /admet|local[_ -]?model|chemprop|deepchem|herg|cyp.?pred|本地模型/.test(requested(params));
}

export function structureQueryUrl(source: string, id: string): string {
  if (source === "pdb") {
    const pdb = assertId(id.toUpperCase(), /^[0-9][A-Z0-9]{3}$/, "PDB id");
    return `https://${PDB_HOST}/rest/v1/core/entry/${encodeURIComponent(pdb)}`;
  }
  if (source === "alphafold" || source === "af") {
    const accession = assertId(id.toUpperCase(), /^[A-Z0-9]{6,10}$/, "UniProt accession");
    return `https://${AF_HOST}/api/prediction/${encodeURIComponent(accession)}`;
  }
  throw new RunnerUserError(`${source || "空来源"} 不在结构查询白名单。只查询 pdb 与 alphafold。对接请求会失败。`);
}

export function pharmacologyQueryUrl(source: string, id: string): string {
  if (source === "fda") {
    const name = assertId(id, /^[A-Za-z0-9][A-Za-z0-9 .+-]{0,63}$/, "FDA 药物名");
    const query = new URLSearchParams({
      search: `patient.drug.medicinalproduct:"${name}"`,
      count: "patient.reaction.reactionmeddrapt.exact",
      limit: "5",
    });
    return `https://${FDA_HOST}/drug/event.json?${query.toString()}`;
  }
  if (source === "ddi") {
    const name = assertId(id, /^[A-Za-z0-9][A-Za-z0-9 .+-]{0,63}$/, "DDI 药物名");
    const query = new URLSearchParams({
      search: `openfda.generic_name:"${name}"`,
      limit: "1",
    });
    return `https://${FDA_HOST}/drug/label.json?${query.toString()}`;
  }
  throw new RunnerUserError(`${source || "空来源"} 不在药物查询白名单。只查询 fda 与 ddi。本地 ADMET 模型请求会失败。`);
}

function hostOf(url: string, allowed: Set<string>): string {
  let host = "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") throw new Error("protocol");
    host = parsed.hostname;
  } catch {
    throw new RunnerUserError("查询 URL 无法解析，或不是 https。");
  }
  if (!allowed.has(host)) throw new RunnerUserError(`主机 ${host} 不在白名单。`);
  return host;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export type PublicHit = { source: string; id: string; accession: string; title: string; detail: string };

export function parseStructurePayload(source: string, id: string, body: string): PublicHit {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new RunnerUserError(`${source} ${id} 的响应不是 JSON，不写入占位结构。`);
  }
  if (source === "pdb") {
    const root = asRecord(payload);
    if (!root) throw new RunnerUserError(`PDB ${id} 的响应为空，不写入占位结构。`);
    const title = textOf(asRecord(root.struct)?.title);
    const method = textOf((Array.isArray(root.exptl) ? asRecord(root.exptl[0]) : null)?.method);
    const resolution = asRecord(root.rcsb_entry_info)?.resolution_combined;
    const res = Array.isArray(resolution) && Number.isFinite(Number(resolution[0])) ? `${resolution[0]} A` : "";
    if (!title) throw new RunnerUserError(`PDB ${id} 没有标题，不写入占位结构。`);
    return { source: "pdb", id: id.toUpperCase(), accession: id.toUpperCase(), title: cleanCell(title), detail: cleanCell([method, res].filter(Boolean).join("; ")) };
  }
  const rows = Array.isArray(payload) ? payload.map(asRecord).filter((row): row is Record<string, unknown> => Boolean(row)) : [];
  const first = rows[0];
  const accession = textOf(first?.uniprotAccession) || id.toUpperCase();
  const entry = textOf(first?.entryId) || textOf(first?.modelEntityId);
  const plddt = Number(first?.globalMetricValue);
  if (!first || !entry || !Number.isFinite(plddt)) {
    throw new RunnerUserError(`AlphaFold ${id} 没有预测条目或 pLDDT，不写入占位结构。`);
  }
  return {
    source: "alphafold",
    id: id.toUpperCase(),
    accession,
    title: entry,
    detail: `pLDDT ${plddt}`,
  };
}

export function parsePharmacologyPayload(source: string, id: string, body: string): PublicHit {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new RunnerUserError(`${source} ${id} 的响应不是 JSON，不写入占位药物记录。`);
  }
  const root = asRecord(payload);
  if (!root) throw new RunnerUserError(`${source} ${id} 的响应为空，不写入占位药物记录。`);
  if (textOf(root.error)) throw new RunnerUserError(`${source} ${id} 返回错误：${textOf(root.error).slice(0, 180)}`);
  if (source === "fda") {
    const results = Array.isArray(root.results) ? root.results.map(asRecord).filter((row): row is Record<string, unknown> => Boolean(row)) : [];
    const top = results.find((row) => textOf(row.term) && Number.isFinite(Number(row.count)));
    if (!top) throw new RunnerUserError(`openFDA 没有 ${id} 的不良事件计数，不写入占位反应。`);
    return {
      source: "fda",
      id,
      accession: id,
      title: cleanCell(textOf(top.term)),
      detail: `count ${Number(top.count)}`,
    };
  }
  const results = Array.isArray(root.results) ? root.results.map(asRecord).filter((row): row is Record<string, unknown> => Boolean(row)) : [];
  const text = results
    .flatMap((row) => (Array.isArray(row.drug_interactions) ? row.drug_interactions : []))
    .map(textOf)
    .find(Boolean);
  if (!text) throw new RunnerUserError(`openFDA 没有 ${id} 的标签相互作用，不写入占位 DDI。`);
  return {
    source: "ddi",
    id,
    accession: id,
    title: cleanCell(text, 240),
    detail: "openFDA label",
  };
}

export async function fetchWhitelisted(url: string, timeoutMs: number, allowed: Set<string>): Promise<PublicResponse> {
  hostOf(url, allowed);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "manual",
      headers: { Accept: "application/json", "User-Agent": "bioagent-batch-i/1" },
    });
    return { status: response.status, body: await response.text() };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new RunnerUserError(`查询超时（${timeoutMs} ms），不写入占位记录。`);
    }
    throw new RunnerUserError(`查询失败：${error instanceof Error ? error.message : String(error)}。不写入占位记录。`);
  } finally {
    clearTimeout(timer);
  }
}

function assertHttp(source: string, id: string, response: PublicResponse) {
  if (response.status >= 300 && response.status < 400) {
    throw new RunnerUserError(`${source} ${id} 返回 HTTP ${response.status} 重定向，已拒绝跟随。`);
  }
  if (response.status >= 400 || response.status < 200) {
    throw new RunnerUserError(`${source} ${id} 返回 HTTP ${response.status}，不写入占位记录。`);
  }
}

export async function collectPublicHits(
  rows: { source: string; id: string }[],
  urlFor: (source: string, id: string) => string,
  parse: (source: string, id: string, body: string) => PublicHit,
  fetchRow: PublicFetch,
  timeoutMs: number,
): Promise<PublicHit[]> {
  if (!rows.length) throw new RunnerUserError("没有查询行。不返回占位记录。");
  if (rows.length > 8) throw new RunnerUserError(`一次最多查询 8 条，当前 ${rows.length} 条。`);
  const hits: PublicHit[] = [];
  for (const row of rows) {
    const url = urlFor(row.source, row.id);
    const response = await fetchRow(url, timeoutMs);
    assertHttp(row.source, row.id, response);
    hits.push(parse(row.source, row.id, response.body));
  }
  return hits;
}

function readQueryRows(inputs: Map<string, string>, names: string[], hint: string): { source: string; id: string }[] {
  const query = requireInput(inputs, names, hint);
  const table = parseTable(query.text);
  const sourceI = headerIndex(table.header, ["source", "db", "database"]);
  const idI = headerIndex(table.header, ["id", "accession", "name", "rxcui"]);
  if (sourceI < 0 || idI < 0) throw new RunnerUserError("查询表需要 source 与 id 列。");
  return table.rows
    .map((row) => ({ source: (row[sourceI] || "").trim().toLowerCase(), id: (row[idI] || "").trim() }))
    .filter((row) => row.source || row.id);
}

function timeoutOf(params: Record<string, unknown>): number {
  return Math.min(15_000, Math.max(200, Number(params.timeoutMs) || 8_000));
}

function requireExternalDbs(kind: string) {
  if (!externalDbsEnabled()) {
    throw new RunnerUserError(`${kind}需要出站访问（BIOMNI_EXTERNAL_DBS=1）。网络未开启时作业失败，不返回占位记录。`);
  }
}

function hitsTable(hits: PublicHit[]): string {
  return tsv(
    ["source", "id", "accession", "title", "detail"],
    hits.map((hit) => [hit.source, hit.id, hit.accession, hit.title, hit.detail]),
  );
}

export const structureQueryRunner: RealRunner = {
  pipelineId: "structure-query-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "只读 PDB 与 AlphaFold 公开 API" }],
  demoFiles: [{ src: "data/demo/skus/structure-query-v1/query.tsv", dest: "query.tsv" }],
  async run(ctx) {
    if (requestsDocking(ctx.params)) {
      throw new RunnerUserError("没有对接引擎。Vina / DiffDock / AutoDock / GNINA / 口袋预测未安装在本地只读查询进程，请走 HPC GPU 工具（如 gnina），作业失败，不返回占位姿势。");
    }
    if (requestsBinderDesign(ctx.params)) {
      throw new RunnerUserError("结构查询不包含抗体/结合物设计引擎。OpenGerminal / RFAntibody / FreeBindCraft 需通过 HPC GPU 工具执行，不返回占位序列或结构。");
    }
    const rows = readQueryRows(ctx.inputs, ["query.tsv", "structures.tsv"], "结构查询需要 query.tsv（source、id）。只接受 pdb 与 alphafold。");
    if (rows.some((row) => /vina|diffdock|autodock|dock|glide|smina|gnina|autosite/.test(row.source))) {
      throw new RunnerUserError("查询来源是对接。没有对接引擎（Vina / DiffDock / GNINA 需走 HPC GPU），不返回占位姿势。");
    }
    if (rows.some((row) => /opengerminal|open-germinal|rfantibody|freebindcraft|boltzgen/.test(row.source))) {
      throw new RunnerUserError("查询来源是抗体/结合物设计。结构查询进程不运行 OpenGerminal，不返回占位序列或结构。");
    }
    requireExternalDbs("结构查询");
    const hits = await collectPublicHits(rows, structureQueryUrl, parseStructurePayload, (url, timeoutMs) => fetchWhitelisted(url, timeoutMs, STRUCTURE_HOSTS), timeoutOf(ctx.params));
    ctx.log(`[structure] hits=${hits.length}`);
    return {
      logs: [],
      summary: `取回 ${hits.length} 条公开结构记录：${hits.map((hit) => `${hit.source}:${hit.accession}`).join("、")}。`,
      method: "只请求 data.rcsb.org 的 PDB entry 与 alphafold.ebi.ac.uk 的 prediction API。不跟随重定向。",
      limitations: "不是分子对接或抗体设计。Vina、DiffDock、AutoDock、Glide、GNINA、OpenGerminal 和口袋预测不在本地查询进程执行，请求即失败。网络关闭、超时、重定向、HTTP 错误或响应缺字段时整次失败，不补占位结构。",
      outputs: [{ id: "structure.hits", filename: "structures.tsv", kind: "table", contents: hitsTable(hits) }],
    };
  },
};

export const pharmacologyAdmetRunner: RealRunner = {
  pipelineId: "pharmacology-admet-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "只读 openFDA 不良事件与标签相互作用" }],
  demoFiles: [{ src: "data/demo/skus/pharmacology-admet-v1/query.tsv", dest: "query.tsv" }],
  async run(ctx) {
    if (requestsLocalAdmetModel(ctx.params)) {
      throw new RunnerUserError("本地 ADMET 模型未安装。预测模式失败，不返回吸收、毒性或 hERG 占位值。");
    }
    const rows = readQueryRows(ctx.inputs, ["query.tsv", "drugs.tsv"], "药物查询需要 query.tsv（source、id）。只接受 fda 与 ddi。");
    if (rows.some((row) => /admet|model|chemprop|herg/.test(row.source))) {
      throw new RunnerUserError("查询来源是本地模型。模型未安装，不返回 ADMET 预测。");
    }
    requireExternalDbs("药物查询");
    const hits = await collectPublicHits(rows, pharmacologyQueryUrl, parsePharmacologyPayload, (url, timeoutMs) => fetchWhitelisted(url, timeoutMs, PHARMACOLOGY_HOSTS), timeoutOf(ctx.params));
    ctx.log(`[pharmacology] hits=${hits.length}`);
    return {
      logs: [],
      summary: `取回 ${hits.length} 条公开记录：${hits.map((hit) => `${hit.source}:${hit.accession}`).join("、")}。`,
      method: "openFDA drug/event 按药物名取不良事件计数；openFDA drug/label 按通用名取 drug_interactions 首段。各保留一条。",
      limitations: "不是 ADMET 模型，也不是 DrugBank 全库。本地模型、ChemProp、hERG 或 CYP 预测未安装时作业失败。网络关闭、超时、空结果或 HTTP 错误时不补占位值。RxNav interaction 当前返回 HTTP 404，不使用。DDI 只接受药物通用名。",
      outputs: [{ id: "pharmacology.hits", filename: "safety.tsv", kind: "table", contents: hitsTable(hits) }],
    };
  },
};

export function missingEdgeCredential(cred: string): string | null {
  const key = cred.trim().toLowerCase();
  if (!key || key === "none" || key === "offline") return null;
  if (key === "api_key" || key === "llm") {
    return hasLlmApiKeyConfigured() || process.env.CELLAGENT_API_KEY ? null : "缺少 API key（needs_env）";
  }
  if (key === "public_api") {
    return externalDbsEnabled() ? null : "出站未开启（BIOMNI_EXTERNAL_DBS，needs_env）";
  }
  if (key === "external_db") {
    return process.env.BIOMNI_EXTERNAL_DB_TOKEN ? null : "缺少外部库凭证（needs_env）";
  }
  if (key === "model_download" || key === "local_model" || key === "model") {
    return process.env.BIOMNI_LOCAL_MODEL_DIR ? null : "缺少本地模型（needs_env）";
  }
  if (key === "sandbox") return process.env.BIOMNI_SANDBOX === "1" ? null : "沙箱未开启（needs_env）";
  return `未知凭证 ${cred}（needs_env）`;
}

export function edgeCredentials(declared: string, sku: string): string[] {
  const fromSku = externalDepsOfSku(sku).filter((dep) => dep !== "none");
  const extra = declared.trim().toLowerCase();
  const declaredList = !extra || extra === "none" || extra === "offline" ? [] : [extra];
  return [...new Set([...fromSku, ...declaredList])];
}

export const scCellAgentRunner: RealRunner = {
  pipelineId: "sc-cellagent-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "转发已上线的 sc-annotation，不调用语言模型" }],
  demoFiles: [{ src: "data/demo/phase1/scrna_counts.tsv", dest: "counts.tsv" }],
  async run(ctx) {
    if (requestsCellAgentModel(ctx.params)) {
      throw new RunnerUserError("CellAgent 语言模型需要 API key，该路径未接通（needs_env）。不会调用大模型，不返回占位标签。本步骤只转发已上线的 sc-annotation。");
    }
    if (!isServerRealRunner(scAnnotationRunner.pipelineId)) {
      throw new RunnerUserError("sc-annotation-v1 不在已上线 runner 中。CellAgent 不会改用占位注释。");
    }
    const result = await scAnnotationRunner.run(ctx);
    const outputs: RunnerOutput[] = result.outputs.map((file) => ({
      ...file,
      id: `cellagent.${file.id}`,
      filename: `cellagent.${file.filename}`,
    }));
    outputs.push({
      id: "cellagent.workflow",
      filename: "workflow.tsv",
      kind: "table",
      contents: tsv(["step", "sku", "status"], [["1", "sc-annotation-v1", "ok"]]),
    });
    ctx.log("[cellagent] delegated=sc-annotation-v1");
    return {
      logs: [],
      summary: `CellAgent 只转发已上线的 sc-annotation。${result.summary}`,
      method: "薄编排：在同一份计数矩阵上调用 sc-annotation-v1 的离线 marker 打分。不请求语言模型，不读取 API key。",
      limitations: "请求 LLM、CellAgent API、OpenAI 或 DeepSeek 时作业失败（needs_env），不返回占位标签。不是 CellTypist、SingleR、Azimuth 或 scPred。大规模矩阵超过进程内上限时拒绝，应单独把 sc-annotation 提交到天河。",
      outputs,
    };
  },
};

type RouteEdge = { edge: string; sku: string; cred: string };

function readRoutes(ctx: RunnerContext): RouteEdge[] {
  const src = requireInput(ctx.inputs, ["routes.tsv", "route.tsv"], "工具总线需要 routes.tsv（edge、sku）。没有路由表时不返回占位编排。");
  const table = parseTable(src.text);
  const edgeI = headerIndex(table.header, ["edge", "name"]);
  const skuI = headerIndex(table.header, ["sku", "pipeline"]);
  const credI = headerIndex(table.header, ["cred", "credential", "needs"]);
  if (edgeI < 0 || skuI < 0) throw new RunnerUserError("routes.tsv 需要 edge 与 sku 列。");
  if (!table.rows.length) throw new RunnerUserError("routes.tsv 没有边。不返回空的成功编排。");
  if (table.rows.length > 8) throw new RunnerUserError(`一次最多 8 条边，当前 ${table.rows.length} 条。`);
  const seen = new Set<string>();
  return table.rows.map((row) => {
    const edge = (row[edgeI] || "").trim();
    const sku = (row[skuI] || "").trim();
    const cred = credI >= 0 ? (row[credI] || "").trim() : "none";
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(edge)) throw new RunnerUserError(`边名「${edge.slice(0, 40)}」不合法。`);
    if (seen.has(edge)) throw new RunnerUserError(`边 ${edge} 重复。`);
    seen.add(edge);
    if (!sku) throw new RunnerUserError(`边 ${edge} 没有 sku。`);
    return { edge, sku, cred };
  });
}

export const tooluniverseBusRunner: RealRunner = {
  pipelineId: "tooluniverse-bus-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "按路由表调用已注册的真实 SKU" }],
  demoFiles: [
    { src: "data/demo/skus/tooluniverse-bus-v1/routes.tsv", dest: "routes.tsv" },
    { src: "data/demo/phase1/scrna_counts.tsv", dest: "counts.tsv" },
  ],
  async run(ctx) {
    const routes = readRoutes(ctx);
    const { getRealRunner } = await import("@/lib/pipelines/real/registry");
    const outputs: RunnerOutput[] = [];
    const done: string[][] = [];
    for (const route of routes) {
      if (route.sku === "tooluniverse-bus-v1") {
        throw new RunnerUserError(`边 ${route.edge} 不能再调用工具总线。`);
      }
      const runner = getRealRunner(route.sku);
      if (!runner || !isServerRealRunner(route.sku)) {
        throw new RunnerUserError(`边 ${route.edge} 的 ${route.sku} 没有已注册的真实 runner。不改走占位分析。`);
      }
      for (const cred of edgeCredentials(route.cred, route.sku)) {
        const missing = missingEdgeCredential(cred);
        if (missing) {
          throw new RunnerUserError(`边 ${route.edge}（${route.sku}）失败：${missing}。不跳过该边，不写占位结果。`);
        }
      }
      const result = await runner.run(ctx);
      done.push([route.edge, route.sku, "ok"]);
      for (const file of result.outputs) {
        outputs.push({ ...file, id: `bus.${route.edge}.${file.id}`, filename: `${route.edge}.${file.filename}` });
      }
      ctx.log(`[tooluniverse] ${route.edge}=${route.sku}`);
    }
    outputs.push({
      id: "bus.routes",
      filename: "routes_result.tsv",
      kind: "table",
      contents: tsv(["edge", "sku", "status"], done),
    });
    return {
      logs: [],
      summary: `已完成 ${done.length} 条已注册边：${done.map((row) => `${row[0]}→${row[1]}`).join("、")}。`,
      method: "读取 routes.tsv，逐边调用当前进程里已注册的真实 runner。任一边未注册、缺凭证或子 runner 抛错，则整单失败。",
      limitations: "不是 Scanpy，也不是 ToolUniverse 远程工具目录。缺 API key、出站开关、外部库凭证或本地模型的边失败，不跳过。未注册的 SKU 不会改走占位分析。超过 8 条边或矩阵上限时拒绝。",
      outputs,
    };
  },
};
