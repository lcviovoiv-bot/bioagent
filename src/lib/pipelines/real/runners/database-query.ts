import { ncbiContactEmail } from "@/lib/bio-databases";
import { refuseBlockedMethod } from "@/lib/pipelines/real/methods";
import { headerIndex, parseTable, requireInput, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner } from "@/lib/pipelines/real/types";

const ALLOWED_HOSTS = new Set(["rest.uniprot.org", "eutils.ncbi.nlm.nih.gov"]);
const SOURCES = new Set(["uniprot", "geo", "clinvar"]);

const BLOCKED: Record<string, string> = {
  kegg: "KEGG 不在白名单。",
  pdb: "PDB 不在白名单。",
  alphafold: "AlphaFold 不在白名单。",
  string: "STRING 不在白名单。",
  ncbi: "除 GEO 与 ClinVar 的 esummary 外，不查询其他 NCBI 库。",
};

function normalizeSource(raw: string): string {
  const source = raw.trim().toLowerCase();
  if (source === "uniprotkb") return "uniprot";
  if (source === "gds" || source === "gse") return "geo";
  return source;
}

function assertId(id: string): string {
  const clean = id.trim();
  if (!/^[A-Za-z0-9._:-]{1,40}$/.test(clean)) {
    throw new RunnerUserError(`查询 id「${clean.slice(0, 48)}」含非法字符或为空。`);
  }
  return clean;
}

export function databaseQueryUrl(source: string, id: string): string {
  const clean = assertId(id);
  if (source === "uniprot") return `https://rest.uniprot.org/uniprotkb/${encodeURIComponent(clean)}.json`;
  if (source === "geo") {
    return `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=gds&id=${encodeURIComponent(clean)}&retmode=json&tool=biogenius&email=${encodeURIComponent(ncbiContactEmail())}`;
  }
  if (source === "clinvar") {
    return `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=clinvar&id=${encodeURIComponent(clean)}&retmode=json&tool=biogenius&email=${encodeURIComponent(ncbiContactEmail())}`;
  }
  throw new RunnerUserError(`${source} 不在白名单。只查询 UniProt、GEO、ClinVar。`);
}

function hostOf(url: string): string {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    throw new RunnerUserError("查询 URL 无法解析。");
  }
  if (!ALLOWED_HOSTS.has(host)) throw new RunnerUserError(`主机 ${host} 不在白名单。`);
  return host;
}

type Hit = { source: string; id: string; accession: string; title: string; organism: string };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function parseDatabasePayload(source: string, id: string, body: string): Hit {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new RunnerUserError(`${source} ${id} 的响应不是 JSON，不写入占位记录。`);
  }
  const root = asRecord(payload);
  if (!root) throw new RunnerUserError(`${source} ${id} 的响应为空，不写入占位记录。`);
  if (source === "uniprot") {
    const accession = textOf(root.primaryAccession);
    const protein = asRecord(root.proteinDescription);
    const recommended = asRecord(protein?.recommendedName);
    const full = asRecord(recommended?.fullName);
    const submitted = Array.isArray(protein?.submissionNames) ? asRecord(protein.submissionNames[0]) : null;
    const submittedFull = asRecord(submitted?.fullName);
    const title = textOf(full?.value) || textOf(submittedFull?.value) || textOf(root.uniProtkbId);
    const organism = textOf(asRecord(root.organism)?.scientificName);
    if (!accession || !title) throw new RunnerUserError(`UniProt ${id} 的响应里没有 accession 或蛋白名。`);
    return { source, id, accession, title, organism };
  }
  const result = asRecord(root.result);
  const error = textOf(root.error) || textOf(result?.error);
  if (error) throw new RunnerUserError(`${source} ${id} 返回错误：${error.slice(0, 180)}`);
  const record = result ? asRecord(result[id]) : null;
  if (!record) throw new RunnerUserError(`${source} ${id} 的 esummary 里没有这条记录。`);
  const title = textOf(record.title) || textOf(record.variation_name) || textOf(record.obj_type);
  const accession = textOf(record.accession) || textOf(record.acc) || id;
  if (!title) throw new RunnerUserError(`${source} ${id} 的记录没有标题，不写入占位行。`);
  return { source, id, accession, title, organism: textOf(record.organism) };
}

