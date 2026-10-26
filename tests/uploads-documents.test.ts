/**
 * Word / Excel upload + extraction.
 *
 * The middle pane promises 「拖拽即可上传」 and the agent promises it can read
 * what was uploaded. Two things have to hold for that to be true: the server
 * must accept .docx/.xlsx at all (they used to be rejected by the extension
 * allowlist), and the extracted text must actually reach the model through a
 * read-only tool. These tests pin both, plus the guards: a non-zip file, an
 * unsupported legacy extension, and a row whose relPath escapes the blobs root.
 */

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import JSZip from "jszip";
import ExcelJS from "exceljs";

const fixtureRoot = mkdtempSync(join(tmpdir(), "uploads-documents-test-"));
const dbFile = join(fixtureRoot, "test.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
const previous = { cwd: process.cwd(), databaseUrl: process.env.DATABASE_URL };
const clients: PrismaClient[] = [];
let appPrisma: typeof import("../src/lib/db").prisma;
process.env.DATABASE_URL = dbUrl;

function createTestClient() {
  const client = new PrismaClient();
  clients.push(client);
  return client;
}

import {
  extractDocumentText,
  isDocxFilename,
  isDocumentFilename,
  isPptxFilename,
  isXlsxFilename,
} from "../src/lib/uploads/documents";
import { OK_UPLOAD_EXTS } from "../src/lib/uploads/strategy";

function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Build a real .docx (OOXML is a zip with word/document.xml) via mammoth's own zip dep. */
async function makeDocx(paragraphs: string[]): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  );
  zip
    .folder("_rels")!
    .file(
      ".rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    );
  zip
    .folder("word")!
    .file(
      "document.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs
        .map((p) => `<w:p><w:r><w:t xml:space="preserve">${xmlEscape(p)}</w:t></w:r></w:p>`)
        .join("")}</w:body></w:document>`,
    );
  return zip.generateAsync({ type: "nodebuffer" });
}

async function makeXlsx(sheets: Array<{ name: string; rows: string[][] }>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    for (const row of s.rows) ws.addRow(row);
  }
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

/** Build a real .pptx: slides are `ppt/slides/slideN.xml` with `<a:t>` runs. */
async function makePptx(slides: Array<{ lines: string[]; notes?: string[] }>): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>`,
  );
  slides.forEach((slide, i) => {
    const n = i + 1;
    zip
      .folder("ppt")!
      .folder("slides")!
      .file(
        `slide${n}.xml`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>${slide.lines
          .map((l) => `<a:p><a:r><a:t>${xmlEscape(l)}</a:t></a:r></a:p>`)
          .join("")}</p:spTree></p:cSld></p:sld>`,
      );
    if (slide.notes?.length) {
      zip
        .folder("ppt")!
        .folder("notesSlides")!
        .file(
          `notesSlide${n}.xml`,
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><a:p><a:t>${n}</a:t></a:p>${slide.notes
            .map((l) => `<a:p><a:r><a:t>${xmlEscape(l)}</a:t></a:r></a:p>`)
            .join("")}</p:spTree></p:cSld></p:notes>`,
        );
    }
  });
  return zip.generateAsync({ type: "nodebuffer" });
}

describe("extractDocumentText · Word", () => {
  it("extracts the body text of a .docx", async () => {
    const buf = await makeDocx(["样本登记表", "样本 A1 · 处理组", "样本 A2 · 对照组"]);
    const result = await extractDocumentText(buf, "登记表.docx");
    assert.equal(result.ok, true, result.error);
    assert.match(result.text, /样本登记表/);
    assert.match(result.text, /样本 A1/);
    assert.match(result.text, /对照组/);
    assert.equal(result.truncated, false);
  });

  it("flags truncation instead of silently cutting the document", async () => {
    // 11 chars × 200 = ~2200 chars, comfortably past the 1000-char ceiling below.
    const buf = await makeDocx(["这是一段很长的正文内容".repeat(200)]);
    const result = await extractDocumentText(buf, "长文.docx", { maxChars: 1000 });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.truncated, true);
    assert.ok(result.text.length <= 1000);
  });

  it("refuses a file whose bytes are not a zip container", async () => {
    const result = await extractDocumentText(Buffer.from("plain text, not a docx"), "伪装.docx");
    assert.equal(result.ok, false);
    assert.match(result.error || "", /不是有效的 \.docx/);
  });

  it("reports an empty document rather than an empty success", async () => {
    const buf = await makeDocx([]);
    const result = await extractDocumentText(buf, "空.docx");
    assert.equal(result.ok, false);
    assert.match(result.error || "", /没有可抽取的正文/);
  });
});

