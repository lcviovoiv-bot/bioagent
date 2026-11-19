import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

// 绝对路径：Prisma 客户端按「生成 schema 所在的目录」解析相对 sqlite URL，而本工作树
// 的 node_modules 是指向另一份 checkout 的 junction，相对路径会落到那边的 prisma/。
// 结果就是 `db push` 刚建好的表在客户端眼里不存在（报 Project/ProjectFile 表缺失）。
// 用绝对路径保证 CLI 与客户端指同一个文件。
const dbPath = join(process.cwd(), "prisma", "literature-pdf.db").replace(/\\/g, "/");
const dbUrl = "file:" + dbPath;
process.env.DATABASE_URL = dbUrl;
// 复现草稿要封存 provenance 并读 funding epoch，两者都是 `db push` 表达不了的
// 运行时约束：只有这三个开关同时成立，测试侧的合成 epoch 才会被认（fixture gate）。
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
// Rule replies only: the reproduction branch must work without any LLM key.
process.env.BIOMNI_CHAT_LLM = "0";
// Explicitly blank these names because Next's dotenv loader may repopulate a
// deleted key from the local .env when the first app module is imported.
process.env.DEEPSEEK_API_KEY = "";
process.env.LLM_API_KEY = "";
process.env.HPC_ADAPTER = "mock";
process.env.BIOMNI_CONTROL_PROXY = "0";

/**
 * Byte-accurate minimal one-page PDF so the suite never depends on a fixture
 * file on disk (and never downloads anything). pdf.js needs a valid xref, so
 * offsets are computed while assembling.
 */
