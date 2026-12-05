/**
 * Build the Biomni tool coverage matrix: inventory × registry × tests.
 *
 * The upstream static inventory (`data/biomni-tools/inventory.json`) records 224
 * tool schemas extracted by AST from the pinned `upstream/biomni` source. The
 * TypeScript registry (`src/lib/agent/biomni/registry.ts`) records which of
 * those upstream tools Biomni actually exposes — `native` re-implementations
 * and `routed` hand-offs to a heavy SKU. This script joins the two, plus test
 * coverage, into one per-tool matrix answering the A06 denominator question:
 * registered / discoverable / runnable / validated / blocked.
 *
 * It also does a static native-vs-Python parity check: for every registered
 * tool that also exists in the inventory, it compares the TypeScript parameter
 * schema against the upstream Python schema (required/optional). Differences
 * are reported as `paramParity` so each one can be explained as an intentional
 * simplification (native REST wrappers drop endpoint/verbose/prompt; routed
 * tools keep only the routing contract) or a genuine gap.
 *
 * Static source presence and test references are not execution evidence.
 * Native runtime executability remains unknown; routed tools only draft plans.
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ALL_BIOAGENT_TOOLS, PARAM_PARITY_SIMPLIFICATIONS } from "@/lib/agent/biomni/registry";

type InventoryParam = { name: string; type?: string | null; hasDefault?: boolean };
type InventoryTool = {
  module: string;
  name: string;
  required: InventoryParam[];
  optional: InventoryParam[];
  functionDefinedInMatchingModule?: boolean;
  implementationAstHash?: string;
  executionStatus?: string;
};

type ParamParity = {
  category: "needs_review" | "intentional-simplification";
  pythonOnly: string[];
  tsOnly: string[];
  requiredMismatch: { name: string; ts: boolean; python: boolean }[];
  /** Present for documented intentional simplifications (B2-6). */
  reason?: string;
};

type MatrixTool = {
  module: string;
  name: string;
  registered: boolean;
  kind: "native" | "routed" | null;
  discoverable: boolean;
  runnable: boolean | null;
  validated: boolean;
  nativeCallable: boolean;
  planDraftable: boolean;
  testReferenced: boolean;
  testReferenceFiles: string[];
  blocked: boolean;
  blockedReason: string | null;
  pipelineId: string | null;
  needs: string[];
  inInventory: boolean;
  executionStatus: string | null;
  paramParity: ParamParity | null;
  oracleReceipt: OracleReceiptSummary | null;
  workerRoutable: boolean;
  workerBlocked: boolean;
  workerParamAligned: boolean;
};

type UpstreamFunctionOnlyEntry = {
  tool: string;
  module: string;
  name: string;
  oracleReceipt: OracleReceiptSummary | null;
  runnable: boolean;
  validated: boolean;
};

type ExtToolEntry = {
  name: string;
  module: string;
  upstreamPr: number;
  description: string;
  sourceFile: string;
  testFile: string;
};

type OracleReceiptSummary = {
  status: string;
  parityModes: string[];
  cases: number;
  testFiles: string[];
  stale: boolean;
  executed: boolean;
  validated: boolean;
  /** 64-hex hash of the produced value; null when no product was captured (legacy). */
  outputSha256?: string | null;
  /** False when the offline mirror is a `bridge.call` pass-through (a tautology). */
  mirrorIndependent?: boolean | null;
  /** True only when `validated` rests on a real, recomputable output hash. */
  verifiable?: boolean;
  /** "mirror-parity" only; upstream-direct is reported as `upstreamExecuted`. */
  validationKind?: "mirror-parity" | null;
  /** Upstream ran and produced a hashed product; never part of `validated`. */
  upstreamExecuted?: boolean;
  validatedReason?: string;
};

