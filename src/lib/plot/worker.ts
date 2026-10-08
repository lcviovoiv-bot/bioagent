import { mkdir } from "fs/promises";
import { runPlot, type PlotKind } from "./run";

type Payload = {
  kind: PlotKind;
  sourceText: string;
  outDir: string;
  title?: string;
  padjCutoff?: number;
  log2fcCutoff?: number;
  topN?: number;
  sourceName?: string;
};

async function main() {
  const raw = await new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on("data", (c) => chunks.push(Buffer.from(c)));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", reject);
  });
  const input = JSON.parse(raw) as Payload;
  await mkdir(input.outDir, { recursive: true });
  const result = await runPlot(input);
  process.stdout.write(JSON.stringify(result));
}

main().catch((e) => {
  process.stderr.write(String(e instanceof Error ? e.stack || e.message : e));
  process.exit(1);
});
