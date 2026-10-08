import { writeFileSync } from "fs";
import { PIPELINES, pipelineMaturity } from "../src/lib/pipelines/catalog";
import { SKU_MATRIX } from "../src/lib/pipelines/sku-matrix";

const missing = PIPELINES.filter((pipeline) => !SKU_MATRIX[pipeline.id]).map((pipeline) => pipeline.id);
const extra = Object.keys(SKU_MATRIX).filter((id) => !PIPELINES.some((pipeline) => pipeline.id === id));
if (missing.length || extra.length) {
  console.error("matrix drift", { missing, extra });
  process.exit(1);
}

const lines = [
  "# BioGenius SKU capability matrix",
  "",
  "Audit of all catalog SKUs. `live` is a runner that already delivered real results before this change. Phase 1 runners added here execute in the Next.js process (no R/Python package). Phase 2 needs Tianhe or a large reference. Phase 3 is everything else. Unimplemented SKUs stay blocked in production (`BIOGENIUS_ALLOW_STUB_PRODUCTION` is not the customer path).",
  "",
  "Customer priority: P0 daily analysis, P1 common follow-up, P2 specialist, P3 later.",
  "",
  "Effort is the remaining work to make a stub genuinely usable: S is a table/sequence algorithm, M is a multi-step method with a modest reference, L is an aligner, model, or external system.",
  "",
  "| id | name | phase | runner now | inputs | real implementation needs | compute | effort | priority |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
];

for (const pipeline of PIPELINES) {
  const row = SKU_MATRIX[pipeline.id];
  const runner = pipelineMaturity(pipeline.id) === "server" || pipelineMaturity(pipeline.id) === "demo" || pipeline.id === "biogenius-v1" || pipeline.id === "bulk-rnaseq-fastq-v1"
    ? row.runner
    : "stub";
  lines.push(
    `| \`${pipeline.id}\` | ${pipeline.name} | ${row.phase} | ${runner} | ${row.inputs} | ${row.needs} | ${row.compute} | ${row.effort} | ${row.priority} |`,
  );
}

lines.push(
  "",
  "## Counts",
  "",
  ...(["live", "1", "2", "3"] as const).map((phase) => {
    const n = PIPELINES.filter((pipeline) => SKU_MATRIX[pipeline.id].phase === phase).length;
    return `- Phase ${phase}: ${n}`;
  }),
  "",
  "Deploy steps for the Phase 1 runners are in `docs/phase1-deploy.md`.",
  "",
);

writeFileSync(new URL("../docs/sku-capability-matrix.md", import.meta.url), lines.join("\n"));
console.log(`wrote docs/sku-capability-matrix.md (${PIPELINES.length} SKUs)`);
