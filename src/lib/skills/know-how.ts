/**
 * Know-How 技能包：文件夹 + entrypoint + 状态机。
 *
 * 为什么需要这一层（`docs/biomni-parity/INV-09`）：上游商业版 `/v2/know-how/*`
 * 有 19 个端点，其中 `skills/{id}/files`（读目录）、`skills/{id}/files/{path}`
 * （读单文件）、`skills/{id}/entrypoint`（入口）、以及 13 个写面端点，共同说明
 * 技能是「**文件夹 + 入口 + 状态**」，不是一个扁平常量。我方 `public/skill-files/
 * <id>.json` 只有 `{_meta, files}`，能表达文件集合，但没有入口、没有状态、没有
 * 目录语义 —— 这是形态差异，不是字段缺失。
 *
 * 本模块是唯一的形态定义处：
 *
 * - `parseKnowHowDocument` 把**新旧两种**磁盘形态归一成同一个 `KnowHowDocument`。
 *   旧形态（`{_meta, files}` 且 files 的值可以是字符串）无损接受，`entrypoint`
 *   按 `inferEntrypoint` 推断，`status` 默认 `published`（官方目录本身就是公开的）。
 * - 新形态多出的字段全部**可选且向后兼容**：`files` 仍是
 *   `Record<相对路径, {chars, text}>` 对象，因此 A02 的
 *   `services/biomni-worker/kernel_skills.py`（只认 `document["files"]` 是对象、
 *   值取 `.text`）无需任何改动即可继续落盘 `./skills/<id>/`。
 * - 目录树是从 `files` 的路径前缀**算出来**的，不落第二份真值：`path` 里带 `/`
 *   就是文件夹，这与 INV-09 §4「folder 仍可用 path 前缀模拟，不必先做目录树」一致。
 * - 状态机只认三个字面值（`private` / `pending_publication` / `published`）。
 *   INV-09 E3-2 明确上游枚举取值未取到样本，这里按「最小可表达 13 个写面语义」
 *   收敛成三态；`unpublished` 不做独立态（`published --unpublish--> private`）。
 *
 * 所有函数都是纯函数（不读盘、不碰 DB），落盘交给 `know-how-store.ts`。
 */

export const KNOW_HOW_SCHEMA = "bioagent.know-how/v1";

export const KNOW_HOW_STATUSES = ["private", "pending_publication", "published"] as const;
export type KnowHowStatus = (typeof KNOW_HOW_STATUSES)[number];

export const ORG_VISIBILITIES = ["private", "org", "public"] as const;
export type OrgVisibility = (typeof ORG_VISIBILITIES)[number];

export interface KnowHowFile {
  /** 必须等于 `text` 的 UTF-16 长度，旧形态的 `chars` 就是这个口径。 */
  chars: number;
  text: string;
}

export interface KnowHowMeta {
  skill: string;
  bytes: number;
  files: number;
  skipped: string[];
  [key: string]: unknown;
}

export interface KnowHowDocument {
  id: string;
  /** 包内相对路径，必须命中 `files` 的某个键。 */
  entrypoint: string;
  status: KnowHowStatus;
  files: Record<string, KnowHowFile>;
  owner: string;
  org_visibility: OrgVisibility;
  _meta: KnowHowMeta;
}

/** 列表端点返回的摘要：不带文件正文，体积可控。 */
export interface KnowHowSummary {
  id: string;
  entrypoint: string;
  status: KnowHowStatus;
  owner: string;
  org_visibility: OrgVisibility;
  files: number;
  bytes: number;
  language: string;
  /** `contract.json` 的 gates 条数；无契约时为 0。 */
  gates: number;
}

export type KnowHowParseFailureReason =
  | "package_not_object"
  | "package_files_missing"
  | "package_id_invalid"
  | "status_invalid"
  | "entrypoint_missing"
  | "file_text_invalid";

export interface KnowHowParseFailure {
  ok: false;
  reason: KnowHowParseFailureReason;
  message: string;
}

export interface KnowHowParseSuccess {
  ok: true;
  document: KnowHowDocument;
  /** 归一过程中发生但不致命的偏差（推断入口、重算 chars、丢弃非法路径…）。 */
  warnings: string[];
}

export type KnowHowParseResult = KnowHowParseSuccess | KnowHowParseFailure;

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_ID_CHARS = 128;
export const MAX_RELATIVE_CHARS = 512;