describe("extractDocumentText · Excel", () => {
  it("expands each worksheet into a headed TSV block", async () => {
    const buf = await makeXlsx([
      { name: "样本", rows: [["sample", "group"], ["A1", "treat"], ["A2", "control"]] },
      { name: "分组说明", rows: [["treat", "处理组"]] },
    ]);
    const result = await extractDocumentText(buf, "台账.xlsx");
    assert.equal(result.ok, true, result.error);
    assert.match(result.text, /### 工作表：样本/);
    assert.match(result.text, /sample\tgroup/);
    assert.match(result.text, /A1\ttreat/);
    assert.match(result.text, /### 工作表：分组说明/);
    assert.match(result.text, /treat\t处理组/);
    assert.equal(result.truncated, false);
  });

  it("caps the rows it shows and says so", async () => {
    const rows = Array.from({ length: 700 }, (_, i) => [`s${i}`, String(i)]);
    const buf = await makeXlsx([{ name: "大表", rows }]);
    const result = await extractDocumentText(buf, "大表.xlsx");
    assert.equal(result.ok, true, result.error);
    assert.equal(result.truncated, true, "700 rows exceed the per-sheet cap");
    assert.ok(!result.text.includes("s699"), "rows past the cap must not be shown");
  });

  it("refuses a file whose bytes are not a zip container", async () => {
    const result = await extractDocumentText(Buffer.from("id,value\n1,2\n"), "伪装.xlsx");
    assert.equal(result.ok, false);
    assert.match(result.error || "", /不是有效的 \.xlsx/);
  });
});

describe("extractDocumentText · PowerPoint", () => {
  it("expands each slide with its text and speaker notes", async () => {
    const buf = await makePptx([
      { lines: ["项目汇报", "智生云算 · 2026 Q3"] },
      { lines: ["分析方法", "Bulk RNA-Seq 全流程"], notes: ["重点强调比对率门槛"] },
    ]);
    const result = await extractDocumentText(buf, "汇报.pptx");
    assert.equal(result.ok, true, result.error);
    assert.match(result.text, /### 第 1 页/);
    assert.match(result.text, /项目汇报/);
    assert.match(result.text, /### 第 2 页/);
    assert.match(result.text, /Bulk RNA-Seq 全流程/);
    assert.match(result.text, /（备注）重点强调比对率门槛/);
    // The notes page's placeholder text is the slide number, not content.
    assert.ok(!result.text.includes("（备注）2"), "the slide-number placeholder must be dropped");
    assert.equal(result.truncated, false);
  });

  it("keeps slide order numeric, not lexicographic", async () => {
    const slides = Array.from({ length: 11 }, (_, i) => ({ lines: [`第${i + 1}页内容`] }));
    const buf = await makePptx(slides);
    const result = await extractDocumentText(buf, "多页.pptx");
    assert.equal(result.ok, true, result.error);
    // "slide10" sorts before "slide2" as a string; the numeric sort must hold.
    assert.ok(
      result.text.indexOf("第2页内容") < result.text.indexOf("第10页内容"),
      "slide 2 must come before slide 10",
    );
  });

  it("caps the slides it shows and says so", async () => {
    const slides = Array.from({ length: 70 }, (_, i) => ({ lines: [`页 ${i + 1}`] }));
    const buf = await makePptx(slides);
    const result = await extractDocumentText(buf, "长稿.pptx");
    assert.equal(result.ok, true, result.error);
    assert.equal(result.truncated, true, "70 slides exceed the 60-slide cap");
    assert.ok(!result.text.includes("### 第 70 页"), "slides past the cap must not be shown");
  });

  it("notes a slide that carries no text instead of dropping it", async () => {
    const buf = await makePptx([{ lines: [] }, { lines: ["有文字"] }]);
    const result = await extractDocumentText(buf, "图多.pptx");
    assert.equal(result.ok, true, result.error);
    assert.match(result.text, /### 第 1 页/);
    assert.match(result.text, /本页无文本/);
  });

  it("refuses a file whose bytes are not a zip container", async () => {
    const result = await extractDocumentText(Buffer.from("not a pptx"), "伪装.pptx");
    assert.equal(result.ok, false);
    assert.match(result.error || "", /不是有效的 \.pptx/);
  });
});

describe("extractDocumentText · routing", () => {
  it("names the legacy formats it cannot read", async () => {
    const result = await extractDocumentText(Buffer.from("x"), "旧表格.xls");
    assert.equal(result.ok, false);
    assert.match(result.error || "", /只支持 \.docx \/ \.xlsx \/ \.pptx/);
  });

  it("classifies filenames case-insensitively", () => {
    assert.equal(isDocxFilename("Plan.DOCX"), true);
    assert.equal(isXlsxFilename("data.XLSX"), true);
    assert.equal(isPptxFilename("deck.PPTX"), true);
    assert.equal(isDocumentFilename("plan.docx"), true);
    assert.equal(isDocumentFilename("deck.pptx"), true);
    assert.equal(isDocumentFilename("plan.pdf"), false);
    assert.equal(isDocxFilename("plan.doc"), false, "legacy .doc is not supported");
    assert.equal(isPptxFilename("deck.ppt"), false, "legacy .ppt is not supported");
  });
});

describe("upload allowlist", () => {
  it("accepts OOXML and still rejects the legacy binary formats", () => {
    assert.equal(OK_UPLOAD_EXTS.has(".docx"), true);
    assert.equal(OK_UPLOAD_EXTS.has(".xlsx"), true);
    assert.equal(OK_UPLOAD_EXTS.has(".pptx"), true);
    assert.equal(OK_UPLOAD_EXTS.has(".doc"), false);
    assert.equal(OK_UPLOAD_EXTS.has(".xls"), false);
    assert.equal(OK_UPLOAD_EXTS.has(".ppt"), false);
  });

  it("stores a .pptx through the real upload gate and rejects a .ppt", async () => {
    const { saveDirectUpload, UploadError } = await import("../src/lib/uploads/session");
    const prisma = createTestClient();
    const user = await prisma.user.create({
      data: {
        id: "u-ppt-gate",
        nickname: "ppt",
        orgName: "x",
        phone: "13900000079",
        wallet: { create: { availableFen: 0, frozenFen: 0 } },
      },
    });

    const pptx = await makePptx([{ lines: ["汇报标题"] }]);
    const saved = await saveDirectUpload({
      userId: user.id,
      file: new File([new Uint8Array(pptx)], "汇报.pptx", {
        type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      }),
    });
    assert.equal(saved.file.name, "汇报.pptx");

    await assert.rejects(
      () =>
        saveDirectUpload({
          userId: user.id,
          file: new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])], "旧汇报.ppt", {
            type: "application/vnd.ms-powerpoint",
          }),
        }),
      (e: unknown) => e instanceof UploadError,
    );
    await prisma.$disconnect();
  });

  it("stores a .docx through the real upload gate and rejects a .doc", async () => {
    const { saveDirectUpload, UploadError } = await import("../src/lib/uploads/session");
    const prisma = createTestClient();
    const user = await prisma.user.create({
      data: {
        id: "u-doc-gate",
        nickname: "doc",
        orgName: "x",
        phone: "13900000077",
        wallet: { create: { availableFen: 0, frozenFen: 0 } },
      },
    });

    const docx = await makeDocx(["项目方案", "第一步：建库"]);
    const saved = await saveDirectUpload({
      userId: user.id,
      file: new File([new Uint8Array(docx)], "方案.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    });
    assert.equal(saved.file.name, "方案.docx");

    await assert.rejects(
      () =>
        saveDirectUpload({
          userId: user.id,
          file: new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])], "旧方案.doc", { type: "application/msword" }),
        }),
      (e: unknown) => e instanceof UploadError,
    );
    await prisma.$disconnect();
  });
});

