/**
 * External biological database clients: Ensembl (REST + BioMart), TCGA (GDC),
 * and PubMed (NCBI E-utilities).
 *
 * Design constraints that shape this module:
 *
 * 1. **Cluster reality.** HPC compute nodes frequently have no outbound
 *    internet. Every call therefore fails soft: it returns a structured
 *    `{ ok: false, reason: "unavailable" }` result instead of throwing, so a
 *    missing database never breaks plan/step/answer generation.
 * 2. **Testability.** URL construction is separated from transport. The
 *    `build*Request` helpers are pure and covered by unit tests without network.
 * 3. **Provenance.** Every result carries the endpoint hit, which keeps agent
 *    answers auditable — a claim sourced from Ensembl says so explicitly.
 *
 * Enable outbound access with BIOGENIUS_EXTERNAL_DBS=1 (default off so that
 * offline deployments behave deterministically).
 */

const DEFAULT_TIMEOUT_MS = 15_000;

export function externalDbsEnabled(): boolean {
  return process.env.BIOGENIUS_EXTERNAL_DBS === "1";
}

export type DbResult<T> =
  | { ok: true; endpoint: string; data: T }
  | { ok: false; endpoint: string; reason: "disabled" | "timeout" | "unavailable" | "not_found" | "bad_request"; detail?: string };

/** Builders are pure and unit-tested; they never touch the network. */
export const ENSEMBL_REST = "https://rest.ensembl.org";
export const BIOMART_SERVICE = "https://www.ensembl.org/biomart/martservice";
export const GDC_API = "https://api.gdc.cancer.gov";
export const EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";

/** NCBI contact for E-utilities requests; deployments can override it. */
export function ncbiContactEmail(): string {
  return process.env.NCBI_EMAIL || "bioagent@mail.grokbot.com";
}

/** NCBI asks API users to identify themselves. */
function ncbiIdentity(): { email: string; tool: string } {
  return {
    email: ncbiContactEmail(),
    tool: process.env.NCBI_TOOL || "biogenius",
  };
}

export type EnsemblLookupRequest = {
  path: string;
  params: Record<string, string | number | undefined>;
  url: string;
};

export function buildEnsemblLookupRequest(
  endpoint: string,
  params: Record<string, string | number | undefined> = {},
): EnsemblLookupRequest {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  const qs = query.toString();
  return {
    path: endpoint,
    params,
    url: `${ENSEMBL_REST}${endpoint}${qs ? `?${qs}` : ""}`,
  };
}

/** BioMart is XML-over-GET; the query is a single `query` parameter. */
export function buildBioMartXml(attributes: string[], filters: Record<string, string> = {}, dataset = "hsapiens_gene_ensembl"): string {
  const filterXml = Object.entries(filters)
    .map(([name, value]) => `<Filter name="${escapeXml(name)}" value="${escapeXml(value)}"/>`)
    .join("");
  const attributeXml = attributes.map((name) => `<Attribute name="${escapeXml(name)}"/>`).join("");
  return `<!DOCTYPE Query><Query virtualSchemaName="default" formatter="TSV" header="0" uniqueRows="1" count="" datasetConfigVersion="0.6"><Dataset name="${escapeXml(dataset)}" interface="default">${filterXml}${attributeXml}</Dataset></Query>`;
}

export function buildBioMartRequest(xml: string): { url: string; xml: string } {
  return { url: `${BIOMART_SERVICE}?query=${encodeURIComponent(xml)}`, xml };
}

export type GdcEntity = "projects" | "cases" | "files" | "genes";

export function buildGdcRequest(
  entity: GdcEntity,
  opts: { size?: number; filters?: Record<string, unknown>; fields?: string[] } = {},
): { url: string } {
  const query = new URLSearchParams();
  query.set("size", String(Math.min(opts.size ?? 20, 1000)));
  query.set("format", "json");
  if (opts.fields?.length) query.set("fields", opts.fields.join(","));
  if (opts.filters && Object.keys(opts.filters).length) {
    query.set("filters", JSON.stringify(opts.filters));
  }
  return { url: `${GDC_API}/${entity}?${query.toString()}` };
}

/** E-utilities esearch: free text → PMID list. */
export function buildPubmedSearchRequest(opts: {
  term: string;
  retmax?: number;
  retstart?: number;
  mindate?: string;
  maxdate?: string;
}): { url: string } {
  const { email, tool } = ncbiIdentity();
  const query = new URLSearchParams({
    db: "pubmed",
    term: opts.term,
    retmode: "json",
    retmax: String(Math.min(opts.retmax ?? 20, 100)),
    retstart: String(opts.retstart ?? 0),
    tool,
    email,
  });
  if (opts.mindate) query.set("mindate", opts.mindate);
  if (opts.maxdate) query.set("maxdate", opts.maxdate);
  if (opts.mindate || opts.maxdate) query.set("datetype", "pdat");
  return { url: `${EUTILS}/esearch.fcgi?${query.toString()}` };
}

/** E-utilities efetch: PMIDs → abstracts. */
export function buildPubmedFetchRequest(pmids: string[]): { url: string } {
  const { email, tool } = ncbiIdentity();
  const query = new URLSearchParams({
    db: "pubmed",
    id: pmids.join(","),
    retmode: "xml",
    tool,
    email,
  });
  return { url: `${EUTILS}/efetch.fcgi?${query.toString()}` };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Single transport choke-point: timeouts and failures become data, not exceptions. */
export async function fetchJson<T>(url: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<DbResult<T>> {
  if (!externalDbsEnabled()) return { ok: false, endpoint: url, reason: "disabled" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    }).finally(() => clearTimeout(timer));
    if (res.status === 404) return { ok: false, endpoint: url, reason: "not_found" };
    if (!res.ok) return { ok: false, endpoint: url, reason: "bad_request", detail: `HTTP ${res.status}` };
    return { ok: true, endpoint: url, data: (await res.json()) as T };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return { ok: false, endpoint: url, reason: aborted ? "timeout" : "unavailable", detail: String(error) };
  }
}