/* ------------------------------------------------------------------ paths */

/**
 * 包内相对路径的卫生检查。与 `kernel_skills._relative_parts` 保持同一条红线：
 * 绝对路径、`..`、NUL、`:`（Windows 盘符/ADS）一律拒绝，反斜杠归一成 `/`。
 * 返回归一后的路径，非法返回 `null`。
 */
export function normalizeRelativePath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (!raw || raw.includes("\u0000") || raw.length > MAX_RELATIVE_CHARS) return null;
  const slashed = raw.replace(/\\/g, "/");
  if (slashed.startsWith("/") || /^[A-Za-z]:/.test(slashed)) return null;
  const parts = slashed.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.length === 0) return null;
  if (parts.some((p) => p === ".." || p.includes(":"))) return null;
  return parts.join("/");
}

export function isValidSkillId(raw: unknown): raw is string {
  return typeof raw === "string" && raw.length > 0 && raw.length <= MAX_ID_CHARS && ID_RE.test(raw);
}

export function isKnowHowStatus(raw: unknown): raw is KnowHowStatus {
  return KNOW_HOW_STATUSES.includes(raw as KnowHowStatus);
}

/* --------------------------------------------------------------- entrypoint */

const ENTRYPOINT_EXACT = ["SKILL.md", "README.md", "skill.md", "index.md"];

function scriptCandidates(files: Record<string, KnowHowFile>): string[] {
  return Object.keys(files)
    .filter((p) => /\.(?:R|r|py|sh|nf|pl|jl)$/.test(p))
    .sort();
}

/**
 * 推断入口。优先级刻意写成「人读的说明 → 明确的主脚本 → 流水线头 → 兜底」，
 * 因为上游这 98 个包里有相当一部分是**分步脚本**（`00_route.R` → `01_ingest_qc.R`
 * → …），没有单一 `main`；对这类包，`00_`/`01_` 就是事实上的入口。
 *
 * 返回 `null` 表示包里没有任何可执行体（只有文档），调用方据此报
 * `entrypoint_missing`。
 */
export function inferEntrypoint(
  files: Record<string, KnowHowFile>,
  id?: string,
): string | null {
  const keys = Object.keys(files);
  if (keys.length === 0) return null;
  for (const name of ENTRYPOINT_EXACT) {
    if (keys.includes(name)) return name;
  }
  const scripts = scriptCandidates(files);
  if (scripts.length === 0) {
    // 没有脚本但有 md：用字典序第一个 md 当入口，至少让「读入口」有个落点。
    const docs = keys.filter((p) => /\.md$/i.test(p)).sort();
    return docs[0] ?? keys.sort()[0] ?? null;
  }
  const patterns: RegExp[] = [
    /^scripts\/main\.(?:R|r|py|sh)$/,
    /^scripts\/run[_-][^/]*\.(?:R|r|py|sh)$/,
    /^scripts\/run\.(?:R|r|py|sh)$/,
    /^scripts\/basic_workflow\.(?:R|r|py)$/,
    /^scripts\/0*\d*[_-]?(?:workflow|pipeline|main)[^/]*\.(?:R|r|py)$/,
  ];
  for (const re of patterns) {
    const hit = scripts.find((p) => re.test(p));
    if (hit) return hit;
  }
  const numbered = scripts
    .filter((p) => /\/?0\d[_-]/.test(p) || /\/01[_-]/.test(p))
    .sort();
  if (numbered.length) return numbered[0];
  if (id) {
    const own = scripts.find((p) => p.toLowerCase().includes(id.toLowerCase()));
    if (own) return own;
  }
  return scripts[0];
}

/** 入口的语言标签，供列表展示与「能不能直接跑」的判断。 */
export function entrypointLanguage(entrypoint: string): string {
  const ext = entrypoint.slice(entrypoint.lastIndexOf(".") + 1).toLowerCase();
  if (ext === "r") return "R";
  if (ext === "py") return "python";
  if (ext === "sh") return "bash";
  if (ext === "nf") return "nextflow";
  if (ext === "md") return "markdown";
  if (ext === "pl") return "perl";
  if (ext === "jl") return "julia";
  return ext || "unknown";
}

/* ------------------------------------------------------------------ parse */

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

function coerceFileValue(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const text = (value as { text?: unknown }).text;
    if (typeof text === "string") return text;
  }
  return null;
}