async function fetchWhitelisted(url: string, timeoutMs: number): Promise<{ status: number; body: string }> {
  hostOf(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "manual",
      headers: { Accept: "application/json", "User-Agent": "biogenius-database-query/1" },
    });
    const body = await response.text();
    return { status: response.status, body };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new RunnerUserError(`查询超时（${timeoutMs} ms），不写入占位记录。`);
    }
    throw new RunnerUserError(`查询失败：${error instanceof Error ? error.message : String(error)}。不写入占位记录。`);
  } finally {
    clearTimeout(timer);
  }
}

export const databaseQueryRunner: RealRunner = {
  pipelineId: "database-query-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "白名单 UniProt / GEO / ClinVar 查询" }],
  demoFiles: [{ src: "data/demo/skus/database-query-v1/query.tsv", dest: "query.tsv" }],
  async run(ctx) {
    refuseBlockedMethod(ctx.params, BLOCKED, SOURCES);
    const query = requireInput(
      ctx.inputs,
      ["query.tsv", "queries.tsv"],
      "数据库查询需要 query.tsv（source、id）。只接受 uniprot、geo、clinvar。",
    );
    const table = parseTable(query.text);
    const sourceI = headerIndex(table.header, ["source", "db", "database"]);
    const idI = headerIndex(table.header, ["id", "accession", "uid"]);
    if (sourceI < 0 || idI < 0) throw new RunnerUserError("query.tsv 需要 source 与 id 列。");
    if (!table.rows.length) throw new RunnerUserError("query.tsv 没有查询行。");
    if (table.rows.length > 20) throw new RunnerUserError(`一次最多查询 20 条，当前 ${table.rows.length} 条。`);
    const timeoutMs = Math.min(15_000, Math.max(200, Number(ctx.params.timeoutMs) || 8_000));
    const hits = [];
    for (const row of table.rows) {
      const source = normalizeSource(row[sourceI] || "");
      if (!SOURCES.has(source)) {
        throw new RunnerUserError(`${row[sourceI] || "空来源"} 不在白名单。只查询 UniProt、GEO、ClinVar。`);
      }
      const id = assertId(row[idI] || "");
      const url = databaseQueryUrl(source, id);
      ctx.log(`[database] ${source} ${id}`);
      const response = await fetchWhitelisted(url, timeoutMs);
      if (response.status >= 300 && response.status < 400) {
        throw new RunnerUserError(`${source} ${id} 返回 HTTP ${response.status} 重定向，已拒绝跟随。`);
      }
      if (response.status >= 400) {
        throw new RunnerUserError(`${source} ${id} 返回 HTTP ${response.status}，不写入占位记录。`);
      }
      hits.push(parseDatabasePayload(source, id, response.body));
    }
    return {
      logs: [],
      summary: `取回 ${hits.length} 条公开记录：${hits.map((hit) => `${hit.source}:${hit.accession}`).join("、")}。`,
      method: "只请求 rest.uniprot.org 与 eutils.ncbi.nlm.nih.gov 上的 UniProt、GEO、ClinVar。不跟随重定向。",
      limitations: "KEGG、PDB 和其他库直接拒绝。超时、HTTP 4xx/5xx 或响应缺字段时整次失败，不补占位行。GEO / ClinVar 使用数字 UID 的 esummary。",
      outputs: [
        {
          id: "database.hits",
          filename: "hits.tsv",
          kind: "table",
          contents: tsv(
            ["source", "id", "accession", "title", "organism"],
            hits.map((hit) => [hit.source, hit.id, hit.accession, hit.title, hit.organism]),
          ),
        },
      ],
    };
  },
};
