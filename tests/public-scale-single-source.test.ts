import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { publicScale } from "../src/lib/geo/scale";
import officialSource from "../data/biomni-runtime/official-source.json";
import dataLakeCatalog from "../src/lib/agent/biomni/data-lake-catalog.json";
import { BIOMASTER_SKILLS } from "../src/lib/pipelines/upstream-map";

const root = process.cwd();

function read(path: string): string {
  return readFileSync(join(root, path), "utf8");
}

/** Vendored BioMaster snapshot: every directory with a SKILL.md. */
function bioskillsOnDisk(): number {
  const dir = join(root, "upstream", "biomaster", ".opencode", "bioskills");
  if (!existsSync(dir)) return 0;
  return readdirSync(dir, { withFileTypes: true }).filter(
    (entry) => entry.isDirectory() && existsSync(join(dir, entry.name, "SKILL.md")),
  ).length;
}

/** Stage-1 rows whose runner is real — the exact filter public-skus applies. */
function stage1RealRows(): { total: number; capped: number } {
  let total = 0;
  let capped = 0;
  for (const line of read("docs/sku-capability-matrix.md").split("\n")) {
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    if (cells.length < 5) continue;
    const [id, , stage, location, runner] = cells;
    if (!id || id === "id" || id.startsWith("-")) continue;
    if (stage !== "1" || runner !== "real") continue;
    total += 1;
    if ((location ?? "").includes("上限")) capped += 1;
  }
  return { total, capped };
}

describe("public scale has a single source", () => {
  const scale = publicScale();

  it("matches the locked upstream projection", () => {
    assert.equal(scale.officialTools, officialSource.tools.length);
    assert.equal(
      scale.officialModules,
      new Set(officialSource.tools.map((tool) => tool.module)).size,
    );
    assert.equal(scale.dataLakeFiles, dataLakeCatalog.length);
  });

  it("matches the vendored bioskills tree and the registry that ships", () => {
    const onDisk = bioskillsOnDisk();
    assert.equal(onDisk > 0, true, "vendored bioskills tree is missing");
    assert.equal(scale.bioskills, onDisk);
    assert.equal(scale.bioskills, BIOMASTER_SKILLS.length);
    assert.equal(scale.bioskillsShipped, BIOMASTER_SKILLS.filter((skill) => skill.shipped).length);
    assert.ok(scale.bioskillsShipped > 0 && scale.bioskillsShipped <= scale.bioskills);
  });

  it("counts the stage-1 real rows the capability page renders", () => {
    const rows = stage1RealRows();
    assert.equal(scale.skus, rows.total);
    assert.equal(scale.capped, rows.capped);
  });

  it("keeps literal scale numbers out of the public capabilities page", () => {
    const page = read("src/app/capabilities/page.tsx");
    assert.match(page, /import \{ publicScale \} from "@\/lib\/geo\/scale"/);
    assert.match(page, /data-testid="public-scale"/);
    for (const field of [
      "skus",
      "capped",
      "officialTools",
      "officialModules",
      "dataLakeFiles",
      "bioskills",
      "bioskillsShipped",
    ]) {
      assert.match(page, new RegExp(`scale\\.${field}\\b`), field);
    }
    // Hand-typed counts are what this test exists to prevent.
    assert.doesNotMatch(page, /\b(224|185|146|76)\b/);
    assert.doesNotMatch(page, /\b\d+\s*条/);
  });

  it("does not resurrect the retired standalone about page", () => {
    assert.equal(existsSync(join(root, "src", "app", "about", "page.tsx")), false);
  });
});
