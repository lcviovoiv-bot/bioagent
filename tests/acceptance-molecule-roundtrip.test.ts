/**
 * 验收 1 — 分子编辑器往返：`CCO` → 保存 → 重新打开 → 改成 `CCN` → 再保存 → 读回 `CCN`。
 *
 * 结论先说清楚，避免把「环境差异」当成「功能通过」：
 *
 * 1. **真跑到的**（Node 22 + `@rdkit/rdkit@2026.9.2` WASM）：
 *    - 产品保存路径上的三个真调用，逐字对齐 `src/components/workbench/MoleculeDialog.tsx:39-53`：
 *      `get_mol(molfile, '{"removeHs":true}')` → `is_valid()` / `get_num_atoms()`
 *      → `has_coords()` / `set_new_coords()` → `get_smiles()`；
 *    - molfile 由同一 WASM 的 `get_molblock()` 生成（V2000），这是 Ketcher
 *      `getMolfile("v2000")` 的等价产物：两者都是 V2000 molblock，产品随后只把它
 *      当成 `get_mol` 的输入；
 *    - 附件字节往返：真实 `POST /api/files` 上传 `.smi`，真实 `GET /api/files/[...path]`
 *      读回，断言 CCO/CCN 互不污染。
 *
 * 2. **验不到的**（只能线上/浏览器）：
 *    - Ketcher 编辑器本身的 `getMolfile("v2000")` 与「重新打开附件时编辑器还原」。
 *      `ketcher-standalone` 的 StructService 在 Node 下直接
 *      `ReferenceError: Worker is not defined`（本文件有一条断言把这个事实钉住），
 *      而 `MoleculeDialog.tsx` 是 `"use client"` + 引入 `ketcher-react/dist/index.css`，
 *      在 Node 里不可导入。
 *    - 因此「用户在画布上看到 CCO、点添加、再点开附件看到结构」这一段**没有本地证据**；
 *      本地证据只覆盖它背后的转换与存储。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";

const directory = mkdtempSync(join(tmpdir(), "accept-molecule-"));
const dbFile = join(directory, "molecule.db");
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + dbFile.replaceAll("\\", "/");

const OWNER = "u-accept-molecule";

let prisma: PrismaClient;
let token = "";
let uploadRoute: typeof import("../src/app/api/files/route");
let downloadRoute: typeof import("../src/app/api/files/[...path]/route");

/** The subset of the RDKit JS API this file uses. Typed locally, not from the package. */
type RdkitMol = {
  is_valid(): boolean;
  get_num_atoms(): number;
  has_coords(): number;
  set_new_coords(): void;
  get_smiles(): string;
  get_molblock(): string;
  delete(): void;
};
type Rdkit = {
  version(): string;
  get_mol(input: string, details?: string): RdkitMol | null;
};

let rdkit: Rdkit;

/**
 * Load the same WASM the browser loads, but with a Node-resolvable `locateFile`.
 *
 * The product's default is `new URL("@rdkit/rdkit/RDKit_minimal.wasm", import.meta.url)`,
 * which under Node resolves relative to this test file and points at a file that
 * does not exist (asserted below). That is an environment difference, not a bug:
 * in the Next bundle the specifier is rewritten. Tests must inject the real path.
 */
async function loadRdkit(): Promise<Rdkit> {
  const mod = (await import("@rdkit/rdkit")) as unknown as {
    default?: (options: unknown) => Promise<Rdkit>;
  } & ((options: unknown) => Promise<Rdkit>);
  const factory = mod.default ?? (mod as unknown as (options: unknown) => Promise<Rdkit>);
  // `import.meta.resolve` is rewritten by tsx's ESM shim; createRequire resolves
  // the same specifier through Node's real resolver, which is what we want here.
  const wasm = createRequire(import.meta.url).resolve("@rdkit/rdkit/RDKit_minimal.wasm");
  return factory({ locateFile: (file: string) => (file.endsWith(".wasm") ? wasm : file) });
}

function form(fields: Record<string, string | File>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  return data;
}

function uploadRequest(body: FormData): Request {
  return new Request("http://localhost/api/files", {
    method: "POST",
    headers: new Headers({ "x-auth-token": token }),
    body,
  });
}

