import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultRoots,
  normalizeRelativePath,
  parseDataRef,
  resolveDataRef,
  toDataRef,
} from "@/lib/data-service/core";

const roots = {
  objectStore: "E:/biogenius/blobs/object-store",
  dataLake: "data/biomni-data-lake",
  reference: "/vol8/home/hnyy_lc/zhisheng-test/ref",
  knowledge: "data/knowledge",
};

test("解析四种根的 data:// 引用", () => {
  assert.deepEqual(parseDataRef("data://object-store/a/b.txt"), {
    kind: "object-store",
    relativePath: "a/b.txt",
  });
  assert.equal(parseDataRef("data://data-lake/snap/manifest.json").kind, "data-lake");
  assert.equal(parseDataRef("data://reference/human/GRCh38/star").kind, "reference");
  assert.equal(parseDataRef("data://knowledge/chunk/1").kind, "knowledge");
});

test("resolveDataRef 拼接根与相对路径", () => {
  const resolved = resolveDataRef("data://reference/human/GRCh38/star", roots);
  assert.equal(resolved.kind, "reference");
  assert.equal(resolved.root, "/vol8/home/hnyy_lc/zhisheng-test/ref");
  assert.equal(resolved.relativePath, "human/GRCh38/star");
  assert.equal(resolved.path, "/vol8/home/hnyy_lc/zhisheng-test/ref/human/GRCh38/star");
});

test("Windows 根路径统一成正斜杠且去掉尾部斜杠", () => {
  const resolved = resolveDataRef("data://object-store/x/y", { ...roots, objectStore: "E:\\bio\\store\\" });
  assert.equal(resolved.root, "E:/bio/store");
  assert.equal(resolved.path, "E:/bio/store/x/y");
});

test("路径穿越被拒绝", () => {
  assert.throws(() => parseDataRef("data://object-store/../secret"), /data_path_traversal/);
  assert.throws(() => parseDataRef("data://object-store/a/../../b"), /data_path_traversal/);
  assert.throws(() => normalizeRelativePath("./a"), /data_path_traversal/);
});

test("绝对路径与盘符被拒绝", () => {
  assert.throws(() => normalizeRelativePath("/etc/passwd"), /data_path_absolute/);
  assert.throws(() => normalizeRelativePath("C:/windows"), /data_path_windows_drive/);
});

test("空路径与未知根被拒绝", () => {
  assert.throws(() => normalizeRelativePath("   "), /data_path_empty/);
  assert.throws(() => parseDataRef("data://secrets/x"), /data_ref_unknown_root/);
  assert.throws(() => parseDataRef("file:///etc/passwd"), /data_ref_scheme/);
  assert.throws(() => parseDataRef("data://object-store"), /data_ref_missing_root/);
});

test("反斜杠与重复分隔符会归一化", () => {
  assert.equal(normalizeRelativePath("a\\b\\c"), "a/b/c");
  assert.equal(normalizeRelativePath("a//b///c"), "a/b/c");
});

test("toDataRef 与 parseDataRef 互逆", () => {
  const ref = toDataRef("data-lake", "snap/v1/manifest.json");
  assert.equal(ref, "data://data-lake/snap/v1/manifest.json");
  assert.deepEqual(parseDataRef(ref), { kind: "data-lake", relativePath: "snap/v1/manifest.json" });
});

test("defaultRoots 允许环境变量覆盖，缺省值稳定", () => {
  const defaults = defaultRoots({});
  assert.equal(defaults.objectStore, "blobs/object-store");
  assert.equal(defaults.dataLake, "data/biomni-data-lake");
  assert.equal(defaults.knowledge, "data/knowledge");
  assert.match(defaults.reference, /\/ref$/);

  const overridden = defaultRoots({ OBJECT_STORE_ROOT: "/srv/store", TIANHE_REF_ROOT: "/mnt/ref" });
  assert.equal(overridden.objectStore, "/srv/store");
  assert.equal(overridden.reference, "/mnt/ref");
});

test("空根配置 fail-closed", () => {
  assert.throws(() => resolveDataRef("data://knowledge/a", { ...roots, knowledge: "   " }), /data_root_empty/);
});
