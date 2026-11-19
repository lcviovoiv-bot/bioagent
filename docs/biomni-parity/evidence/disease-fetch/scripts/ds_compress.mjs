// 压缩实测：gzip -9 与 brotli q11（Node 内置 zlib），逐个切片/组合输出字节。
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const DIR = "E:/biomni-dive-20261118/data";
const SPLIT = path.join(DIR, "_split");
const FIELDS = path.join(DIR, "_fields");

const gz = (b) => zlib.gzipSync(b, { level: 9 }).length;
const br = (b) => zlib.brotliCompressSync(b, {
  params: {
    [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
    [zlib.constants.BROTLI_PARAM_LGWIN]: 22,
  },
}).length;

const files = [];
for (const d of [SPLIT, FIELDS]) {
  if (!fs.existsSync(d)) continue;
  for (const f of fs.readdirSync(d)) if (f.endsWith(".json")) files.push(path.join(d, f));
}
const rows = [];
for (const f of files.sort()) {
  const b = fs.readFileSync(f);
  rows.push({ file: path.basename(f), raw: b.length, gzip: gz(b), brotli: br(b) });
}
console.log(["file", "raw", "gzip", "brotli", "gz%", "br%"].join("\t"));
for (const r of rows) {
  console.log([r.file, r.raw, r.gzip, r.brotli, (r.gzip / r.raw * 100).toFixed(1), (r.brotli / r.raw * 100).toFixed(1)].join("\t"));
}
fs.writeFileSync(path.join(DIR, "_compress.json"), JSON.stringify(rows, null, 1));

// 线上现状：public 下 12MB 快照
const live = "E:/tmp/r4git/public/bioagent-apps/atlas/app-query-data.json";
const lb = fs.readFileSync(live);
console.log([`LIVE ${path.basename(live)}`, lb.length, gz(lb), br(lb), (gz(lb) / lb.length * 100).toFixed(1), (br(lb) / lb.length * 100).toFixed(1)].join("\t"));
