// 扫描 Atlas 词表中"键值完全相同"的自映射条目（会触发 MutationObserver 自激循环的那类）。
// 用法:
//   cd E:/tmp/r4git
//   node --import tsx scripts/r4a-scan-vocab.mjs <词表文件> "<文件说明>" > out.json
//
// 输出字段: file / fileLabel / sha256 / totalEntries / selfMapCount / selfMap / trimSelfCount / trimSelf /
//           shortKeysExcludedByFilter / invalidValues
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

const target = resolve(process.argv[2] ?? "src/components/workbench/biomni/atlas/atlas-zh.ts");
const label = process.argv[3] ?? "未标注";
const bytes = await readFile(target);
const sha256 = createHash("sha256").update(bytes).digest("hex");

const mod = await import(pathToFileURL(target).href);
const table = mod.ATLAS_ZH ?? mod.default?.ATLAS_ZH ?? mod.default;
const entries = Object.entries(table);

const selfMap = entries.filter(([k, v]) => k === v);
const trimSelf = entries.filter(([k, v]) => k !== v && k.trim() === v.trim());
const shortKey = entries.filter(([k]) => k.length <= 1);
const nonString = entries.filter(([, v]) => typeof v !== "string" || !v);

console.log(JSON.stringify({
  file: target,
  fileLabel: label,
  sha256,
  bytes: bytes.length,
  totalEntries: entries.length,
  selfMapCount: selfMap.length,
  selfMap,
  trimSelfCount: trimSelf.length,
  trimSelf,
  shortKeysExcludedByFilter: shortKey.map(([k]) => k),
  invalidValues: nonString,
}, null, 2));
