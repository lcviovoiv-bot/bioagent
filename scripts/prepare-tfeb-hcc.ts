import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  buildTfebHccAnalysisScript,
  buildTfebHccReproductionSpec,
  buildTfebHccSubmitScript,
} from "../src/lib/plan/tfeb-hcc-reproduction";

async function main() {
  const out = resolve(process.argv[2] || "tmp/tfeb-hcc");
  const spec = buildTfebHccReproductionSpec();
  await mkdir(join(out, "code"), { recursive: true });
  await writeFile(join(out, "code", "analysis.py"), buildTfebHccAnalysisScript(), "utf8");
  await writeFile(join(out, "code", "submit.yh"), buildTfebHccSubmitScript(), "utf8");
  await writeFile(join(out, "REPRODUCTION_SPEC.json"), JSON.stringify(spec, null, 2), "utf8");
  console.log(out);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
