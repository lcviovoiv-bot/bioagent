import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { assertHisProvisioned } from "../src/lib/hpc/his";
import { createGatewayClient, shellQuote } from "../src/lib/hpc/gateway";

function loadDotEnv() {
  const path = resolve(process.cwd(), ".env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0 || trimmed.startsWith("#")) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

/**
 * Render a value as a safe Python single-quoted literal. The script body is
 * delivered through a quoted heredoc (`<<'PY'`), so the shell does not expand
 * it — but the text is still Python source, and an unescaped quote or newline
 * in `remote` would break (or hijack) the generated string.
 */
function pythonLiteral(value: string): string {
  const escaped = value
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n");
  return `'${escaped}'`;
}

async function main() {
  loadDotEnv();
  const remote = process.argv[2];
  if (!remote) throw new Error("usage: stage-tfeb-geo.ts <remote>");
  const client = createGatewayClient(assertHisProvisioned());
  const destination = `${remote}/data/geo/GSE140228/GSE140228_series_matrix.txt.gz`;
  const result = await client.exec(
    `mkdir -p ${shellQuote(`${remote}/data/geo/GSE140228`)} && ` +
      `python3 - <<'PY'\nimport urllib.request\nurl='https://ftp.ncbi.nlm.nih.gov/geo/series/GSE140nnn/GSE140228/matrix/GSE140228_series_matrix.txt.gz'\nout=${pythonLiteral(destination)}\nurllib.request.urlretrieve(url,out)\nprint(out)\nPY`,
  );
  if (result.code !== 0) throw new Error(result.stderr || result.stdout);
  console.log(result.stdout);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