export async function fetchText(url: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<DbResult<string>> {
  if (!externalDbsEnabled()) return { ok: false, endpoint: url, reason: "disabled" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal }).finally(() => clearTimeout(timer));
    if (res.status === 404) return { ok: false, endpoint: url, reason: "not_found" };
    if (!res.ok) return { ok: false, endpoint: url, reason: "bad_request", detail: `HTTP ${res.status}` };
    return { ok: true, endpoint: url, data: await res.text() };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return { ok: false, endpoint: url, reason: aborted ? "timeout" : "unavailable", detail: String(error) };
  }
}

/* ── High-level operations ────────────────────────────────────────────────── */

export type GeneRecord = {
  id?: string;
  display_name?: string;
  description?: string;
  biotype?: string;
  location?: string;
  [key: string]: unknown;
};

/** Resolve gene symbols / Ensembl IDs through the Ensembl REST lookup endpoint. */
export async function ensemblLookup(ids: string[], species = "homo_sapiens") {
  const idsCsv = ids.join(",");
  const request = buildEnsemblLookupRequest(`/lookup/id/${encodeURIComponent(idsCsv)}`, {
    species,
    expand: 0,
  });
  const res = await fetchJson<Record<string, GeneRecord>>(request.url);
  return res;
}

export async function ensemblBioMartQuery(attributes: string[], filters: Record<string, string> = {}, dataset?: string) {
  const { url } = buildBioMartRequest(buildBioMartXml(attributes, filters, dataset));
  const res = await fetchText(url, 30_000);
  if (!res.ok) return res;
  // BioMart returns TSV: first line is the attribute header.
  const lines = res.data.split("\n").filter((line) => line.trim().length > 0);
  const header = (lines.shift() || "").split("\t");
  const rows = lines.map((line) => {
    const cells = line.split("\t");
    return Object.fromEntries(header.map((key, index) => [key, cells[index] ?? ""]));
  });
  return { ok: true as const, endpoint: url, data: { header, rows } };
}

export async function tcgaQuery(entity: GdcEntity, opts: Parameters<typeof buildGdcRequest>[1] = {}) {
  const { url } = buildGdcRequest(entity, opts);
  return fetchJson<unknown>(url, 30_000);
}

export type PubmedSearchResult = { count: number; pmids: string[] };

export async function pubmedSearch(term: string, retmax = 20): Promise<DbResult<PubmedSearchResult>> {
  const { url } = buildPubmedSearchRequest({ term, retmax });
  const res = await fetchJson<{ esearchresult?: { count?: string; idlist?: string[] } }>(url);
  if (!res.ok) return res;
  return {
    ok: true,
    endpoint: url,
    data: {
      count: Number(res.data.esearchresult?.count ?? 0),
      pmids: res.data.esearchresult?.idlist ?? [],
    },
  };
}

export type PubmedArticle = { pmid: string; title: string; abstract: string; journal?: string; year?: string };

/** Minimal XML scrape — avoids adding a parser dependency for one endpoint. */
export function parsePubmedXml(xml: string): PubmedArticle[] {
  const articles: PubmedArticle[] = [];
  for (const block of xml.split("<PubmedArticle>").slice(1)) {
    const pmid = /<PMID[^>]*>(\d+)<\/PMID>/.exec(block)?.[1] ?? "";
    const title = /<ArticleTitle>([\s\S]*?)<\/ArticleTitle>/.exec(block)?.[1]?.replace(/\s+/g, " ").trim() ?? "";
    const journal = /<Title>([\s\S]*?)<\/Title>/.exec(block)?.[1]?.trim();
    const year = /<PubDate>[\s\S]*?<Year>(\d{4})<\/Year>/.exec(block)?.[1];
    const abstract = (block.match(/<AbstractText[^>]*>([\s\S]*?)<\/AbstractText>/g) ?? [])
      .map((fragment) => fragment.replace(/<[^>]+>/g, "").trim())
      .join(" ");
    articles.push({ pmid, title, abstract, journal, year });
  }
  return articles;
}

export async function pubmedFetch(pmids: string[]): Promise<DbResult<PubmedArticle[]>> {
  const { url } = buildPubmedFetchRequest(pmids);
  const res = await fetchText(url, 30_000);
  if (!res.ok) return res;
  return { ok: true, endpoint: url, data: parsePubmedXml(res.data) };
}

/** Tool descriptors so the agent layer can advertise these capabilities uniformly. */
export const BIO_DATABASE_TOOLS = [
  { name: "ensembl_lookup", description: "通过 Ensembl REST 解析基因/转录本 ID 与位置信息", writes: false },
  { name: "ensembl_biomart", description: "BioMart 批量属性查询（基因注释、同源基因、GO 等）", writes: false },
  { name: "tcga_gdc_query", description: "TCGA GDC API 查询 projects/cases/files/genes", writes: false },
  { name: "pubmed_search", description: "PubMed E-utilities esearch（关键词→PMID）", writes: false },
  { name: "pubmed_fetch", description: "PubMed E-utilities efetch（PMID→标题与摘要）", writes: false },
] as const;