function downloadRequest(relPath: string): Request {
  return new Request("http://localhost/api/files/" + relPath, {
    headers: new Headers({ "x-auth-token": token }),
  });
}

async function upload(name: string, content: string, type: string) {
  const response = await uploadRoute.POST(
    uploadRequest(form({ file: new File([content], name, { type }) })),
  );
  const text = await response.text();
  assert.equal(response.status, 200, text);
  return JSON.parse(text) as { file: { id: string; name: string; relPath: string }; duplicate: boolean };
}

async function readBack(relPath: string): Promise<string> {
  const response = await downloadRoute.GET(downloadRequest(relPath), {
    params: Promise.resolve({ path: relPath.split("/") }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  return response.text();
}

/** Atom symbols in the order the molblock lists them. Asserts the counts line is V2000. */
function atomSymbols(molblock: string): string[] {
  const lines = molblock.split("\n");
  const counts = lines[3] ?? "";
  assert.match(counts, /V2000/, "the saved structure must be a V2000 molblock, like Ketcher's getMolfile(\"v2000\")");
  const atomCount = Number.parseInt(counts.slice(0, 3).trim(), 10);
  const symbols: string[] = [];
  for (let i = 4; i < 4 + atomCount; i++) {
    symbols.push((lines[i] ?? "").trim().split(/\s+/)[3] ?? "");
  }
  return symbols;
}

function bondCount(molblock: string): number {
  const counts = molblock.split("\n")[3] ?? "";
  return Number.parseInt(counts.slice(3, 6).trim(), 10);
}

/**
 * The product's open path, verbatim from MoleculeDialog: a molfile goes in, a
 * SMILES comes out. Returns the canonical SMILES RDKit produces.
 */
function openMolfile(molblock: string): string {
  const molecule = rdkit.get_mol(molblock, JSON.stringify({ removeHs: true }));
  assert.ok(molecule, "get_mol must parse the saved molblock");
  try {
    assert.equal(molecule!.is_valid(), true);
    assert.ok(molecule!.get_num_atoms() > 0);
    if (molecule!.has_coords() !== 2) molecule!.set_new_coords();
    return molecule!.get_smiles();
  } finally {
    molecule!.delete();
  }
}

/** The product's save path: a SMILES is drawn into a structure, then exported as a molfile. */
function saveAsMolfile(smiles: string): string {
  const molecule = rdkit.get_mol(smiles);
  assert.ok(molecule, `get_mol must parse ${smiles}`);
  try {
    assert.equal(molecule!.is_valid(), true);
    if (molecule!.has_coords() !== 2) molecule!.set_new_coords();
    return molecule!.get_molblock();
  } finally {
    molecule!.delete();
  }
}

before(async () => {
  new DatabaseSync(dbFile).close();
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  prisma = new PrismaClient();
  await prisma.user.create({
    data: { id: OWNER, nickname: OWNER, orgName: "acceptance", phone: "13900009501" },
  });
  token = await (await import("../src/lib/auth")).createUserSession(OWNER);
  uploadRoute = await import("../src/app/api/files/route");
  downloadRoute = await import("../src/app/api/files/[...path]/route");
  rdkit = await loadRdkit();
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* OS reclaims */
  }
  try {
    rmSync(join(process.cwd(), "blobs", OWNER), { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

describe("RDKit 在 Node 下可用（不是缺包，也不是 WASM 找不到）", () => {
  it("WASM 初始化成功并报告版本", () => {
    assert.match(rdkit.version(), /^2026\.09\.2/);
    const mol = rdkit.get_mol("CCO");
    assert.ok(mol);
    assert.equal(mol!.is_valid(), true);
    assert.equal(mol!.get_num_atoms(), 3);
    mol!.delete();
  });

  it("产品的默认 locateFile 在 Node 下指向不存在的文件（所以测试必须注入真实路径）", () => {
    const productUrl = new URL("@rdkit/rdkit/RDKit_minimal.wasm", import.meta.url);
    assert.equal(productUrl.protocol, "file:");
    assert.equal(
      existsSync(fileURLToPath(productUrl)),
      false,
      "若这里变成 true，说明 import.meta.url 的解析行为变了，可改用产品默认路径",
    );
  });

  it("Ketcher 编辑器在 Node 下不可用：StructService 需要 Worker", async () => {
    const standalone = (await import("ketcher-standalone")) as unknown as {
      StandaloneStructServiceProvider: new () => {
        createStructService(): Promise<unknown>;
      };
    };
    const provider = new standalone.StandaloneStructServiceProvider();
    // 同步抛出（在返回 Promise 之前就 new IndigoService），所以用 throws 而不是 rejects。
    assert.throws(
      () => provider.createStructService(),
      (error: Error) => {
        assert.match(error.message, /Worker is not defined/);
        return true;
      },
      "这就是 Ketcher getMolfile 只能线上验的原因",
    );
  });
});

describe("CCO 往返：保存 → 重新打开", () => {
  it("CCO 的 molfile 读回规范化 SMILES 仍是 CCO，原子 C,C,O 与两条键不丢", () => {
    const molfile = saveAsMolfile("CCO");
    assert.deepEqual(atomSymbols(molfile), ["C", "C", "O"]);
    assert.equal(bondCount(molfile), 2);

    // 「重新打开附件」＝把这段 molblock 交给产品的打开路径。
    assert.equal(openMolfile(molfile), "CCO");

    // 再走一遍也不能漂移（保存→打开→保存→打开）。
    assert.equal(openMolfile(saveAsMolfile(openMolfile(molfile))), "CCO");
  });
});

describe("改成 CCN 再保存：读回 CCN，CCO 不被污染", () => {
  it("CCN 的 molfile 原子是 C,C,N，读回 SMILES 是 CCN", () => {
    const cco = saveAsMolfile("CCO");
    const ccn = saveAsMolfile("CCN");
    assert.deepEqual(atomSymbols(ccn), ["C", "C", "N"]);
    assert.deepEqual(atomSymbols(cco), ["C", "C", "O"]);
    assert.notEqual(cco, ccn, "两次保存必须是两份不同的 molblock");
    assert.equal(openMolfile(ccn), "CCN");
    assert.notEqual(openMolfile(ccn), openMolfile(cco));
  });

  it("先保存 CCO、再编辑成 CCN 保存后，CCO 的字节没有被改写", () => {
    const ccoFirst = saveAsMolfile("CCO");
    const before = ccoFirst;
    const ccn = saveAsMolfile("CCN");
    assert.equal(ccoFirst, before, "编辑 CCN 不能就地改写 CCO 的 molblock");
    assert.equal(openMolfile(ccoFirst), "CCO", "重新打开 CCO 仍是 CCO，而不是 CCN");
    assert.equal(openMolfile(ccn), "CCN");
  });
});

describe("附件字节往返（真实上传/下载路由）", () => {
  it("CCO 存为 .smi 后按 relPath 读回，内容逐字节一致", async () => {
    const body = "CCO\n";
    const { file } = await upload("molecule-cco.smi", body, "chemical/x-daylight-smiles");
    assert.equal(file.name, "molecule-cco.smi");
    assert.equal(await readBack(file.relPath), body);
  });

  it("再存 CCN：新附件 id 不同，读回 CCN，CCO 附件不被改写", async () => {
    const cco = await upload("molecule-cco.smi", "CCO\n", "chemical/x-daylight-smiles");
    const ccn = await upload("molecule-ccn.smi", "CCN\n", "chemical/x-daylight-smiles");
    assert.notEqual(cco.file.id, ccn.file.id);
    assert.notEqual(cco.file.relPath, ccn.file.relPath);
    assert.equal(await readBack(ccn.file.relPath), "CCN\n");
    assert.equal(await readBack(cco.file.relPath), "CCO\n");
  });

  it("A03 闭环：上传白名单已放行 .mol，molfile 附件可逐字节往返", async () => {
    const molBody = saveAsMolfile("CCO");
    const response = await uploadRoute.POST(
      uploadRequest(form({ file: new File([molBody], "molecule.mol", { type: "chemical/x-mdl-molfile" }) })),
    );
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.file.name, "molecule.mol");
    assert.equal(await readBack(data.file.relPath), molBody);
  });
});
