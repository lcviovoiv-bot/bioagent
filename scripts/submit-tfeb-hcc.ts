import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { assertHisProvisioned } from "../src/lib/hpc/his";
import { createGatewayClient, parseYhbatchJobId, shellQuote } from "../src/lib/hpc/gateway";

function loadDotEnv() {
  const path = resolve(process.cwd(), ".env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0 || trimmed.startsWith("#")) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

async function main() {
  loadDotEnv();
  const root = resolve(process.argv[2] || "tmp/tfeb-hcc");
  const stamp = Date.now();
  const remote = `/vol8/home/hnyy_lc/zhisheng/tfeb-hcc-gse140228-${stamp}`;
  const client = createGatewayClient(assertHisProvisioned());
  const files = ["code/analysis.py", "code/submit.yh", "REPRODUCTION_SPEC.json"];
  await client.exec(`mkdir -p ${shellQuote(`${remote}/code`)}`);
  for (const file of files) {
    const result = await client.upload?.(resolve(root, file), `${remote}/${file}`);
    if (!result || result.code !== 0) throw new Error(`upload failed: ${file}`);
  }
  const submitted = await client.exec(
    `chmod +x ${shellQuote(`${remote}/code/submit.yh`)} && cd ${shellQuote(remote)} && ` +
      `TFEB_HCC_ROOT=${shellQuote(remote)} yhbatch --job-name=zs-tfeb-hcc -N 1 -n 8 -p ft_test ${shellQuote(`${remote}/code/submit.yh`)}`,
  );
  const jobId = parseYhbatchJobId(submitted.stdout, submitted.stderr);
  if (submitted.code !== 0 || !jobId) throw new Error(`submit failed: ${submitted.stderr || submitted.stdout}`);
  console.log(JSON.stringify({ remote, jobId, externalId: `yh-${jobId}` }));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
