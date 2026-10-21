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
 * This is static analysis only. "runnable" means "has a callable entry point",
 * not "executed successfully in this environment"; "validated" means "has a
 * test exercising it", not "scientifically correct".
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BIOMNI_TOOLS } from "@/lib/agent/biomni/registry";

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
  category:
    | "native-rest-wrapper"
    | "native-behavior-tweak"
    | "routing-contract";
  pythonOnly: string[];
  tsOnly: string[];
  requiredMismatch: { name: string; ts: boolean; python: boolean }[];
};

type MatrixTool = {
  module: string;
  name: string;
  registered: boolean;
  kind: "native" | "routed" | null;
  discoverable: boolean;
  runnable: boolean;
  validated: boolean;
  blocked: boolean;
  blockedReason: string | null;
  pipelineId: string | null;
  needs: string[];
  inInventory: boolean;
  executionStatus: string | null;
  paramParity: ParamParity | null;
};

const REPO = join(__dirname, "..");
const INVENTORY_PATH = join(REPO, "data", "biomni-tools", "inventory.json");
const OUTPUT_PATH = join(REPO, "data", "biomni-tools", "tool-matrix.json");
const TESTS_DIR = join(REPO, "tests");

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
function loadValidatedNames(): Set<string> {
  const names = new Set<string>();
  for (const file of readdirSync(TESTS_DIR)) {
    if (!file.endsWith(".test.ts")) continue;
    const text = readFileSync(join(TESTS_DIR, file), "utf8");
    for (const m of text.matchAll(/runBiomniTool\(\s*"([a-zA-Z_][a-zA-Z0-9_]*)"\s*,/g)) {
      names.add(m[1]);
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

  // Category is derived from observable facts, not guessed intent:
  // routed tools keep only the routing contract (computation lives in the SKU);
  // native database/literature tools are thin REST wrappers that drop the
  // upstream endpoint/verbose/prompt plumbing; everything else is a local
  // behavior tweak (usually requiredness).
  const category: ParamParity["category"] =
    reg.kind === "routed"
      ? "routing-contract"
      : tool.module === "database" || tool.module === "literature"
        ? "native-rest-wrapper"
        : "native-behavior-tweak";

  return { category, pythonOnly, tsOnly, requiredMismatch };
}

function buildMatrix(): { summary: Record<string, unknown>; tools: MatrixTool[] } {
  const { tools: inventoryTools, versionHash } = loadInventoryTools();
  const validated = loadValidatedNames();
  const inventoryByKey = new Map(inventoryTools.map((t) => [`${t.module}\u0000${t.name}`, t]));

  const registryByName = new Map(BIOMNI_TOOLS.map((t) => [`${t.module}\u0000${t.name}`, t]));

  const matrix: MatrixTool[] = [];

  // 1) every inventory tool (the A06 denominator).
  for (const tool of inventoryTools) {
    const reg = registryByName.get(`${tool.module}\u0000${tool.name}`);
    const registered = Boolean(reg);
    const runnable = registered && (reg!.kind === "native" || Boolean(reg!.pipelineId));
    const toolBlocked = registered && !runnable;
    const parity = reg ? paramParityFor(tool, reg) : null;
    matrix.push({
      module: tool.module,
      name: tool.name,
      registered,
      kind: reg ? reg.kind : null,
      discoverable: registered,
      runnable,
      validated: validated.has(tool.name),
      blocked: !registered || toolBlocked,
      blockedReason: !registered
        ? "not registered in the Biomni registry (no TypeScript or routed entry)"
        : toolBlocked
          ? "routed tool without a target SKU"
          : null,
      pipelineId: reg?.pipelineId ?? null,
      needs: reg?.needs ?? [],
      inInventory: true,
      executionStatus: tool.executionStatus ?? null,
      paramParity: parity,
    });
  }

  // 2) registry tools absent from the inventory (e.g. data-lake tools whose
  //    source lives in biomni/env_desc.py, outside biomni/tool/).
  for (const reg of BIOMNI_TOOLS) {
    if (inventoryByKey.has(`${reg.module}\u0000${reg.name}`)) continue;
    const runnable = reg.kind === "native" || Boolean(reg.pipelineId);
    matrix.push({
      module: reg.module,
      name: reg.name,
      registered: true,
      kind: reg.kind,
      discoverable: true,
      runnable,
      validated: validated.has(reg.name),
      blocked: !runnable,
      blockedReason: runnable ? null : "routed tool without a target SKU",
      pipelineId: reg.pipelineId ?? null,
      needs: reg.needs ?? [],
      inInventory: false,
      executionStatus: null,
      paramParity: null,
    });
  }

  matrix.sort((a, b) => a.module.localeCompare(b.module) || a.name.localeCompare(b.name));

  const registeredCount = matrix.filter((t) => t.registered).length;
  const summary = {
    inventoryTools: inventoryTools.length,
    registryTools: BIOMNI_TOOLS.length,
    matrixTools: matrix.length,
    registryOnlyTools: matrix.filter((t) => t.registered && !t.inInventory).length,
    registered: registeredCount,
    unregistered: matrix.filter((t) => !t.registered).length,
    native: matrix.filter((t) => t.kind === "native").length,
    routed: matrix.filter((t) => t.kind === "routed").length,
    runnable: matrix.filter((t) => t.runnable).length,
    validated: matrix.filter((t) => t.validated).length,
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
    schemaVersion: 1,
    generatedBy: "scripts/biomni-tool-matrix.ts",
    method:
      "joins the AST inventory (224 upstream schemas), the TypeScript registry (native/routed), and test coverage; static parity diff of TS params vs upstream Python schema. No tool is executed.",
    summary,
    tools,
  };
  writeFileSync(OUTPUT_PATH, JSON.stringify(artifact, null, 2) + "\n", "utf8");
  console.log(JSON.stringify(summary, null, 2));
}

main();
