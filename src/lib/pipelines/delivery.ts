import { mkdir, readdir, readFile, unlink, writeFile } from "fs/promises";
import { join } from "path";
import { publicationFigureBytes } from "@/lib/plot/captions";

export type StubDeliveryInput = {
  outDir: string;
  pipelineId: string;
  pipelineName: string;
  priceCopy: string;
  note?: string;
  methodNote?: string;
};

function categoryForFile(name: string): "processed_data" | "results" | "figures" | "code" {
  const low = name.toLowerCase();
  if (/\.(svg|png|jpg|jpeg|pdf)$/i.test(name)) return "figures";
  if (low.includes("count") || low.includes("normalized") || low.includes("raw")) return "processed_data";
  return "results";
}

export async function organizeStubDelivery(input: StubDeliveryInput): Promise<void> {
  const { outDir, pipelineId, pipelineName, priceCopy, note, methodNote } = input;
  const dirs = {
    processed_data: join(outDir, "processed_data"),
    results: join(outDir, "results"),
    figures: join(outDir, "figures"),
    code: join(outDir, "code"),
  };

  for (const d of Object.values(dirs)) {
    await mkdir(d, { recursive: true });
  }

  const entries = await readdir(outDir).catch(() => [] as string[]);
  const manifest: { category: string; path: string; sizeBytes: number }[] = [];
  const figurePaths: string[] = [];

  for (const name of entries) {
    if (
      name === "processed_data" ||
      name === "results" ||
      name === "figures" ||
      name === "code" ||
      name === "task.log" ||
      name === "REPORT.md" ||
      name === "MANIFEST.tsv"
    )
      continue;
    const src = join(outDir, name);
    const category = categoryForFile(name);
    const dest = join(dirs[category], name);
    const buf = await readFile(src);
    const lower = name.toLowerCase();
    const body =
      category === "figures" && (lower.endsWith(".svg") || lower.endsWith(".png"))
        ? publicationFigureBytes(name, buf)
        : buf;
    await writeFile(dest, body);
    await unlink(src);
    const sizeBytes = typeof body === "string" ? Buffer.byteLength(body, "utf8") : body.length;
    manifest.push({ category, path: name, sizeBytes });
    if (category === "figures") figurePaths.push(name);
  }

  const codeReadme = `# 复现说明

- pipeline: \`${pipelineId}\`
- 本地运行环境：Node.js + Next.js dev server
- 本期交付为产品路径占位结果，生产级复现请使用 HPC 部署环境。
`;
  await writeFile(join(dirs.code, "REPRODUCE.md"), codeReadme, "utf8");
  await writeFile(
    join(dirs.code, "environment.txt"),
    `pipeline: ${pipelineId}\nadapter: local\nnote: ${methodNote || "stub adapter — 占位执行器，真实计算尚未接通；不作为生产级科学交付"}\n`,
    "utf8",
  );
  manifest.push({ category: "code", path: "REPRODUCE.md", sizeBytes: Buffer.byteLength(codeReadme, "utf8") });
  manifest.push({
    category: "code",
    path: "environment.txt",
    sizeBytes: Buffer.byteLength(`pipeline: ${pipelineId}\n`, "utf8"),
  });

  const report = `# ${pipelineName}

- pipeline: \`${pipelineId}\`
- 积分: ${priceCopy}

## 交付清单

| 类别 | 文件 |
|------|------|
| processed_data | ${manifest.filter((m) => m.category === "processed_data").map((m) => m.path).join(", ") || "（空）"} |
| results | ${manifest.filter((m) => m.category === "results").map((m) => m.path).join(", ") || "（空）"} |
| figures | ${manifest.filter((m) => m.category === "figures").map((m) => m.path).join(", ") || "（空）"} |
| code | REPRODUCE.md, environment.txt |

${note || "本期交付为产品路径占位结果，不代表完整生产级生信准确性。"}
${methodNote || ""}
`;
  await writeFile(join(outDir, "REPORT.md"), report, "utf8");

  const manifestTsv = ["category\tpath\tsize_bytes", ...manifest.map((m) => `${m.category}\t${m.path}\t${m.sizeBytes}`)].join("\n") + "\n";
  await writeFile(join(outDir, "MANIFEST.tsv"), manifestTsv, "utf8");

  const figureIndex = figurePaths.length
    ? `# 图表索引\n\n${figurePaths.map((p) => `- ${p}`).join("\n")}\n`
    : `# 图表索引\n\n本期为占位交付，未生成图片文件：该流程的真实计算尚未接通（见 REPORT.md），仅更换运行环境不会自动产出图表。\n`;
  await writeFile(join(dirs.figures, "FIGURE_INDEX.md"), figureIndex, "utf8");
}