function normalizeMeta(raw: unknown, id: string, files: Record<string, KnowHowFile>): KnowHowMeta {
  const source = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const skipped = Array.isArray(source.skipped)
    ? source.skipped.filter((s): s is string => typeof s === "string")
    : [];
  return {
    ...source,
    skill: typeof source.skill === "string" && source.skill ? source.skill : id,
    bytes: Object.values(files).reduce((sum, f) => sum + utf8Bytes(f.text), 0),
    files: Object.keys(files).length,
    skipped,
  };
}

/**
 * 把磁盘上的任意形态归一成 `KnowHowDocument`。
 *
 * 旧形态（今天全部 101 个文件）：
 *   `{_meta:{skill,bytes,files,skipped}, files:{path:{chars,text}}}`
 * 新形态：
 *   `{id, entrypoint, status, files, owner, org_visibility, _meta}`
 *
 * `opts.id` 是文件名（`<id>.json`），旧形态没有 `id` 字段时以它为准；
 * 两者都存在但不一致时保留文件里的 `id` 并给出 warning（便于发现改名残留）。
 */
export function parseKnowHowDocument(
  raw: unknown,
  opts: { id?: string; defaultStatus?: KnowHowStatus; defaultOwner?: string } = {},
): KnowHowParseResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "package_not_object", message: "技能包不是 JSON 对象" };
  }
  const record = raw as Record<string, unknown>;
  const warnings: string[] = [];

  const fileId = opts.id ?? "";
  const declaredId = typeof record.id === "string" ? record.id.trim() : "";
  const id = declaredId || fileId;
  if (!isValidSkillId(id)) {
    return { ok: false, reason: "package_id_invalid", message: `技能 id 非法：${JSON.stringify(id)}` };
  }
  if (declaredId && fileId && declaredId !== fileId) {
    warnings.push(`id_mismatch:文件名为 ${fileId}，包内声明 ${declaredId}`);
  }

  const rawFiles = record.files;
  if (!rawFiles || typeof rawFiles !== "object" || Array.isArray(rawFiles)) {
    return { ok: false, reason: "package_files_missing", message: "技能包缺少 files 对象" };
  }

  const files: Record<string, KnowHowFile> = {};
  for (const [rawPath, value] of Object.entries(rawFiles as Record<string, unknown>)) {
    const text = coerceFileValue(value);
    if (text === null) {
      return {
        ok: false,
        reason: "file_text_invalid",
        message: `文件 ${rawPath} 缺 text 字段`,
      };
    }
    const safe = normalizeRelativePath(rawPath);
    if (!safe) {
      warnings.push(`path_rejected:${rawPath}`);
      continue;
    }
    if (safe !== rawPath) warnings.push(`path_normalized:${rawPath}->${safe}`);
    const declaredChars = (value as { chars?: unknown })?.chars;
    if (typeof declaredChars === "number" && declaredChars !== text.length) {
      warnings.push(`chars_recomputed:${safe}`);
    }
    files[safe] = { chars: text.length, text };
  }
  if (Object.keys(files).length === 0) {
    return { ok: false, reason: "package_files_missing", message: "技能包 files 为空" };
  }

  const rawStatus = record.status;
  let status: KnowHowStatus;
  if (rawStatus === undefined || rawStatus === null || rawStatus === "") {
    status = opts.defaultStatus ?? "published";
  } else if (isKnowHowStatus(rawStatus)) {
    status = rawStatus;
  } else {
    return { ok: false, reason: "status_invalid", message: `status 非法：${JSON.stringify(rawStatus)}` };
  }

  const declaredEntrypoint = typeof record.entrypoint === "string" ? record.entrypoint.trim() : "";
  let entrypoint: string;
  if (declaredEntrypoint) {
    const safe = normalizeRelativePath(declaredEntrypoint);
    if (!safe || !(safe in files)) {
      return {
        ok: false,
        reason: "entrypoint_missing",
        message: `entrypoint ${declaredEntrypoint} 不在 files 中`,
      };
    }
    entrypoint = safe;
  } else {
    const inferred = inferEntrypoint(files, id);
    if (!inferred) {
      return { ok: false, reason: "entrypoint_missing", message: "无法推断入口（包内无可执行体）" };
    }
    entrypoint = inferred;
    warnings.push(`entrypoint_inferred:${inferred}`);
  }

  const owner = typeof record.owner === "string" ? record.owner : (opts.defaultOwner ?? "");
  const orgVisibility = ORG_VISIBILITIES.includes(record.org_visibility as OrgVisibility)
    ? (record.org_visibility as OrgVisibility)
    : status === "published"
      ? "public"
      : "private";

  return {
    ok: true,
    document: {
      id,
      entrypoint,
      status,
      files,
      owner,
      org_visibility: orgVisibility,
      _meta: normalizeMeta(record._meta, id, files),
    },
    warnings,
  };
}