type OracleReceipt = {
  tool: string;
  module: string;
  function: string;
  testFiles: string[];
  caseIds: string[];
  cases: number;
  parityModes: string[];
  assertions?: string[];
  caseSources?: string[];
  validationKind?: "mirror-parity" | null;
  upstreamExecuted?: boolean;
  executionModes?: string[];
  status: string;
  runnable: boolean;
  validated: boolean;
  executed?: boolean;
  executionEvidence?: string;
  /** Artefacts behind `validated` (schema v3). */
  outputSha256?: string | null;
  outputBytes?: number;
  outputKind?: string | null;
  mirrorIndependent?: boolean | null;
  verifiable?: boolean;
  validatedReason?: string;
  upstreamModuleSha256: string | null;
  /** Computed at load time: recorded hashes no longer match the working tree. */
  stale?: boolean;
};

type OracleReceiptCase = {
  case: string;
  tool: string;
  /** null for an upstream-direct execution: there is no mirror to compare with. */
  parity: string | null;
  caseSource?: string;
  assertion?: string;
  status: string;
  premise?: string | null;
  revivedParity?: string | null;
  outputSha256?: string | null;
};

type OracleReceiptFile = {
  schemaVersion: number;
  generatedBy: string;
  environment?: { image?: string; upstreamCommit?: string; python?: string; recordedAt?: string };
  sourceHashes: { offlineToolsSha256: string; upstreamModules: Record<string, string> };
  summary: Record<string, number>;
  validatedPredicate?: { emptySha256?: string; knownErrorOutputSha256?: string[] };
  receipts: OracleReceipt[];
  cases?: OracleReceiptCase[];
};

const REPO = join(__dirname, "..");
const INVENTORY_PATH = join(REPO, "data", "biomni-tools", "inventory.json");
const OUTPUT_PATH = join(REPO, "data", "biomni-tools", "tool-matrix.json");
const ORACLE_RECEIPTS_PATH = join(REPO, "data", "biomni-tools", "tool-oracle-receipts.json");
const OFFLINE_TOOLS_PATH = join(REPO, "services", "biomni-worker", "offline_tools.py");
const EXT_TOOLS_INIT_PATH = join(REPO, "services", "biomni-worker", "ext_tools", "__init__.py");
const UPSTREAM_TOOL_DIR = join(REPO, "upstream", "biomni", "biomni", "tool");
const TESTS_DIR = join(REPO, "tests");

function sha256File(path: string): string | null {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch {
    return null;
  }
}

/**
 * Tools whose offline mirror is documented as `matrix_coverage: "partial"` must
 * never lift `validated` — exact oracle cases on a subset/heuristic path are not
 * full upstream parity (WORKER-IMAGE-20261110 §8 / offline_tools.py notes).
 */
