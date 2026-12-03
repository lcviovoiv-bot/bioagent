import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import {
  classifyCloudLink,
  CLOUD_PROVIDERS,
  isCloudProvider,
  MAX_BUCKET_KEYS,
  MAX_IMPORT_FILES,
  MAX_LINK_IMPORTS,
  toImportView,
} from "../src/lib/cloud-storage/types";
import {
  cancelImport,
  CloudImportError,
  readImportJob,
  createImportJob,
  listActiveImports,
  parseImportFiles,
  parseImportLinks,
  parseTargetPath,
} from "../src/lib/cloud-storage/contract";
import { parseBucketRequest } from "../src/lib/cloud-storage/bucket";

/**
 * A06 · 云存储导入族契约（INV-03 §E1-1 / E1-2 / §4.1–4.2 / §4.8）。
 *
 * 断言的是「形状」而不是「实现」：这些字段名一旦变化，前端按上游 schema
 * 写的解析就会整包失效，所以它们必须被钉死在测试里。
 */

test("A06-CS1: 连接态只有 connected 布尔，绝不出现 requires_reauthorization", () => {
  // 遍历 cloud-storage 的源码而不是某个导出：字段是否被引入是**全族**的
  // 约束（INV-03 §E1-2 明确「引入它会让前后端语义不对齐」）。
  const root = join(process.cwd(), "src");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (full.endsWith(".ts") || full.endsWith(".tsx")) files.push(full);
    }
  };
  walk(join(root, "lib", "cloud-storage"));
  walk(join(root, "app", "api", "cloud-storage"));
  assert.ok(files.length >= 10, `expected the cloud-storage family, got ${files.length}`);
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    // 注释里可以提到它（本文档要解释「为什么不用」），代码里不行。
    const code = text
      .split("\n")
      .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line))
      .join("\n");
    assert.equal(code.includes("requires_reauthorization"), false, `${file} 引入了 requires_reauthorization`);
  }
});

test("A06-CS2: provider 枚举与上游一致（3 个 OAuth + s3 链接型）", () => {
  assert.deepEqual(
    CLOUD_PROVIDERS.map((provider) => provider.id),
    ["google_drive", "dropbox", "box", "s3"],
  );
  assert.equal(isCloudProvider("google_drive"), true);
  assert.equal(isCloudProvider("onedrive"), false);
  assert.equal(isCloudProvider(""), false);
});

test("A06-CS3: 链接形态由 hostname + X-Amz-* 判定", () => {
  assert.equal(classifyCloudLink("https://drive.google.com/file/d/abc/view"), "google_drive");
  assert.equal(classifyCloudLink("https://docs.google.com/spreadsheets/d/abc"), "google_drive");
  assert.equal(classifyCloudLink("https://www.dropbox.com/s/abc/f.fastq?dl=0"), "dropbox");
  assert.equal(classifyCloudLink("https://mybucket.s3.amazonaws.com/a.fastq?X-Amz-Signature=x"), "s3_presigned");
  assert.equal(classifyCloudLink("https://mybucket.s3.amazonaws.com/a.fastq"), "s3_bucket");
  assert.equal(classifyCloudLink("https://cos.ap-guangzhou.myqcloud.com/a.fastq"), "s3_bucket");
  assert.equal(classifyCloudLink("https://example.com/a.fastq"), "unknown");
  assert.equal(classifyCloudLink("s3://bucket/key"), "unknown");
  assert.equal(classifyCloudLink("not a url"), "unknown");
  assert.equal(classifyCloudLink("file:///etc/passwd"), "unknown");
});

test("A06-CS4: import 请求体只接受 picker 的形状（无 folder_id / ids[]）", () => {
  const files = parseImportFiles([
    { file_id: "f1", name: "a.fastq", size: 10, mime_type: "text/plain", is_folder: false },
    { file_id: "f2", name: "dir", size: 0, is_folder: true },
  ]);
  // 目录条目在解析阶段就被丢掉：它们不是导入目标，子项会各自成条。
  assert.equal(files.length, 1);
  assert.equal(files[0].name, "a.fastq");
  assert.equal(files[0].is_folder, false);

  for (const bad of [[], "x", null, undefined]) {
    assert.throws(() => parseImportFiles(bad), (error: unknown) => error instanceof CloudImportError);
  }
  assert.throws(
    () => parseImportFiles(Array.from({ length: MAX_IMPORT_FILES + 1 }, (_, i) => ({ file_id: `f${i}`, name: "a", size: 1 }))),
    (error: unknown) => error instanceof CloudImportError && error.code === "too_many_files",
  );
  // `name` 是展示名，不是落盘路径（落盘名由服务端按 sha256 生成），所以
  // 这里做**清洗**而不是拒绝：`../x` 必须退化成 `x`，绝不能保留穿越段。
  for (const [raw, expected] of [["../x", "x"], ["a/b", "b"], ["a\\b", "b"], [".hidden", "hidden"], ["  ", "file-1"]] as const) {
    const parsed = parseImportFiles([{ file_id: "f", name: raw, size: 1 }]);
    assert.equal(parsed[0].name, expected, `name ${JSON.stringify(raw)}`);
  }
});

test("A06-CS5: target_path 只接受相对分段，深度与段长受限", () => {
  assert.deepEqual(parseTargetPath(""), []);
  assert.deepEqual(parseTargetPath(undefined), []);
  assert.deepEqual(parseTargetPath("in/2026"), ["in", "2026"]);
  assert.deepEqual(parseTargetPath("/in/2026/"), ["in", "2026"]);
  for (const bad of ["../etc", "in/../../x", "C:/x", "in//x", "a\u0000b", 5, {}]) {
    assert.throws(() => parseTargetPath(bad), (error: unknown) => error instanceof CloudImportError, `bad: ${String(bad)}`);
  }
});