/** 新形态的落盘序列化：键序固定，`_meta` 收尾，chars/bytes 按当前正文重算。 */
export function serializeKnowHowDocument(doc: KnowHowDocument): Record<string, unknown> {
  const files: Record<string, KnowHowFile> = {};
  for (const key of Object.keys(doc.files).sort()) {
    const text = doc.files[key].text;
    files[key] = { chars: text.length, text };
  }
  return {
    id: doc.id,
    entrypoint: doc.entrypoint,
    status: doc.status,
    files,
    owner: doc.owner,
    org_visibility: doc.org_visibility,
    _meta: normalizeMeta(doc._meta, doc.id, files),
  };
}

export function summarize(doc: KnowHowDocument): KnowHowSummary {
  const contract = contractFromFiles(doc.files);
  return {
    id: doc.id,
    entrypoint: doc.entrypoint,
    status: doc.status,
    owner: doc.owner,
    org_visibility: doc.org_visibility,
    files: Object.keys(doc.files).length,
    bytes: Object.values(doc.files).reduce((sum, f) => sum + utf8Bytes(f.text), 0),
    language: entrypointLanguage(doc.entrypoint),
    gates: contract ? contract.gates.length : 0,
  };
}

/* ----------------------------------------------------------------- folder */

export interface KnowHowFolderEntry {
  name: string;
  /** 相对技能根的路径；根目录为空串。 */
  path: string;
  kind: "dir" | "file";
  chars?: number;
  bytes?: number;
  children?: KnowHowFolderEntry[];
}

/**
 * 读目录：`path` 参数为空时返回根，`path=scripts` 时返回 `scripts/` 的直接子项。
 * 目录节点是**算出来**的，`dir` 没有 chars。
 */
export function listFolder(
  files: Record<string, KnowHowFile>,
  path = "",
): KnowHowFolderEntry[] | null {
  const prefix = path.trim().replace(/^\/+|\/+$/g, "");
  if (prefix) {
    const safe = normalizeRelativePath(prefix);
    if (!safe) return null;
    const exists = Object.keys(files).some((p) => p === safe || p.startsWith(`${safe}/`));
    if (!exists) return null;
    return childrenUnder(files, safe);
  }
  return childrenUnder(files, "");
}

function childrenUnder(files: Record<string, KnowHowFile>, prefix: string): KnowHowFolderEntry[] {
  const head = prefix ? `${prefix}/` : "";
  const dirs = new Set<string>();
  const leaves: KnowHowFolderEntry[] = [];
  for (const [filePath, file] of Object.entries(files)) {
    if (!filePath.startsWith(head)) continue;
    const rest = filePath.slice(head.length);
    const slash = rest.indexOf("/");
    if (slash >= 0) {
      // 深层文件只把第一段目录暴露到本层，自己归子目录，不在父级重复出现。
      dirs.add(rest.slice(0, slash));
      continue;
    }
    leaves.push({
      name: rest,
      path: filePath,
      kind: "file",
      chars: file.chars,
      bytes: utf8Bytes(file.text),
    });
  }
  const dirNodes: KnowHowFolderEntry[] = [...dirs]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({
      name,
      path: head + name,
      kind: "dir",
      children: childrenUnder(files, head + name),
    }));
  leaves.sort((a, b) => a.name.localeCompare(b.name));
  return [...dirNodes, ...leaves];
}

/* ------------------------------------------------------------------ state */

export const KNOW_HOW_ACTIONS = [
  "request_publication",
  "cancel_publication_request",
  "request_republication",
  "unpublish",
  "make_private",
  "approve_publication",
] as const;
export type KnowHowAction = (typeof KNOW_HOW_ACTIONS)[number];

