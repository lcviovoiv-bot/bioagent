import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isReadOnlyRoot,
  listData,
  readBytes,
  readText,
  readTextSync,
  refFor,
  removeData,
  resolveDataPath,
  rootPath,
  rootsFromEnv,
  statData,
  writeBytes,
} from "@/lib/data-service/io";

async function tempRoots(t: { after: (fn: () => Promise<void>) => void }) {
  const base = await mkdtemp(join(tmpdir(), "biogenius-data-io-"));
  t.after(async () => {
    await rm(base, { recursive: true, force: true });
  });
  const roots = {
    objectStore: join(base, "object-store"),
    dataLake: join(base, "data-lake"),
    reference: join(base, "ref"),
    knowledge: join(base, "knowledge"),
  };
  await Promise.all(Object.values(roots).map((dir) => mkdir(dir, { recursive: true })));
  return { base, roots };
}

test("data:// 引用解析到对应根的绝对路径", async (t) => {
  const { roots } = await tempRoots(t);
  const resolved = resolveDataPath("data://object-store/user/project/a.bin", { roots });
  assert.equal(resolved.kind, "object-store");
  assert.equal(resolved.readOnly, false);
  assert.ok(resolved.abs.startsWith(roots.objectStore));
  assert.ok(resolved.abs.endsWith("a.bin"));
});

test("写入后可读回，stat 与 list 结果一致", async (t) => {
  const { roots } = await tempRoots(t);
  const written = await writeBytes("data://knowledge/doc/note.md", "# 标题\n正文", { roots });
  assert.equal(written, Buffer.byteLength("# 标题\n正文"));

  assert.equal(await readText("data://knowledge/doc/note.md", { roots }), "# 标题\n正文");
  assert.equal(readTextSync("data://knowledge/doc/note.md", { roots }), "# 标题\n正文");

  const info = await statData("data://knowledge/doc/note.md", { roots });
  assert.equal(info?.isFile, true);
  assert.equal(info?.sizeBytes, written);

  const entries = await listData("data://knowledge/doc", { roots });
  assert.deepEqual(entries.map((entry) => entry.name), ["note.md"]);
  assert.equal(entries[0].kind, "file");
  assert.equal(entries[0].sizeBytes, written);
});

test("原子写不留下临时文件", async (t) => {
  const { roots } = await tempRoots(t);
  await writeBytes("data://object-store/key.bin", Buffer.from([1, 2, 3]), { roots, atomic: true });
  const names = await readdir(roots.objectStore);
  assert.deepEqual(names, ["key.bin"]);
  assert.deepEqual([...(await readBytes("data://object-store/key.bin", { roots }))], [1, 2, 3]);
});

test("append 追加到已有对象", async (t) => {
  const { roots } = await tempRoots(t);
  await writeBytes("data://object-store/log.txt", "a", { roots });
  await writeBytes("data://object-store/log.txt", "b", { roots, append: true });
  assert.equal(await readText("data://object-store/log.txt", { roots }), "ab");
});

test("数据湖与参考库是只读根", async (t) => {
  const { roots } = await tempRoots(t);
  assert.equal(isReadOnlyRoot("data-lake"), true);
  assert.equal(isReadOnlyRoot("reference"), true);
  assert.equal(isReadOnlyRoot("knowledge"), false);

  await assert.rejects(() => writeBytes("data://data-lake/snap/v1/a.json", "{}", { roots }), /data_root_readonly:data-lake/);
  await assert.rejects(() => writeBytes("data://reference/human/GRCh38/manifest.json", "{}", { roots }), /data_root_readonly:reference/);
  await assert.rejects(() => removeData("data://data-lake/snap/v1/a.json", { roots }), /data_root_readonly:data-lake/);
});

test("读取只读根允许，写入才被拒绝", async (t) => {
  const { roots } = await tempRoots(t);
  await mkdir(join(roots.reference, "human", "GRCh38"), { recursive: true });
  await writeFile(join(roots.reference, "human", "GRCh38", "manifest.json"), '{"ok":true}');
  assert.equal(await readText("data://reference/human/GRCh38/manifest.json", { roots }), '{"ok":true}');
  assert.deepEqual(resolveDataPath("data://reference/human/GRCh38/manifest.json", { roots }).relativePath, "human/GRCh38/manifest.json");
});

test("越界引用在打开文件前被拒绝", async (t) => {
  const { roots } = await tempRoots(t);
  assert.throws(() => resolveDataPath("data://object-store/../secret", { roots }), /data_path_traversal/);
  assert.throws(() => refFor("knowledge", "a/../../b"), /data_path_traversal/);
  assert.throws(() => refFor("knowledge", "/etc/passwd"), /data_path_absolute/);
  assert.throws(() => refFor("knowledge", "C:/windows"), /data_path_windows_drive/);
  assert.throws(() => resolveDataPath("data://secrets/x", { roots }), /data_ref_unknown_root/);
});

test("缺失文件返回 null 而不是异常", async (t) => {
  const { roots } = await tempRoots(t);
  assert.equal(await statData("data://knowledge/missing.md", { roots }), null);
});

test("rootPath 返回整根目录", async (t) => {
  const { roots } = await tempRoots(t);
  assert.equal(rootPath("knowledge", { roots }), roots.knowledge);
  assert.equal(rootPath("data-lake", { roots }), roots.dataLake);
});

test("rootsFromEnv 沿用既有的环境变量名", () => {
  const roots = rootsFromEnv({
    OBJECT_STORE_ROOT: "/srv/objects",
    BIOMNI_DATA_LAKE_PATH: "/srv/lake",
    TIANHE_REF_ROOT: "/srv/ref",
    KNOWLEDGE_ROOT: "/srv/knowledge",
  });
  assert.deepEqual(roots, {
    objectStore: "/srv/objects",
    dataLake: "/srv/lake",
    reference: "/srv/ref",
    knowledge: "/srv/knowledge",
  });
});

test("rootsFromEnv 在缺省时回到 core 的默认值", () => {
  const roots = rootsFromEnv({});
  assert.equal(roots.objectStore, "blobs/object-store");
  assert.equal(roots.dataLake, "data/biomni-data-lake");
  assert.equal(roots.knowledge, "data/knowledge");
  assert.match(roots.reference, /\/ref$/);
});

test("BIOMNI_DATA_LAKE_ROOT 优先于既有的 BIOMNI_DATA_LAKE_PATH", () => {
  const roots = rootsFromEnv({ BIOMNI_DATA_LAKE_ROOT: "/srv/new", BIOMNI_DATA_LAKE_PATH: "/srv/old" });
  assert.equal(roots.dataLake, "/srv/new");
});

test("空根配置 fail-closed", async (t) => {
  const { roots } = await tempRoots(t);
  assert.throws(() => resolveDataPath("data://knowledge/a", { roots: { ...roots, knowledge: "   " } }), /data_root_empty/);
});