function loadPartialOfflineToolKeys(): Set<string> {
  const text = readFileSync(OFFLINE_TOOLS_PATH, "utf8");
  const keys = new Set<string>();
  // Registry dicts keep a fixed key order; avoid [\s\S]* so we never spill into
  // the next entry when matrix_coverage is empty.
  const blocks = text.matchAll(
    /\{\s*"name":\s*"([^"]+)",\s*"upstream_module":\s*"biomni\.tool\.([^"]+)",\s*"parity":\s*"[^"]*",\s*"matrix_coverage":\s*"([^"]*)"/g,
  );
  for (const match of blocks) {
    if (match[3] === "partial") keys.add(`${match[2]}.${match[1]}`);
  }
  return keys;
}

function loadParamAlignmentAdapterKeys(): string[] {
  const text = readFileSync(OFFLINE_TOOLS_PATH, "utf8");
  const start = text.indexOf("PARAM_ALIGNMENT_ADAPTERS:");
  const end = text.indexOf("def normalize_tool_params", start);
  if (start === -1 || end === -1) return [];
  const section = text.slice(start, end);
  const keys: string[] = [];
  for (const m of section.matchAll(/^ {4}"([a-z0-9_]+\.[a-zA-Z0-9_]+)":\s*\{/gm)) {
    keys.push(m[1]);
  }
  return keys.sort();
}

function loadRegisteredFunctionOnlyTools(receipts: Map<string, OracleReceipt>): UpstreamFunctionOnlyEntry[] {
  const text = readFileSync(OFFLINE_TOOLS_PATH, "utf8");
  const start = text.indexOf("REGISTERED_UPSTREAM_FUNCTION_ONLY:");
  if (start === -1) return [];
  const section = text.slice(start);
  const entries: UpstreamFunctionOnlyEntry[] = [];
  for (const m of section.matchAll(/"tool":\s*"([a-z0-9_]+)\.([a-zA-Z0-9_]+)"/g)) {
    const mod = m[1];
    const name = m[2];
    const evidence = oracleEvidenceFor(mod, name, receipts);
    const passing = evidence !== null && evidence.status === "pass" && !evidence.stale;
    entries.push({
      tool: `${mod}.${name}`,
      module: mod,
      name,
      oracleReceipt: evidence,
      runnable: passing,
      validated: passing && Boolean(evidence?.validated),
    });
  }
  return entries.sort((a, b) => a.tool.localeCompare(b.tool));
}

function loadExtToolsCatalog(): ExtToolEntry[] {
  let text: string;
  try {
    text = readFileSync(EXT_TOOLS_INIT_PATH, "utf8");
  } catch {
    return [];
  }
  const entries: ExtToolEntry[] = [];
  const pattern =
    /\{\s*"name":\s*"([^"]+)",\s*"module":\s*"([^"]+)",\s*"upstream_pr":\s*(\d+),\s*"needs":\s*\[[^\]]*\],\s*"description":\s*"([^"]+)"/g;
  for (const m of text.matchAll(pattern)) {
    const mod = m[2];
    const srcFile =
      mod === "literature"
        ? "services/biomni-worker/ext_tools/literature_ext.py"
        : mod === "genomics"
          ? "services/biomni-worker/ext_tools/genomics_ext.py"
          : "services/biomni-worker/ext_tools/database_ext.py";
    entries.push({
      name: m[1],
      module: mod,
      upstreamPr: Number(m[3]),
      description: m[4],
      sourceFile: srcFile,
      testFile: "services/biomni-worker/test_oracle_ext_tools.py",
    });
  }
  return entries.sort((a, b) => a.module.localeCompare(b.module) || a.name.localeCompare(b.name));
}

/**
 * A-batch oracle execution evidence (B2-2): `record_oracle_receipts.py` runs the
 * upstream-vs-BioAgent parity cases and records source hashes. A receipt only
 * counts when both hashes still match the working tree, so an edited mirror or
 * a moved upstream snapshot silently drops `validated` instead of lying.
 */
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

function isLowerHex64(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

function loadOracleReceipts(): Map<string, OracleReceipt> {
  const receipts = new Map<string, OracleReceipt>();
  let raw: OracleReceiptFile;
  try {
    raw = JSON.parse(readFileSync(ORACLE_RECEIPTS_PATH, "utf8")) as OracleReceiptFile;
  } catch {
    return receipts;
  }
  const schemaVersion = Number(raw.schemaVersion ?? 2);
  const emptySha = raw.validatedPredicate?.emptySha256 ?? EMPTY_SHA256;
  const knownError = new Set(raw.validatedPredicate?.knownErrorOutputSha256 ?? []);
  const casesByTool = new Map<string, OracleReceiptCase[]>();
  for (const c of raw.cases ?? []) {
    const list = casesByTool.get(c.tool) ?? [];
    list.push(c);
    casesByTool.set(c.tool, list);
  }
  const offlineHash = sha256File(OFFLINE_TOOLS_PATH);
  const moduleHashes = new Map<string, string | null>();
  for (const receipt of raw.receipts ?? []) {
    if (!moduleHashes.has(receipt.module)) {
      moduleHashes.set(receipt.module, sha256File(join(UPSTREAM_TOOL_DIR, `${receipt.module}.py`)));
    }
    const currentModuleHash = moduleHashes.get(receipt.module) ?? null;
    const upstreamMatches =
      Boolean(receipt.upstreamModuleSha256) &&
      receipt.upstreamModuleSha256 === currentModuleHash &&
      receipt.upstreamModuleSha256 === raw.sourceHashes?.upstreamModules?.[receipt.module];
    const mirrorMatches = raw.sourceHashes?.offlineToolsSha256 === offlineHash;
    const stale = !upstreamMatches || !mirrorMatches;
    const baseValid = receipt.validated && receipt.status === "pass" && !stale;
    // Tautology guard: a `raises` case promoted to `exact` via revived_parity on a
    // direct bridge compares upstream against itself. That is never validated,
    // whatever the recording said (defence-in-depth for legacy artifacts too).
    const cases = casesByTool.get(receipt.tool) ?? [];
    const tautology = cases.some((c) => c.premise === "premise_void" && c.parity === "exact");
    // Pass-through guard (QA Round 4): a case labelled `passthrough` compared the
    // upstream function with itself (no local mirror def, or a FAIL_CLOSED_TOOLS name
    // rewired to `bridge.call`). Never validated, whatever the artifact claims.
    const passthrough = cases.some((c) => c.parity === "passthrough");
    // Existence guard (QA Round 5 §D): retraction above works by *seeing* a bad case,
    // so losing the evidence would otherwise read as "nothing against it" -> validated.
    // A tool with no `exact` case has no executed comparison at all: never validated.
    const hasExactCase = cases.some((c) => c.parity === "exact");
    // Upstream-direct: the pinned upstream ran with a deterministic assertion. No
    // mirror exists, so parity is null and independence is not applicable. This is
    // NOT parity evidence and is reported under its own summary key.
    const hasUpstreamCase = cases.some(
      (c) => c.caseSource === "upstream" && c.status === "pass" && (c.parity ?? null) === null,
    );
    const kind: "mirror-parity" | null =
      receipt.validationKind === "mirror-parity" || (!receipt.validationKind && hasExactCase)
        ? "mirror-parity"
        : null;
    let validated: boolean;
    let verifiable: boolean;
    let upstreamExecuted = false;
    let reason = receipt.validatedReason ?? "";
    if (schemaVersion >= 3) {
      const sha = receipt.outputSha256;
      const outputOk = isLowerHex64(sha) && sha !== emptySha && !knownError.has(sha);
      // `=== true`, not `!== false`: an artifact that omits the field has not proven
      // independence, and "missing" must never mean "pass" (QA Round 5 §2).
      const independent = receipt.mirrorIndependent === true;
      // `validated` is mirror parity ONLY. An upstream-direct run has no local
      // implementation to compare with; it is reported as `upstreamExecuted` and is
      // never added to this number.
      validated =
        baseValid &&
        outputOk &&
        independent &&
        !tautology &&
        !passthrough &&
        hasExactCase &&
        receipt.verifiable !== false;
      verifiable = validated;
      upstreamExecuted =
        receipt.upstreamExecuted === true &&
        hasUpstreamCase &&
        outputOk &&
        !tautology &&
        !passthrough;
      if (!validated && baseValid && !reason) {
        reason = !independent
          ? "rail: mirror is a bridge.call pass-through"
          : tautology
            ? "rail: revived_parity tautology"
            : passthrough
              ? "rail: passthrough case (mirror is the upstream function itself)"
              : !hasExactCase
                ? "rail: no exact case recorded (evidence missing, not evidence of success)"
                : "rail: missing/invalid outputSha256";
      }
    } else {
      // Legacy (schema < 3) receipts predate outputSha256: retract the provable
      // resurrected tautologies and pass-through cases, grandfather the rest but never
      // call them verifiable.
      validated = baseValid && !tautology && !passthrough && hasExactCase;
      verifiable = false;
      reason = validated
        ? "legacy-v2 grandfathered (no outputSha256; re-record pending)"
        : tautology
          ? "revived_parity tautology retracted"
          : passthrough
            ? "passthrough case retracted (mirror is the upstream function itself)"
            : !hasExactCase
              ? "no exact case recorded (evidence missing, not evidence of success)"
              : receipt.validatedReason ?? "";
    }
    receipts.set(receipt.tool, {
      ...receipt,
      runnable: receipt.runnable && receipt.status === "pass",
      validated,
      verifiable,
      validationKind: validated ? kind : null,
      upstreamExecuted,
      validatedReason: reason,
      stale,
    });
  }
  return receipts;
}

function oracleEvidenceFor(
  module: string,
  name: string,
  receipts: Map<string, OracleReceipt>,
): OracleReceiptSummary | null {
  const receipt = receipts.get(`${module}.${name}`);
  if (!receipt) return null;
  return {
    status: receipt.status,
    parityModes: receipt.parityModes,
    cases: receipt.cases,
    testFiles: receipt.testFiles,
    stale: receipt.stale === true,
    executed: receipt.executed === true,
    validated: receipt.validated === true,
    outputSha256: receipt.outputSha256 ?? null,
    mirrorIndependent: receipt.mirrorIndependent ?? null,
    verifiable: receipt.verifiable === true,
    validationKind: receipt.validationKind ?? null,
    upstreamExecuted: receipt.upstreamExecuted === true,
    validatedReason: receipt.validatedReason,
  };
}


function loadInventoryTools(): { tools: InventoryTool[]; versionHash: string } {
  const raw = JSON.parse(readFileSync(INVENTORY_PATH, "utf8")) as {
    sources: { source: { label: string; versionHash?: string }; tools: InventoryTool[] }[];
  };
  const src = raw.sources.find((s) => s.source?.label === "upstream/biomni");
  if (!src || !Array.isArray(src.tools)) {
    throw new Error("inventory.json is missing the upstream/biomni source");
  }
  return { tools: src.tools, versionHash: String(src.source.versionHash ?? "") };
}

/** Tools exercised by a `runBiomniTool("<name>", …)` call in any test file. */
function loadTestReferences(): Map<string, string[]> {
  const names = new Map<string, string[]>();
  for (const file of readdirSync(TESTS_DIR)) {
    if (!file.endsWith(".test.ts")) continue;
    const text = readFileSync(join(TESTS_DIR, file), "utf8");
    for (const m of text.matchAll(/runBiomniTool\(\s*"([a-zA-Z_][a-zA-Z0-9_]*)"\s*,/g)) {
      const paths = names.get(m[1]) ?? [];
      if (!paths.includes(`tests/${file}`)) paths.push(`tests/${file}`);
      names.set(m[1], paths.sort());
    }
  }
  return names;
}

function paramParityFor(
  tool: InventoryTool,
  reg: { kind: "native" | "routed"; params: { name: string; required?: boolean }[] },
): ParamParity | null {
  const tsParams = reg.params;
  const pythonRequired = new Set(tool.required.map((p) => p.name));
  const pythonAll = new Set([...tool.required, ...tool.optional].map((p) => p.name));
  const tsNames = new Set(tsParams.map((p) => p.name));
  const tsRequired = new Map(tsParams.map((p) => [p.name, p.required === true]));

  const pythonOnly = [...pythonAll].filter((n) => !tsNames.has(n)).sort();
  const tsOnly = [...tsNames].filter((n) => !pythonAll.has(n)).sort();
  const requiredMismatch = [...tsNames]
    .filter((n) => pythonAll.has(n) && tsRequired.get(n) !== pythonRequired.has(n))
    .map((n) => ({ name: n, ts: Boolean(tsRequired.get(n)), python: pythonRequired.has(n) }))
    .sort((a, b) => a.name.localeCompare(b.name));

  if (!pythonOnly.length && !tsOnly.length && !requiredMismatch.length) return null;

  // B2-6: documented intentional simplifications are not unexplained gaps.
  const reason = PARAM_PARITY_SIMPLIFICATIONS[`${tool.module}.${tool.name}`];
  return reason
    ? { category: "intentional-simplification", pythonOnly, tsOnly, requiredMismatch, reason }
    : { category: "needs_review", pythonOnly, tsOnly, requiredMismatch };
}

function buildMatrix(): {
  summary: Record<string, unknown>;
  tools: MatrixTool[];
  upstreamFunctionOnlyTools: UpstreamFunctionOnlyEntry[];
  extTools: ExtToolEntry[];
  paramAlignmentAdapters: string[];
} {
  const { tools: inventoryTools, versionHash } = loadInventoryTools();
  const registryTools = ALL_BIOAGENT_TOOLS();
  const testReferences = loadTestReferences();
  const inventoryByKey = new Map(inventoryTools.map((t) => [`${t.module}\u0000${t.name}`, t]));

  const registryByName = new Map(registryTools.map((t) => [`${t.module}\u0000${t.name}`, t]));

  const matrix: MatrixTool[] = [];

  // 1) every inventory tool (the A06 denominator).
  for (const tool of inventoryTools) {
    const reg = registryByName.get(`${tool.module}\u0000${tool.name}`);
    const registered = Boolean(reg);
    const runnable = reg?.kind === "native" ? null : false;
    const toolBlocked = reg?.kind === "routed";
    const parity = reg ? paramParityFor(tool, reg) : null;
    matrix.push({
      module: tool.module,
      name: tool.name,
      registered,
      kind: reg ? reg.kind : null,
      discoverable: reg?.kind === "native",
      runnable,
      validated: false,
      nativeCallable: reg?.kind === "native",
      planDraftable: reg?.kind === "routed" && Boolean(reg.pipelineId),
      testReferenced: testReferences.has(tool.name),
      testReferenceFiles: testReferences.get(tool.name) ?? [],
      blocked: !registered || toolBlocked,
      blockedReason: !registered
        ? "not registered in the Biomni registry (no TypeScript or routed entry)"
        : toolBlocked
          ? "plan draft only; approved runtime rejects routed tools"
          : null,
      pipelineId: reg?.pipelineId ?? null,
      needs: reg?.needs ?? [],
      inInventory: true,
      executionStatus: tool.executionStatus ?? null,
      paramParity: parity,
      oracleReceipt: null,
      workerRoutable: reg?.kind === "native",
      workerBlocked: reg?.kind !== "native",
      workerParamAligned: parity === null,
    });
  }

  // 2) registry tools absent from the inventory (e.g. data-lake tools whose
  //    source lives in biomni/env_desc.py, outside biomni/tool/).
  for (const reg of registryTools) {
    if (inventoryByKey.has(`${reg.module}\u0000${reg.name}`)) continue;
    const runnable = reg.kind === "native" ? null : false;
    matrix.push({
      module: reg.module,
      name: reg.name,
      registered: true,
      kind: reg.kind,
      discoverable: reg.kind === "native",
      runnable,
      validated: false,
      nativeCallable: reg.kind === "native",
      planDraftable: reg.kind === "routed" && Boolean(reg.pipelineId),
      testReferenced: testReferences.has(reg.name),
      testReferenceFiles: testReferences.get(reg.name) ?? [],
      blocked: reg.kind === "routed",
      blockedReason: reg.kind === "native" ? null : "plan draft only; approved runtime rejects routed tools",
      pipelineId: reg.pipelineId ?? null,
      needs: reg.needs ?? [],
      inInventory: false,
      executionStatus: null,
      paramParity: null,
      oracleReceipt: null,
      workerRoutable: reg.kind === "native",
      workerBlocked: reg.kind !== "native",
      workerParamAligned: true,
    });
  }

  // 3) Oracle execution evidence (B2-2 + A11). A receipt only lifts
  //    `runnable`/`validated`/`workerRoutable` while its recorded source hashes
  //    still match. Partial offline mirrors never validate.
  const oracleReceipts = loadOracleReceipts();
  const partialOffline = loadPartialOfflineToolKeys();
  const paramAlignmentAdapters = loadParamAlignmentAdapterKeys();
  const paramAdapterSet = new Set(paramAlignmentAdapters);
  for (const row of matrix) {
    const key = `${row.module}.${row.name}`;
    if (paramAdapterSet.has(key)) {
      row.workerParamAligned = true;
    }
    const evidence = oracleEvidenceFor(row.module, row.name, oracleReceipts);
    if (!evidence) continue;
    const partial = partialOffline.has(key);
    row.oracleReceipt = partial ? { ...evidence, validated: false, upstreamExecuted: false } : evidence;
    if (evidence.status === "pass" && !evidence.stale) {
      row.runnable = true;
      row.validated = evidence.validated && !partial;
      row.workerRoutable = true;
      row.workerBlocked = false;
    }
  }

  matrix.sort((a, b) => a.module.localeCompare(b.module) || a.name.localeCompare(b.name));

  const upstreamFunctionOnlyTools = loadRegisteredFunctionOnlyTools(oracleReceipts);
  const extTools = loadExtToolsCatalog();
  const oracleModulesCovered = new Set(
    [...oracleReceipts.values()].filter((r) => r.status === "pass" && !r.stale).map((r) => r.module),
  ).size;

  const registeredCount = matrix.filter((t) => t.registered).length;
  const summary = {
    inventoryTools: inventoryTools.length,
    registryTools: registryTools.length,
    matrixTools: matrix.length,
    registryOnlyTools: matrix.filter((t) => t.registered && !t.inInventory).length,
    registered: registeredCount,
    unregistered: matrix.filter((t) => !t.registered).length,
    native: matrix.filter((t) => t.kind === "native").length,
    routed: matrix.filter((t) => t.kind === "routed").length,
    runnable: matrix.filter((t) => t.runnable).length,
    runnableUnknown: matrix.filter((t) => t.runnable === null).length,
    nativeCallable: matrix.filter((t) => t.nativeCallable).length,
    planDraftable: matrix.filter((t) => t.planDraftable).length,
    testReferenced: matrix.filter((t) => t.testReferenced).length,
    validated: matrix.filter((t) => t.validated).length,
    validatedVerifiable: matrix.filter((t) => t.validated && t.oracleReceipt?.verifiable === true).length,
    validatedMirrorParity: matrix.filter(
      (t) => t.validated && t.oracleReceipt?.validationKind === "mirror-parity",
    ).length,
    upstreamExecuted: matrix.filter((t) => t.oracleReceipt?.upstreamExecuted === true).length,
    validatedPlusUpstreamExecuted:
      matrix.filter((t) => t.validated).length +
      matrix.filter((t) => t.oracleReceipt?.upstreamExecuted === true).length,
    validatedNote:
      "validated counts mirror parity only (an independent offline mirror reproduced the pinned upstream result). upstreamExecuted counts pinned-upstream direct runs with a deterministic exact assertion and a hashed product; it is NOT parity evidence and is never added to validated.",
    oracleReceipts: matrix.filter((t) => t.oracleReceipt !== null).length,
    oracleReceiptsStale: matrix.filter((t) => t.oracleReceipt?.stale === true).length,
    oracleModulesCovered,
    blocked: matrix.filter((t) => t.blocked).length,
    workerRoutable: matrix.filter((t) => t.workerRoutable).length,
    workerBlocked: matrix.filter((t) => t.workerBlocked).length,
    workerRoutedUnblocked: matrix.filter((t) => t.kind === "routed" && t.workerRoutable).length,
    workerParamAligned: matrix.filter((t) => t.workerParamAligned).length,
    paramAlignmentAdapters: paramAlignmentAdapters.length,
    upstreamFunctionOnlyRegistered: upstreamFunctionOnlyTools.length,
    extToolsCount: extTools.length,
    paramParityDiffs: matrix.filter((t) => t.paramParity !== null).length,
    paramParityByCategory: matrix.reduce<Record<string, number>>((acc, t) => {
      if (t.paramParity) acc[t.paramParity.category] = (acc[t.paramParity.category] ?? 0) + 1;
      return acc;
    }, {}),
    inventoryVersionHash: versionHash,
  };

  return { summary, tools: matrix, upstreamFunctionOnlyTools, extTools, paramAlignmentAdapters };
}

function main(): void {
  const { summary, tools, upstreamFunctionOnlyTools, extTools, paramAlignmentAdapters } = buildMatrix();
  const artifact = {
    schemaVersion: 3,
    definitions: {
      discoverable: "exposed by biomniToolSchemas() to model tool discovery",
      nativeCallable: "static native registry entry; not evidence of successful execution",
      planDraftable: "routed registry entry has a pipeline; this does not prove execution",
      runnable:
        "runnable means the oracle call returned WITHOUT raising (measured, not inferred). A fail-closed return and a real product both count; null means unverified native runtime; false means no direct runtime route. Static presence is never runnable.",
      validated:
        "MACHINE-CHECKABLE PREDICATE — `validated` is mirror parity ONLY (upstream-direct runs are reported as `upstreamExecuted` and never counted here). Every condition must hold: (1) status=pass with at least one executed mirror `exact` case (an upstream-direct case has parity=null and never counts); (2) the offline mirror is an independent implementation (mirrorIndependent=true), DECIDED FROM THE CODE: a top-level `def` in offline_tools.py that install_upstream_first does not rewire. A FAIL_CLOSED_TOOLS name (rewritten to bridge.call) and a name with no local def (module __getattr__ -> _bridge_first(name, None) -> bridge.call) are both pass-throughs, never mirrors; `hasattr` cannot tell them apart because __getattr__ makes it true; (3) the produced output carries an outputSha256 that is 64 lowercase hex, is not the empty-bytes hash e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855, is not a known error-string hash (Could not load image / File ... not found / Could not open video / Package not installed family), and passed the per-category shape gate (image decodable with size>0, table parsable with rows>0, scalar finite); (4) the offline mirror is not matrix_coverage=partial. Test text references alone never validate. Lifted only while recorded upstream-module and offline_tools.py SHA-256 values still match the tree (stale receipts never validate). A receipt with no outputSha256 is unverifiable and never validated.",
      parity:
        "parity (two-sided agreement) is only evidence when the mirror is a REAL independent implementation. Routed/direct-bridge tools whose offline mirror is install_upstream_first -> bridge.call(name), or names that only exist upstream, run the SAME upstream function twice, so a byte-identical result is a tautology, never validation. Such a case is labelled parity=passthrough and can never lift validated; a `raises` case promoted to `exact` via revived_parity on a bridge is refused for the same reason. Machine check: mirrorIndependent must be true, revived_parity is refused on a bridge, and any `passthrough` case forces validated=false (defence in depth for legacy artifacts).",
      outputSha256:
        "sha256 of the canonical (sorted-key, ascii, compact) serialisation of the normalised produced value, recorded per case in tool-oracle-receipts.json (schema v3). null when the product could not be captured, which forces validated=false.",
      verifiable:
        "true only when validated rests on a real, present outputSha256 (schema v3). Legacy schema-v2 receipts are grandfathered from the GCP recording but marked verifiable=false until re-recorded.",
      oracleReceipt:
        "Oracle execution evidence recorded by services/biomni-worker/record_oracle_receipts.py (mirror parity, upstream direct execution, or mocked HTTP contract)",
      workerRoutable:
        "true when native or when a routed tool has a fresh passing oracle receipt unblocking BioAgent worker execution",
      workerBlocked:
        "registered tools with no worker route right now = matrixTools - workerRoutable; never a statement about upstream quality",
      workerRoutedUnblocked:
        "workerRoutable AND kind=routed: routed tools whose fresh passing receipt unblocks worker execution. 2026-12-06 checked against the computation (routed && workerRoutable), the name is NOT inverted - it is not the blocked count",
      oracleModulesCovered:
        "distinct upstream modules that currently hold at least one fresh passing oracle receipt, i.e. modules with a receipt-backed runnable tool. This is not the inventory's module count (that is `oracleReceipts`' module fan-out, 22 of 22 measured by upstream_bridge.probe())",
      workerParamAligned:
        "true when static TS/Python params match or are bridged by services/biomni-worker/offline_tools.py PARAM_ALIGNMENT_ADAPTERS",
      testReferenced: "literal text match in a test file; may include comments, error tests or mocks",
      paramParity: "static names and requiredness only; types/defaults/behavior still require review",
    },
    generatedBy: "scripts/biomni-tool-matrix.ts",
    method:
      "joins the AST inventory (224 upstream schemas), the TypeScript registry (native/routed), test coverage, oracle receipts (data/biomni-tools/tool-oracle-receipts.json), worker parameter-alignment adapters, registered upstream function-only tools, and P2 ext_tools catalog.",
    summary,
    upstreamFunctionOnlyTools,
    extTools,
    paramAlignmentAdapters,
    tools,
  };
  writeFileSync(OUTPUT_PATH, JSON.stringify(artifact, null, 2) + "\n", "utf8");
  console.log(JSON.stringify(summary, null, 2));
}

main();