test("A06-CS6: 链接导入上限 20 条，未知链接立刻拒（不建任务再报错）", () => {
  const links = parseImportLinks([
    { url: "https://drive.google.com/file/d/1/view", name: "a" },
    { url: "https://drive.google.com/file/d/1/view" },
  ]);
  assert.equal(links.length, 1, "duplicate URLs collapse");

  assert.throws(
    () => parseImportLinks(Array.from({ length: MAX_LINK_IMPORTS + 1 }, (_, i) => ({ url: `https://drive.google.com/file/d/${i}/view` }))),
    (error: unknown) => error instanceof CloudImportError && error.code === "too_many_links",
  );
  assert.throws(
    () => parseImportLinks([{ url: "https://example.com/a" }]),
    (error: unknown) => error instanceof CloudImportError && error.code === "unsupported_link",
  );
  assert.throws(() => parseImportLinks([]), (error: unknown) => error instanceof CloudImportError);
});

test("A06-CS7: import 只回 import_id —— 轮询快照用 done 布尔收口", () => {
  const importId = createImportJob({
    userId: "user_a06",
    provider: "s3",
    projectId: "proj_a06",
    targetSegments: [],
    files: [{ ref: "https://b.s3.amazonaws.com/a?X-Amz-Signature=1", name: "a.fastq", size: 4 }],
  });
  assert.match(importId, /^imp_/);
  const job = readImportJob(importId);
  assert.ok(job);
  const view = toImportView({
    id: job.id,
    files: job.files.map(() => ({ name: "a.fastq", status: "pending" as const, percent: 0, file_id: "", s3_path: "", size: 4, folder_name: "" })),
    errors: [],
  });
  assert.deepEqual(Object.keys(view).sort(), ["done", "files", "import_id"]);
  assert.equal(view.done, false);

  const doneView = toImportView({
    id: "imp_x",
    files: [{ name: "a", status: "completed", percent: 100, file_id: "f", s3_path: "p", size: 4, folder_name: "" }],
    errors: [],
  });
  assert.equal(doneView.done, true);
  // failed / skipped 也算「结束」：否则前端会永远轮询一个再也不会变的快照。
  for (const status of ["failed", "skipped"] as const) {
    assert.equal(toImportView({ id: "i", files: [{ name: "a", status, percent: 0, file_id: "", s3_path: "", size: 0, folder_name: "" }], errors: [] }).done, true);
  }
});

test("A06-CS8: imports/active 不传 import_id 时返回该用户全部活跃导入（跨页恢复）", () => {
  const first = createImportJob({
    userId: "user_resume",
    provider: "s3",
    projectId: "proj_resume",
    targetSegments: [],
    files: [{ ref: "https://b.s3.amazonaws.com/a?X-Amz-Signature=1", name: "a", size: 1 }],
  });
  const second = createImportJob({
    userId: "user_resume",
    provider: "s3",
    projectId: "proj_resume",
    targetSegments: [],
    files: [{ ref: "https://b.s3.amazonaws.com/b?X-Amz-Signature=1", name: "b", size: 1 }],
  });
  const ids = listActiveImports("user_resume").map((job) => job.import_id);
  assert.ok(ids.includes(first) && ids.includes(second), "both active imports are visible");
  // 带 import_id 只回一条。
  assert.deepEqual(listActiveImports("user_resume", second).map((job) => job.import_id), [second]);
  // 别人的 import_id 拿不到任何东西（不泄露存在性）。
  assert.deepEqual(listActiveImports("user_other", second), []);

  // DELETE 语义：取消后不再出现在活跃列表里（任务仍在，但已是终态）。
  assert.equal(cancelImport("user_resume", first), true);
  assert.equal(cancelImport("user_other", second), false);
  const afterCancel = listActiveImports("user_resume").find((job) => job.import_id === first);
  assert.equal(afterCancel?.done, true, "cancel 是终态，快照必须 done");
  assert.equal(afterCancel?.files.every((file) => file.status !== "pending"), true);
});

test("A06-CS9: 列桶强制分页，绝不照抄上游 max_keys=50000", () => {
  const parsed = parseBucketRequest({ url: "https://bucket.s3.amazonaws.com/prefix/", max_keys: 100000 });
  assert.equal(parsed.bucket, "bucket");
  assert.equal(parsed.prefix, "prefix/");
  assert.ok(parsed.maxKeys <= MAX_BUCKET_KEYS, `maxKeys must be capped, got ${parsed.maxKeys}`);

  const fallback = parseBucketRequest({ url: "https://bucket.s3.amazonaws.com/" });
  assert.ok(fallback.maxKeys > 0 && fallback.maxKeys <= MAX_BUCKET_KEYS);
  // 非法 max_keys 回到默认而不是报错：上游把它当「客户端提示」，不是校验。
  for (const bad of [-1, 0, "abc", Number.NaN]) {
    const clamped = parseBucketRequest({ url: "https://bucket.s3.amazonaws.com/", max_keys: bad });
    assert.ok(clamped.maxKeys > 0 && clamped.maxKeys <= MAX_BUCKET_KEYS, `bad max_keys ${String(bad)}`);
  }

  for (const bad of [{}, { url: "not-a-url" }, { url: "ftp://bucket/x" }, { url: "https://drive.google.com/drive/folders/x" }]) {
    assert.throws(() => parseBucketRequest(bad as Record<string, unknown>), undefined, `bad: ${JSON.stringify(bad)}`);
  }
});