export type KnowHowTransition =
  | { ok: true; status: KnowHowStatus; changed: boolean }
  | { ok: false; reason: "invalid_transition"; message: string };

/**
 * `private ↔ pending_publication ↔ published`。
 *
 * 上游六个写端点映射：
 * - `request-publication` → `request_publication`（private → pending）
 * - `cancel-publication-request` → `cancel_publication_request`（pending → private）
 * - `request-republication` → `request_republication`（published → pending）
 * - `unpublish` → `unpublish`（published → private）
 * - `make-private` → `make_private`（pending/published → private）
 * - `status`（POST 显式赋值）→ `approve_publication`（pending → published，需审核钩子）
 *
 * 幂等：目标状态与当前相同时 `changed=false`，仍返回 ok（上游语义未知，这里选
 * 「不报错但如实标记未变更」，避免前端把重复点击当失败）。
 */
export function nextStatus(current: KnowHowStatus, action: KnowHowAction): KnowHowTransition {
  const fail = (message: string): KnowHowTransition => ({ ok: false, reason: "invalid_transition", message });
  switch (action) {
    case "request_publication":
      if (current === "published") return fail("已发布，请用 request-republication");
      if (current === "pending_publication") return { ok: true, status: current, changed: false };
      return { ok: true, status: "pending_publication", changed: true };
    case "cancel_publication_request":
      if (current !== "pending_publication") return fail("当前没有待审核的发布申请");
      return { ok: true, status: "private", changed: true };
    case "request_republication":
      if (current !== "published") return fail("只有已发布技能可以重新申请发布");
      return { ok: true, status: "pending_publication", changed: true };
    case "unpublish":
      if (current !== "published") return fail("只有已发布技能可以下架");
      return { ok: true, status: "private", changed: true };
    case "make_private":
      if (current === "private") return { ok: true, status: current, changed: false };
      return { ok: true, status: "private", changed: true };
    case "approve_publication":
      if (current !== "pending_publication") return fail("只有待审核技能可以发布");
      return { ok: true, status: "published", changed: true };
    default:
      return fail(`未知动作：${String(action)}`);
  }
}

/* --------------------------------------------------------------- contract */

export interface ContractColumn {
  name: string;
  type?: "number" | "string" | "date" | "boolean";
  required?: boolean;
  min?: number;
  max?: number;
}

export interface ContractInput {
  path: string;
  format?: string;
  required?: boolean;
  columns?: ContractColumn[];
  min_rows?: number;
  description?: string;
}

export interface ContractOutput {
  path: string;
  kind?: string;
  required?: boolean;
  description?: string;
}

export type GateOp = ">=" | "<=" | ">" | "<" | "==" | "!=" | "between";

export interface ContractGate {
  id: string;
  metric: string;
  op: GateOp;
  value: number | [number, number];
  why?: string;
  severity?: "block" | "warn";
}

export interface KnowHowContract {
  schema: string;
  id: string;
  entrypoint: string;
  language?: string;
  inputs: ContractInput[];
  outputs: ContractOutput[];
  gates: ContractGate[];
  methods?: string[];
  pipeline?: { steps: string[] };
  note?: string;
}

export const CONTRACT_SCHEMA = "bioagent.know-how-contract/v1";
export const CONTRACT_FILENAME = "contract.json";

/**
 * 从包里读 `contract.json`。解析失败一律当「没有契约」返回 `null`，由
 * `/apply-result-folder` 如实报 `contract_missing`，不把坏契约当通过。
 */
export function contractFromFiles(files: Record<string, KnowHowFile>): KnowHowContract | null {
  const entry = files[CONTRACT_FILENAME];
  if (!entry) return null;
  try {
    const raw = JSON.parse(entry.text) as Record<string, unknown>;
    if (!raw || typeof raw !== "object") return null;
    const inputs = Array.isArray(raw.inputs) ? (raw.inputs as ContractInput[]) : [];
    const outputs = Array.isArray(raw.outputs) ? (raw.outputs as ContractOutput[]) : [];
    const gates = Array.isArray(raw.gates) ? (raw.gates as ContractGate[]) : [];
    return {
      schema: typeof raw.schema === "string" ? raw.schema : CONTRACT_SCHEMA,
      id: typeof raw.id === "string" ? raw.id : "",
      entrypoint: typeof raw.entrypoint === "string" ? raw.entrypoint : "",
      language: typeof raw.language === "string" ? raw.language : undefined,
      inputs: inputs.filter((i) => i && typeof i.path === "string"),
      outputs: outputs.filter((o) => o && typeof o.path === "string"),
      gates: gates.filter(
        (g) => g && typeof g.id === "string" && typeof g.metric === "string" && typeof g.op === "string",
      ),
      methods: Array.isArray(raw.methods) ? raw.methods.filter((m): m is string => typeof m === "string") : undefined,
      pipeline:
        raw.pipeline && typeof raw.pipeline === "object" && Array.isArray((raw.pipeline as { steps?: unknown }).steps)
          ? { steps: ((raw.pipeline as { steps: unknown[] }).steps).filter((s): s is string => typeof s === "string") }
          : undefined,
      note: typeof raw.note === "string" ? raw.note : undefined,
    };
  } catch {
    return null;
  }
}