function buildMinimalPdf(text: string): Buffer {
  const NL = "\n";
  const chunks: string[] = [];
  for (const word of text.split(/\s+/)) {
    const previous = chunks[chunks.length - 1];
    if (!previous || `${previous} ${word}`.length > 72) chunks.push(word);
    else chunks[chunks.length - 1] = `${previous} ${word}`;
  }
  const stream = [
    "BT /F1 11 Tf 40 750 Td",
    ...chunks.map((chunk, index) => {
      const esc = chunk.replace(/([\\()])/g, "\\$1");
      return `(${esc}) Tj${index < chunks.length - 1 ? " 0 -18 Td" : ""}`;
    }),
    "ET",
  ].join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${stream.length} >>${NL}stream${NL}${stream}${NL}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = `%PDF-1.4${NL}`;
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj${NL}${body}${NL}endobj${NL}`;
  });
  const xrefStart = pdf.length;
  pdf += `xref${NL}0 ${objects.length + 1}${NL}0000000000 65535 f ${NL}`;
  for (const off of offsets) pdf += `${String(off).padStart(10, "0")} 00000 n ${NL}`;
  pdf += `trailer${NL}<< /Size ${objects.length + 1} /Root 1 0 R >>${NL}startxref${NL}${xrefStart}${NL}%%EOF${NL}`;
  return Buffer.from(pdf, "latin1");
}

const PAPER_PDF = buildMinimalPdf(
  "Single-cell atlas of TFEB-driven lysosomal biogenesis in hepatocellular carcinoma " +
    "doi:10.1038/nature15393 data available as GSE140228 " +
    "Materials and methods We performed single-cell RNA-seq (scRNA-seq) and analysed the data with Seurat " +
    "and Scanpy; differential expression used DESeq2 on pseudobulk profiles. Results follow.",
);

before(async () => {
  await rm("prisma/literature-pdf.db", { force: true }).catch(() => undefined);
  await rm("prisma/literature-pdf.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  // `db push` 只能表达 Prisma 模型；运行时闸比的是 sqlite_master 里的 CHECK/触发器原文。
  // 起草一条 A1 提案会在自己的事务里封存 provenance 并读 funding epoch，缺这套 canonical
  // DDL 就直接 `provenance_schema_not_ready`，卡片根本出不来。
  const { installCanonicalRuntimeSchema, runtimeFixtureVerifier } = await import("./fixtures/runtime-schema-setup");
  const { DatabaseSync } = await import("node:sqlite");
  const migrated = new DatabaseSync(dbPath);
  try {
    installCanonicalRuntimeSchema(migrated as unknown as Parameters<typeof installCanonicalRuntimeSchema>[0]);
  } finally {
    migrated.close();
  }
  const { setFundingFixtureResolverForTests } = await import("../src/lib/agent/runtime/runtime-funding-context");
  setFundingFixtureResolverForTests(async identity => ({
    epochId: `fixture-${identity.userId}`,
    options: { testOnlyVerifier: runtimeFixtureVerifier },
  }));
});

after(async () => {
  const { unlink } = await import("fs/promises");
  const { setFundingFixtureResolverForTests } = await import("../src/lib/agent/runtime/runtime-funding-context");
  setFundingFixtureResolverForTests(undefined);
  await unlink("prisma/literature-pdf.db").catch(() => undefined);
});

function blobsRoot() {
  return resolve(process.cwd(), "blobs");
}

describe("pdf extraction (src/lib/literature/pdf.ts)", () => {
  it("extracts text from a minimal valid PDF", async () => {
    const { extractPdfText } = await import("../src/lib/literature/pdf");
    const out = await extractPdfText(PAPER_PDF);
    assert.equal(out.ok, true);
    assert.equal(out.pages, 1);
    assert.match(out.text, /Single-cell atlas of TFEB-driven/);
    assert.match(out.text, /GSE140228/);
    assert.equal(out.truncated, false);
  });

  it("degrades a non-PDF buffer to a readable error, never a throw", async () => {
    const { extractPdfText } = await import("../src/lib/literature/pdf");
    const out = await extractPdfText(Buffer.from("this is not a pdf at all"));
    assert.equal(out.ok, false);
    assert.match(out.error || "", /不是有效的 PDF/);
    assert.equal(out.text, "");
  });

  it("truncates long text at the maxChars guard and says so", async () => {
    const { extractPdfText } = await import("../src/lib/literature/pdf");
    const out = await extractPdfText(PAPER_PDF, { maxChars: 60 });
    assert.equal(out.ok, true);
    assert.equal(out.truncated, true);
    assert.equal(out.text.length, 60);
  });
});

describe("upload accepts pdf (strategy + session)", () => {
  it("lists .pdf in OK_UPLOAD_EXTS", async () => {
    const { OK_UPLOAD_EXTS } = await import("../src/lib/uploads/strategy");
    assert.equal(OK_UPLOAD_EXTS.has(".pdf"), true);
  });

  it("initiates a direct upload session for a paper PDF", async () => {
    const { initUploadSession } = await import("../src/lib/uploads/session");
    const prisma = new PrismaClient();
    await prisma.user.create({
      data: { id: "u-lit-upl", nickname: "lit", orgName: "x", phone: "13900000771" },
    });
    const { session, strategy } = await initUploadSession({
      userId: "u-lit-upl",
      name: "tfeb_hcc_paper.pdf",
      sizeBytes: PAPER_PDF.length,
      mime: "application/pdf",
    });
    assert.equal(strategy.method, "direct");
    assert.equal(session.name, "tfeb_hcc_paper.pdf");
    await prisma.$disconnect();
  });
});

describe("data tools read the uploaded paper", () => {
  it("lists the PDF as readable and reads its text on demand", async () => {
    const prisma = new PrismaClient();
    const { runDataTool } = await import("../src/lib/agent/data-tools");
    const { ensureProject } = await import("../src/lib/hpc/jobs");
    await prisma.user.create({
      data: { id: "u-lit-tools", nickname: "lit2", orgName: "x", phone: "13900000772" },
    });
    const project = await ensureProject("u-lit-tools");
    const rel = join("u-lit-tools", project.id, "in", "paper.pdf");
    const abs = join(blobsRoot(), rel);
    await mkdir(resolve(abs, ".."), { recursive: true });
    await writeFile(abs, PAPER_PDF);
    await prisma.projectFile.create({
      data: {
        projectId: project.id,
        kind: "input",
        name: "tfeb_hcc_paper.pdf",
        relPath: rel,
        mime: "application/pdf",
        size: BigInt(PAPER_PDF.length),
        sha256: "lit-test-sha",
      },
    });

    const listed = await runDataTool("list_uploaded_files", "{}", { projectId: project.id });
    assert.match(listed, /tfeb_hcc_paper\.pdf/);
    assert.match(listed, /可读全文（PDF 文献/);

    const read = await runDataTool(
      "read_uploaded_pdf",
      JSON.stringify({ name: "tfeb_hcc_paper.pdf" }),
      { projectId: project.id },
    );
    assert.match(read, /Single-cell atlas of TFEB-driven/);
    assert.match(read, /Materials\s+and\s+methods/);
    assert.doesNotMatch(read, /智生云算/);

    // Reading a table through the PDF tool is refused with the right pointer.
    const wrongTool = await runDataTool(
      "read_uploaded_table",
      JSON.stringify({ name: "tfeb_hcc_paper.pdf" }),
      { projectId: project.id },
    );
    assert.match(wrongTool, /不是可预览的文本表格/);
    await rm(abs, { force: true }).catch(() => undefined);
    await prisma.$disconnect();
  });
});

describe("paper signals and pipeline mapping (deterministic)", () => {
  it("extracts title, DOI, GSE accessions and software from paper text", async () => {
    const { extractPaperSignals } = await import("../src/lib/literature/reproduce");
    const signals = extractPaperSignals(
      "Single-cell atlas of TFEB-driven lysosomal biogenesis in hepatocellular carcinoma\n" +
        "doi:10.1038/nature15393 data available as GSE140228\n" +
        "Materials and methods We used Seurat and Scanpy for scRNA-seq analysis.\n" +
        "Results follow.",
    );
    assert.ok(signals.title.includes("Single-cell atlas"));
    assert.deepEqual(signals.doiList, ["10.1038/nature15393"]);
    assert.deepEqual(signals.geoAccessions, ["GSE140228"]);
    assert.deepEqual(signals.software, ["Seurat", "Scanpy"]);
    assert.match(signals.methodsText, /Seurat/);
  });

  it("extracts signals from the parsed PDF text itself", async () => {
    const { extractPdfText } = await import("../src/lib/literature/pdf");
    const { extractPaperSignals } = await import("../src/lib/literature/reproduce");
    const out = await extractPdfText(PAPER_PDF);
    assert.equal(out.ok, true);
    const signals = extractPaperSignals(out.text);
    assert.ok(signals.title.includes("Single-cell atlas"));
    assert.deepEqual(signals.doiList, ["10.1038/nature15393"]);
    assert.deepEqual(signals.geoAccessions, ["GSE140228"]);
    assert.ok(signals.software.includes("Seurat"));
    assert.ok(signals.software.includes("Scanpy"));
    assert.match(signals.methodsText, /Seurat/);
  });

  it("maps scRNA evidence onto scrna-seq-v1 and generic work onto biomni-v1", async () => {
    const { mapPaperToPipeline } = await import("../src/lib/literature/reproduce");
    const sc = mapPaperToPipeline(
      { title: "t", doiList: [], geoAccessions: [], sraAccessions: [], software: ["Seurat"], methodsText: "single-cell RNA-seq clustering" },
      "single-cell RNA-seq",
    );
    assert.equal(sc.pipelineId, "scrna-seq-v1");
    const bulk = mapPaperToPipeline(
      { title: "t", doiList: [], geoAccessions: [], sraAccessions: [], software: ["DESeq2"], methodsText: "RNA-seq differential expression" },
      "bulk RNA-seq differential expression",
    );
    assert.equal(bulk.pipelineId, "bulk-rnaseq-v1");
    const generic = mapPaperToPipeline(
      { title: "t", doiList: [], geoAccessions: [], sraAccessions: [], software: [], methodsText: "" },
      "a clinical retrospective study",
    );
    assert.equal(generic.pipelineId, "biomni-v1");
  });

  it("detects reproduction and reading intents deterministically", async () => {
    const { isPaperReproductionIntent, isPaperReadingIntent } = await import("../src/lib/literature/reproduce");
    assert.equal(isPaperReproductionIntent("复现这篇文献"), true);
    assert.equal(isPaperReproductionIntent("帮我重现这篇论文的分析"), true);
    assert.equal(isPaperReproductionIntent("复现"), true);
    assert.equal(isPaperReproductionIntent("画火山图"), false);
    assert.equal(isPaperReadingIntent("分析一下这篇文献讲了什么"), true);
    assert.equal(isPaperReadingIntent("总结这篇文章的方法"), true);
    assert.equal(isPaperReadingIntent("跑一个 bulk rna-seq"), false);
  });
});

describe("reproduction draft is confirm-gated and provenance-bound (DB)", () => {
  it("drafts a plan from the uploaded PDF without freezing or submitting", async () => {
    const prisma = new PrismaClient();
    const { ensureProject } = await import("../src/lib/hpc/jobs");
    const { draftPaperReproductionPlan } = await import("../src/lib/literature/reproduce");
    const { getPipeline } = await import("../src/lib/pipelines/catalog");
    await prisma.user.create({
      data: {
        id: "u-lit-repro",
        nickname: "lit3",
        orgName: "x",
        phone: "13900000773",
        wallet: { create: { availableFen: 20000, frozenFen: 0 } },
      },
    });
    const project = await ensureProject("u-lit-repro");
    // 合成 funding epoch：只写进这套测试自有的库，让起草能拿到 funding origin。
    // 真实路径钉死 deploymentId/verificationRecordId，测试里拿不到。
    const { insertRuntimeFundingEpoch } = await import("./fixtures/runtime-schema-setup");
    await insertRuntimeFundingEpoch(prisma, { userId: "u-lit-repro", projectId: project.id });
    const rel = join("u-lit-repro", project.id, "in", "tfeb_hcc_paper.pdf");
    const abs = join(blobsRoot(), rel);
    await mkdir(resolve(abs, ".."), { recursive: true });
    await writeFile(abs, PAPER_PDF);
    const file = await prisma.projectFile.create({
      data: {
        projectId: project.id,
        kind: "input",
        name: "tfeb_hcc_paper.pdf",
        relPath: rel,
        mime: "application/pdf",
        size: BigInt(PAPER_PDF.length),
        sha256: "lit-repro-sha",
      },
    });

    const result = await draftPaperReproductionPlan({
      userId: "u-lit-repro",
      projectId: project.id,
      pdf: { name: file.name, relPath: file.relPath, sha256: file.sha256, size: file.size },
      query: "复现这篇文献",
    });
    assert.equal(result.ok, true, result.ok ? "" : result.error);
    if (!result.ok) return;

    assert.equal(result.draft.pipelineId, "scrna-seq-v1");
    assert.ok(getPipeline(result.draft.pipelineId));
    const params = result.draft.spec.params as {
      source?: string;
      paper?: { doi?: string[]; geoAccessions?: string[]; sha256?: string; software?: string[] };
      methodsSummary?: string;
      mappingRationale?: string;
    };
    assert.equal(params.source, "paper-reproduction");
    assert.deepEqual(params.paper?.doi, ["10.1038/nature15393"]);
    assert.deepEqual(params.paper?.geoAccessions, ["GSE140228"]);
    assert.equal(params.paper?.sha256, "lit-repro-sha");
    assert.ok((params.paper?.software || []).includes("Seurat"));
    assert.ok(params.methodsSummary && params.methodsSummary.length > 0);
    assert.match(params.mappingRationale || "", /单细胞/);
    // Confirm gate: no job, no freeze from drafting.
    assert.equal(await prisma.job.count({ where: { userId: "u-lit-repro" } }), 0);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: "u-lit-repro" } });
    assert.equal(wallet.frozenFen, 0);
    assert.ok(result.draft.steps.length >= 3);
    assert.equal(result.draft.llmSteps, false); // no key configured in this suite
    await rm(abs, { force: true }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("fails readably when the PDF cannot be parsed", async () => {
    const prisma = new PrismaClient();
    const { ensureProject } = await import("../src/lib/hpc/jobs");
    const { draftPaperReproductionPlan } = await import("../src/lib/literature/reproduce");
    await prisma.user.create({
      data: { id: "u-lit-bad", nickname: "lit4", orgName: "x", phone: "13900000774" },
    });
    const project = await ensureProject("u-lit-bad");
    const rel = join("u-lit-bad", project.id, "in", "broken.pdf");
    const abs = join(blobsRoot(), rel);
    await mkdir(resolve(abs, ".."), { recursive: true });
    await writeFile(abs, Buffer.from("not really a pdf"));
    await prisma.projectFile.create({
      data: {
        projectId: project.id,
        kind: "input",
        name: "broken.pdf",
        relPath: rel,
        mime: "application/pdf",
        size: BigInt(17),
        sha256: "lit-broken-sha",
      },
    });
    const result = await draftPaperReproductionPlan({
      userId: "u-lit-bad",
      projectId: project.id,
      pdf: { name: "broken.pdf", relPath: rel, sha256: "lit-broken-sha", size: 17 },
      query: "复现这篇文献",
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error, /不是有效的 PDF/);
    await rm(abs, { force: true }).catch(() => undefined);
    await prisma.$disconnect();
  });
});

describe("engine reproduction branch (end to end, no LLM)", () => {
  it("drafts a confirm-gated reproduction plan when the user says 复现这篇文献", async () => {
    const prisma = new PrismaClient();
    const { runZhisheng } = await import("../src/lib/agent/engine");
    const { ensureProject } = await import("../src/lib/hpc/jobs");
    await prisma.user.create({
      data: {
        id: "u-lit-engine",
        nickname: "lit5",
        orgName: "x",
        phone: "13900000775",
        wallet: { create: { availableFen: 20000, frozenFen: 0 } },
      },
    });
    const project = await ensureProject("u-lit-engine");
    // 同 u-lit-repro：起草前先给这套自有库补一条 active 的合成 epoch。
    const { insertRuntimeFundingEpoch } = await import("./fixtures/runtime-schema-setup");
    await insertRuntimeFundingEpoch(prisma, { userId: "u-lit-engine", projectId: project.id });
    const rel = join("u-lit-engine", project.id, "in", "tfeb_hcc_paper.pdf");
    const abs = join(blobsRoot(), rel);
    await mkdir(resolve(abs, ".."), { recursive: true });
    await writeFile(abs, PAPER_PDF);
    await prisma.projectFile.create({
      data: {
        projectId: project.id,
        kind: "input",
        name: "tfeb_hcc_paper.pdf",
        relPath: rel,
        mime: "application/pdf",
        size: BigInt(PAPER_PDF.length),
        sha256: "lit-engine-sha",
      },
    });

    const out = await runZhisheng({ query: "复现这篇文献", userId: "u-lit-engine" });
    const planCard = out.cards.find((c) => c.kind === "plan");
    assert.ok(planCard, "expected a plan card");
    if (planCard?.kind !== "plan") return;
    assert.equal(planCard.plan.status, "draft");
    assert.equal(planCard.plan.pipelineId, "scrna-seq-v1");
    assert.ok(planCard.plan.steps.length >= 3);
    // Honest copy: draft only, confirm gate wording, no queue claims.
    assert.match(out.reply, /复现计划|起草/);
    assert.match(out.reply, /锁定|确认/);
    assert.doesNotMatch(out.reply, /已进入执行队列|正在提交分析网关|已扣费|已冻结/);
    // No billing side effects from drafting.
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: "u-lit-engine" } });
    assert.equal(wallet.frozenFen, 0);
    await rm(abs, { force: true }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("asks for the PDF when the user wants reproduction but none is uploaded", async () => {
    const prisma = new PrismaClient();
    const { runZhisheng } = await import("../src/lib/agent/engine");
    await prisma.user.create({
      data: {
        id: "u-lit-nopdf",
        nickname: "lit6",
        orgName: "x",
        phone: "13900000776",
        wallet: { create: { availableFen: 20000, frozenFen: 0 } },
      },
    });
    const out = await runZhisheng({ query: "复现这篇文献", userId: "u-lit-nopdf" });
    assert.match(out.reply, /上传|PDF/);
    assert.equal(out.cards.some((c) => c.kind === "plan"), false);
    assert.equal(await prisma.job.count({ where: { userId: "u-lit-nopdf" } }), 0);
    await prisma.$disconnect();
  });
});

const publicResolver = async () => [{ address: "93.184.216.34" }];

describe("biomni literature tools (native, stubbed network)", () => {
  const jsonResponse = (payload: unknown, text = "") =>
    ({ ok: true, status: 200, json: async () => payload, text: async () => text }) as unknown as typeof fetch;

  it("queries PubMed through the injected fetch", async () => {
    const { runBiomniTool } = await import("../src/lib/agent/biomni/registry");
    let called = 0;
    const stub = (async (url: string | URL | Request) => {
      called++;
      const u = String(url);
      if (u.includes("esearch")) {
        return jsonResponse({ esearchresult: { idlist: ["4012345", "4098765"] } });
      }
      if (u.includes("esummary")) {
        return jsonResponse({
          result: {
            "4012345": { title: "TFEB in HCC", pubdate: "2026 Jan", authors: [{ name: "Lin Y" }, { name: "Chen J" }], fulljournalname: "Nature" },
            "4098765": { title: "Lysosomal biogenesis", pubdate: "2025 Dec", authors: [], fulljournalname: "Cell" },
          },
        });
      }
      throw new Error("unexpected url " + u);
    }) as unknown as typeof fetch;
    const out = await runBiomniTool("query_pubmed", JSON.stringify({ query: "TFEB HCC", max_papers: 5 }), {
      fetchImpl: stub,
    });
    assert.equal(called, 2);
    assert.match(out, /PMID 4012345/);
    assert.match(out, /TFEB in HCC/);
    assert.match(out, /Nature/);
  });

  it("refuses a PubMed query without a term and touches no network", async () => {
    const { runBiomniTool } = await import("../src/lib/agent/biomni/registry");
    let called = false;
    const spy = (async () => {
      called = true;
      return jsonResponse({});
    }) as unknown as typeof fetch;
    const out = await runBiomniTool("query_pubmed", "{}", { fetchImpl: spy });
    // 校验的是「没有 query 就不许联网」，不是某个具体措辞：报错文案经历过一轮
    // 改写（现为「请先补充有效的 query；工具尚未执行或创建 A1 计划」），措辞再
    // 变也不该让这条护栏失效，所以只认「是错误」+「点名 query」。
    assert.match(out, /^错误：.*query/);
    assert.equal(called, false);
  });

  it("parses arXiv Atom results", async () => {
    const { runBiomniTool } = await import("../src/lib/agent/biomni/registry");
    const atom = [
      '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">',
      '<entry><id>http://arxiv.org/abs/2601.01234v1</id><title>BioAgent benchmark</title>',
      "<name>A Author</name><summary>We benchmark biomedical agents.</summary></entry>",
      "</feed>",
    ].join("");
    const out = await runBiomniTool("query_arxiv", JSON.stringify({ query: "biomedical agent" }), {
      fetchImpl: (async () => jsonResponse(null, atom)) as unknown as typeof fetch,
    });
    assert.match(out, /BioAgent benchmark/);
    assert.match(out, /arxiv\.org\/abs\/2601\.01234/);
  });

  it("strips an HTML page down to readable text", async () => {
    const { runBiomniTool } = await import("../src/lib/agent/biomni/registry");
    const html =
      "<html><head><title>t</title></head><body><nav>menu</nav>" +
      "<main><h1>GEO access</h1><p>GSE140228 is available.</p><script>alert(1)</script></main></body></html>";
    const out = await runBiomniTool("extract_url_content", JSON.stringify({ url: "https://example.org/paper" }), {
      fetchImpl: (async () => jsonResponse(null, html)) as unknown as typeof fetch,
      resolveHost: publicResolver,
    });
    assert.match(out, /GSE140228 is available/);
    assert.doesNotMatch(out, /alert|menu|<script>/);
  });

  it("still blocks a public-looking hostname that resolves to a private address", async () => {
    const { runBiomniTool } = await import("../src/lib/agent/biomni/registry");
    let called = false;
    const out = await runBiomniTool("extract_url_content", JSON.stringify({ url: "https://rebind.example.org/x" }), {
      fetchImpl: (async () => {
        called = true;
        return jsonResponse(null, "");
      }) as unknown as typeof fetch,
      resolveHost: async () => [{ address: "93.184.216.34" }, { address: "10.0.0.5" }],
    });
    assert.match(out, /不允许访问.*内网|特殊用途 IP/);
    assert.equal(called, false);
  });

  it("blocks loopback and private URLs before calling fetch", async () => {
    const { runBiomniTool } = await import("../src/lib/agent/biomni/registry");
    let called = false;
    const spy = (async () => {
      called = true;
      return jsonResponse(null, "");
    }) as unknown as typeof fetch;
    const out = await runBiomniTool("extract_url_content", JSON.stringify({ url: "http://127.0.0.1/admin" }), {
      fetchImpl: spy,
    });
    assert.match(out, /不允许访问.*内网|特殊用途 IP/);
    assert.equal(called, false);
  });

  it("blocks IPv4-mapped IPv6 loopback before calling fetch", async () => {
    const { runBiomniTool } = await import("../src/lib/agent/biomni/registry");
    let called = false;
    const spy = (async () => {
      called = true;
      return jsonResponse(null, "");
    }) as unknown as typeof fetch;
    const out = await runBiomniTool(
      "extract_url_content",
      JSON.stringify({ url: "http://[::ffff:127.0.0.1]/admin" }),
      { fetchImpl: spy },
    );
    assert.match(out, /不允许访问.*内网|特殊用途 IP/);
    assert.equal(called, false);
  });

  it("extracts a remote PDF through the URL tool", async () => {
    const { runBiomniTool } = await import("../src/lib/agent/biomni/registry");
    const out = await runBiomniTool(
      "extract_pdf_content",
      JSON.stringify({ url: "https://example.org/paper.pdf" }),
      {
        fetchImpl: (async () => {
          const res = {
            ok: true,
            status: 200,
            arrayBuffer: async () => PAPER_PDF.buffer.slice(PAPER_PDF.byteOffset, PAPER_PDF.byteOffset + PAPER_PDF.length),
            text: async () => "",
          };
          return res as unknown as typeof fetch;
        }) as unknown as typeof fetch,
        resolveHost: publicResolver,
      },
    );
    assert.match(out, /Single-cell atlas of TFEB-driven/);
    assert.match(out, /GSE140228/);
  });

  it("says so when the page carries no PDF link", async () => {
    const { runBiomniTool } = await import("../src/lib/agent/biomni/registry");
    const out = await runBiomniTool("extract_pdf_content", JSON.stringify({ url: "https://example.org/landing" }), {
      fetchImpl: (async () => jsonResponse(null, "<html><body><p>no pdf here</p></body></html>")) as unknown as typeof fetch,
      resolveHost: publicResolver,
    });
    assert.match(out, /没有找到 PDF 链接/);
  });

  it("never throws for any literature tool without network", async () => {
    const { runBiomniTool, biomniToolNames } = await import("../src/lib/agent/biomni/registry");
    const literature = biomniToolNames().filter((n) =>
      ["query_pubmed", "query_arxiv", "extract_url_content", "extract_pdf_content"].includes(n),
    );
    assert.equal(literature.length, 4);
    for (const name of literature) {
      const out = await runBiomniTool(name, "{}", {
        fetchImpl: (async () => {
          throw new Error("no network in tests");
        }) as unknown as typeof fetch,
      });
      assert.equal(typeof out, "string", name);
      assert.ok(out.length > 0, name);
    }
  });
});
