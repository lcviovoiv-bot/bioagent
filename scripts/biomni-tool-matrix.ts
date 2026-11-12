/**
 * Build the Biomni tool coverage matrix: inventory × registry × tests.
 *
 * The upstream static inventory (`data/biomni-tools/inventory.json`) records 224
 * tool schemas extracted by AST from the pinned `upstream/biomni` source. The
 * TypeScript registry (`src/lib/agent/biomni/registry.ts`) records which of
 * those upstream tools BioGenius actually exposes — `native` re-implementations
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
};

type OracleReceiptSummary = {
  status: string;
  parityModes: string[];
  cases: number;
  testFiles: string[];
  stale: boolean;
  executed: boolean;
  validated: boolean;
};

type OracleReceipt = {
  tool: string;
  module: string;
  function: string;
  testFiles: string[];
  caseIds: string[];
  cases: number;
  parityModes: string[];
  status: string;
  runnable: boolean;
  validated: boolean;
  executed?: boolean;
  executionEvidence?: string;
  upstreamModuleSha256: string | null;
  /** Computed at load time: recorded hashes no longer match the working tree. */
  stale?: boolean;
};

type OracleReceiptFile = {
  schemaVersion: number;
  generatedBy: string;
  environment?: { image?: string; upstreamCommit?: string; python?: string; recordedAt?: string };
  sourceHashes: { offlineToolsSha256: string; upstreamModules: Record<string, string> };
  summary: Record<string, number>;
  receipts: OracleReceipt[];
};

const REPO = join(__dirname, "..");
const INVENTORY_PATH = join(REPO, "data", "biomni-tools", "inventory.json");
const OUTPUT_PATH = join(REPO, "data", "biomni-tools", "tool-matrix.json");
const ORACLE_RECEIPTS_PATH = join(REPO, "data", "biomni-tools", "tool-oracle-receipts.json");
const OFFLINE_TOOLS_PATH = join(REPO, "services", "biomni-worker", "offline_tools.py");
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

/**
 * A-batch oracle execution evidence (B2-2): `record_oracle_receipts.py` runs the
 * upstream-vs-BioAgent parity cases and records source hashes. A receipt only
 * counts when both hashes still match the working tree, so an edited mirror or
 * a moved upstream snapshot silently drops `validated` instead of lying.
 */
function loadOracleReceipts(): Map<string, OracleReceipt> {
  const receipts = new Map<string, OracleReceipt>();
  let raw: OracleReceiptFile;
  try {
    raw = JSON.parse(readFileSync(ORACLE_RECEIPTS_PATH, "utf8")) as OracleReceiptFile;
  } catch {
    return receipts;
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
    receipts.set(receipt.tool, {
      ...receipt,
      runnable: receipt.runnable && receipt.status === "pass",
      validated: receipt.validated && receipt.status === "pass" && !stale,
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

function buildMatrix(): { summary: Record<string, unknown>; tools: MatrixTool[] } {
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
    });
  }

  // 3) A-batch oracle execution evidence (B2-2). A receipt only lifts
  //    `runnable`/`validated` while its recorded source hashes still match.
  //    Partial offline mirrors never validate, even with a passing exact receipt.
  const oracleReceipts = loadOracleReceipts();
  const partialOffline = loadPartialOfflineToolKeys();
  for (const row of matrix) {
    const evidence = oracleEvidenceFor(row.module, row.name, oracleReceipts);
    if (!evidence) continue;
    const partial = partialOffline.has(`${row.module}.${row.name}`);
    row.oracleReceipt = partial ? { ...evidence, validated: false } : evidence;
    if (evidence.status === "pass" && !evidence.stale) {
      row.runnable = true;
      // `validated` is decided by the receipt recorder (real executed exact
      // comparison); the matrix must not re-derive it from loose parity modes.
      // Partial mirrors stay unvalidated regardless of receipt.validated.
      row.validated = evidence.validated && !partial;
    }
  }

  matrix.sort((a, b) => a.module.localeCompare(b.module) || a.name.localeCompare(b.name));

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
    oracleReceipts: matrix.filter((t) => t.oracleReceipt !== null).length,
    oracleReceiptsStale: matrix.filter((t) => t.oracleReceipt?.stale === true).length,
    blocked: matrix.filter((t) => t.blocked).length,
    paramParityDiffs: matrix.filter((t) => t.paramParity !== null).length,
    paramParityByCategory: matrix.reduce<Record<string, number>>((acc, t) => {
      if (t.paramParity) acc[t.paramParity.category] = (acc[t.paramParity.category] ?? 0) + 1;
      return acc;
    }, {}),
    inventoryVersionHash: versionHash,
  };

  return { summary, tools: matrix };
}

function main(): void {
  const { summary, tools } = buildMatrix();
  const artifact = {
    schemaVersion: 3,
    definitions: {
      discoverable: "exposed by biomniToolSchemas() to model tool discovery",
      nativeCallable: "static native registry entry; not evidence of successful execution",
      planDraftable: "routed registry entry has a pipeline; this does not prove execution",
      runnable: "true requires execution evidence; null means unverified native runtime; false means no direct runtime route",
      validated:
        "requires recorded execution assertions; test text references alone never validate a tool. Lifted by data/biomni-tools/tool-oracle-receipts.json only while the recorded upstream-module and offline_tools.py SHA-256 values still match the tree. Tools with offline_tools.py matrix_coverage=partial never validate",
      oracleReceipt:
        "A-batch oracle parity evidence (upstream function vs services/biomni-worker/offline_tools.py) recorded by services/biomni-worker/record_oracle_receipts.py",
      testReferenced: "literal text match in a test file; may include comments, error tests or mocks",
      paramParity: "static names and requiredness only; types/defaults/behavior still require review",
    },
    generatedBy: "scripts/biomni-tool-matrix.ts",
    method:
      "joins the AST inventory (224 upstream schemas), the TypeScript registry (native/routed), test coverage, A-batch oracle receipts (data/biomni-tools/tool-oracle-receipts.json), and a static parity diff of TS params vs upstream Python schema. The registry/inventory join itself executes no tool; runnable/validated come only from recorded oracle receipts whose source hashes still match.",
    summary,
    tools,
  };
  writeFileSync(OUTPUT_PATH, JSON.stringify(artifact, null, 2) + "\n", "utf8");
  console.log(JSON.stringify(summary, null, 2));
}

main();