describe("read_uploaded_document tool", () => {
  it("returns the document text to the model and refuses escapes", async () => {
    const { runDataTool } = await import("../src/lib/agent/data-tools");
    const { writeBlob } = await import("../src/lib/files");
    const prisma = createTestClient();

    const user = await prisma.user.create({
      data: {
        id: "u-doc-tool",
        nickname: "tool",
        orgName: "x",
        phone: "13900000078",
        wallet: { create: { availableFen: 0, frozenFen: 0 } },
      },
    });
    const project = await prisma.project.create({ data: { userId: user.id, name: "p" } });

    const docx = await makeDocx(["实验方案", "测序深度 30x"]);
    const relPath = `${user.id}/${project.id}/in/scheme.docx`;
    await writeBlob(relPath.split("/"), docx);
    await prisma.projectFile.create({
      data: {
        projectId: project.id,
        kind: "input",
        name: "方案.docx",
        relPath,
        mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size: BigInt(docx.length),
        sha256: "a".repeat(64),
        uploadMethod: "direct",
      },
    });

    const text = await runDataTool("read_uploaded_document", JSON.stringify({ name: "方案.docx" }), {
      projectId: project.id,
    });
    assert.match(text, /Word 文档「方案\.docx」/);
    assert.match(text, /测序深度 30x/);

    const listing = await runDataTool("list_uploaded_files", "{}", { projectId: project.id });
    assert.match(listing, /read_uploaded_document/, "the listing must point the model at the reader");

    // A row whose relPath escapes the blobs root must never be read.
    await prisma.projectFile.create({
      data: {
        projectId: project.id,
        kind: "input",
        name: "逃逸.docx",
        relPath: "../../../outside.docx",
        mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size: 10n,
        sha256: "b".repeat(64),
        uploadMethod: "direct",
      },
    });
    const escaped = await runDataTool("read_uploaded_document", JSON.stringify({ name: "逃逸.docx" }), {
      projectId: project.id,
    });
    assert.match(escaped, /路径越界/);

    const unknown = await runDataTool("read_uploaded_document", JSON.stringify({ name: "没有这个.docx" }), {
      projectId: project.id,
    });
    assert.match(unknown, /项目里没有名为/);
    await prisma.$disconnect();
  });

  it("reads a dropped .pptx through the same tool", async () => {
    const { runDataTool } = await import("../src/lib/agent/data-tools");
    const { writeBlob } = await import("../src/lib/files");
    const prisma = createTestClient();

    const user = await prisma.user.create({
      data: {
        id: "u-ppt-tool",
        nickname: "ppttool",
        orgName: "x",
        phone: "13900000080",
        wallet: { create: { availableFen: 0, frozenFen: 0 } },
      },
    });
    const project = await prisma.project.create({ data: { userId: user.id, name: "p" } });

    const pptx = await makePptx([{ lines: ["实验设计"], notes: ["备用方案写在备注里"] }]);
    const relPath = `${user.id}/${project.id}/in/deck.pptx`;
    await writeBlob(relPath.split("/"), pptx);
    await prisma.projectFile.create({
      data: {
        projectId: project.id,
        kind: "input",
        name: "汇报.pptx",
        relPath,
        mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        size: BigInt(pptx.length),
        sha256: "c".repeat(64),
        uploadMethod: "direct",
      },
    });

    const listing = await runDataTool("list_uploaded_files", "{}", { projectId: project.id });
    assert.match(listing, /PowerPoint 演示文稿/);

    const text = await runDataTool("read_uploaded_document", JSON.stringify({ name: "汇报.pptx" }), {
      projectId: project.id,
    });
    assert.match(text, /PowerPoint 演示文稿「汇报\.pptx」/);
    assert.match(text, /实验设计/);
    assert.match(text, /备用方案写在备注里/);
    await prisma.$disconnect();
  });
});

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbFile);
  try { db.exec("PRAGMA user_version=0"); } finally { db.close(); }
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  ({ prisma: appPrisma } = await import("../src/lib/db"));
  await import("../src/lib/uploads/session");
  await import("../src/lib/agent/data-tools");
  process.chdir(fixtureRoot);
});

after(async () => {
  try {
    await Promise.all([...clients.map((client) => client.$disconnect()), appPrisma?.$disconnect()]);
  } finally {
    process.chdir(previous.cwd);
    if (previous.databaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous.databaseUrl;
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});