export interface GateResult {
  id: string;
  metric: string;
  op: GateOp;
  expected: number | [number, number];
  actual: number | null;
  ok: boolean;
  severity: "block" | "warn";
  why: string;
}

function compare(actual: number, op: GateOp, expected: number | [number, number]): boolean {
  if (op === "between") {
    if (!Array.isArray(expected)) return false;
    const [lo, hi] = expected;
    return actual >= Math.min(lo, hi) && actual <= Math.max(lo, hi);
  }
  if (Array.isArray(expected)) return false;
  switch (op) {
    case ">=":
      return actual >= expected;
    case "<=":
      return actual <= expected;
    case ">":
      return actual > expected;
    case "<":
      return actual < expected;
    case "==":
      return actual === expected;
    case "!=":
      return actual !== expected;
    default:
      return false;
  }
}

/**
 * 逐条求值门控。`metrics` 缺某个指标时 `actual=null`、`ok=false` —— 缺证据等于
 * 不通过（与 A1 验收里「缺 KEGG 表必须显式 NOT_AVAILABLE，不能静默空表」同一条
 * 纪律）。`severity=warn` 的门只记录不阻断。
 */
export function evaluateGates(
  gates: readonly ContractGate[],
  metrics: Record<string, unknown>,
): GateResult[] {
  return gates.map((gate) => {
    const raw = metrics[gate.metric];
    const actual = typeof raw === "number" && Number.isFinite(raw) ? raw : null;
    return {
      id: gate.id,
      metric: gate.metric,
      op: gate.op,
      expected: gate.value,
      actual,
      ok: actual === null ? false : compare(actual, gate.op, gate.value),
      severity: gate.severity === "warn" ? "warn" : "block",
      why: gate.why ?? "",
    };
  });
}

export interface ResultFolderReport {
  skillId: string;
  entrypoint: string;
  /** 结果文件夹里实际出现的相对路径。 */
  present: string[];
  missing: string[];
  gates: GateResult[];
  /** 有 block 级门失败时为 false。 */
  ok: boolean;
  contract: boolean;
  methods: string[];
}

/**
 * 技能 × 结果文件夹：核对契约声明的交付物是否齐全、门控是否通过。
 * 不做文件搬运（上游 `apply-result-folder` 的语义未取到样本，INV-09 E3-1），
 * 只出可审计的判定，把「应用」留给调用方决定。
 */
export function applyResultFolder(
  doc: KnowHowDocument,
  presentPaths: readonly string[],
  metrics: Record<string, unknown> = {},
): ResultFolderReport {
  const contract = contractFromFiles(doc.files);
  const present = [...new Set(presentPaths.map((p) => normalizeRelativePath(p)).filter((p): p is string => !!p))].sort();
  if (!contract) {
    return {
      skillId: doc.id,
      entrypoint: doc.entrypoint,
      present,
      missing: [],
      gates: [],
      ok: false,
      contract: false,
      methods: [],
    };
  }
  const missing = contract.outputs
    .filter((out) => out.required !== false)
    .map((out) => normalizeRelativePath(out.path))
    .filter((p): p is string => !!p && !present.includes(p));
  const gates = evaluateGates(contract.gates, metrics);
  return {
    skillId: doc.id,
    entrypoint: doc.entrypoint,
    present,
    missing,
    gates,
    ok: missing.length === 0 && gates.every((g) => g.ok || g.severity === "warn"),
    contract: true,
    methods: contract.methods ?? [],
  };
}
