/**
 * WB-ADMIN-BROWSER-08 参考库真实后端 fixture 生成器。
 *
 * 生成一个本地隔离的参考库注册表目录（star / 2.7.11b），包含真实文件与
 * manifest.json。该 fixture 让真实后端 `/api/ops/references/star?version=2.7.11b
 * &manifestSha256=<hash>` 走通 `validateReferenceVersion`（完整内容校验）并返回
 * 8 字段脱敏投影，而不是任何 mock 响应。
 *
 * 敏感字段（source.uri / ownerScope / license.terms / files[].path）故意填成
 * 私有标记值，供浏览器证据断言「详情响应/渲染中不出现这些字段」。
 *
 * 运行（node，无 tsx）：
 *   node docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-2/browser/make-reference-fixture.mjs
 *
 * 输出：
 *   - fixtures/reference-registry/star/2.7.11b/index/star_index.bin
 *   - fixtures/reference-registry/star/2.7.11b/manifest.json
 *   - browser/reference-fixture-output.json（含 manifestSha256，供 list mock 注入）
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const registryRoot = join(here, "..", "fixtures", "reference-registry").replace(/\\/g, "/");
const versionDir = join(registryRoot, "star", "2.7.11b");
const indexDir = join(versionDir, "index");

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

// 合成索引文件内容：固定模式，重复到可辨识的大小（避免过大）。
const fileContent = Buffer.from(
  Array.from({ length: 4096 }, (_, i) => String.fromCharCode((i * 31 + 7) % 251)).join(""),
  "latin1",
);
const fileSha256 = sha256(fileContent);

const manifest = {
  schemaVersion: 1,
  resourceId: "star",
  version: "2.7.11b",
  source: {
    name: "STAR reference index",
    version: "2.7.11b",
    // 敏感字段：真实详情响应不得回传。
    uri: "s3://biogenius-secret-bucket/reference/star/2.7.11b/index.tar.gz",
    license: "non-commercial research use only",
  },
  species: "human",
  assembly: "GRCh38",
  annotationRelease: "GENCODE 44",
  index: {
    name: "star_index",
    version: "2.7.11b",
    builder: "STAR",
    parameters: { overhang: 100, sjdbOverhang: 99 },
  },
  compatibleTools: [{ id: "rna-quant", version: "1.0.0", indexName: "star_index", indexVersion: "2.7.11b", assembly: "GRCh38" }],
  files: [{ path: "index/star_index.bin", bytes: fileContent.length, sha256: fileSha256 }],
  runtime: { accelerator: "cpu", minimumMemoryBytes: 53687091200, minimumDiskBytes: 107374182400 },
  license: { status: "approved", terms: "non-commercial research use only" },
  // 敏感字段：真实详情响应不得回传。
  ownerScope: { kind: "project", projectId: "SECRET-PROJECT-999", ownerId: "SECRET-OWNER-777" },
  validation: {
    state: "available",
    checksumsVerifiedAt: "2026-10-23T00:00:00.000Z",
    toolValidatedAt: "2026-10-23T00:00:00.000Z",
    gpuValidatedAt: null,
    evidence: "synthetic browser-evidence checksum + tool smoke",
  },
};

// manifest.json 的字节必须与 referenceManifestHash 计算的原始字节完全一致。
const manifestText = JSON.stringify(manifest, null, 2);
const manifestSha256 = sha256(Buffer.from(manifestText, "utf8"));

mkdirSync(indexDir, { recursive: true });
writeFileSync(join(indexDir, "star_index.bin"), fileContent);
writeFileSync(join(versionDir, "manifest.json"), manifestText, "utf8");

const output = {
  registryRoot,
  resourceId: "star",
  version: "2.7.11b",
  manifestSha256,
  file: { path: "index/star_index.bin", bytes: fileContent.length, sha256: fileSha256 },
  sensitiveMarkers: {
    sourceUri: manifest.source.uri,
    ownerProjectId: manifest.ownerScope.projectId,
    ownerId: manifest.ownerScope.ownerId,
    licenseTerms: manifest.license.terms,
  },
};
writeFileSync(join(here, "reference-fixture-output.json"), JSON.stringify(output, null, 2), "utf8");
process.stdout.write(JSON.stringify(output, null, 2) + "\n");
