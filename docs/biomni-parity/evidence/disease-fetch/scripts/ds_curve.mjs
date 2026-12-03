// 压缩率随规模的变化：对 AD rows 取前 N 行压缩，得到"每行压缩字节"曲线，
// 用于给 21 个只有行数、没有 body 的疾病做有依据的外推。
import fs from "node:fs";
import zlib from "node:zlib";

const rows = JSON.parse(fs.readFileSync("E:/biomni-dive-20261118/data/_split/rows_full.json", "utf8"));
const gz = (b) => zlib.gzipSync(b, { level: 9 }).length;
const br = (b) => zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_LGWIN]: 22 } }).length;
const enc = (o) => Buffer.from(JSON.stringify(o), "utf8");

const counts = [79, 84, 93, 105, 116, 130, 131, 140, 147];
const out = [];
console.log(["N", "raw", "gzip", "brotli", "gz/row", "br/row", "br%"].join("\t"));
for (const n of counts) {
  const b = enc(rows.slice(0, n));
  const g = gz(b), r = br(b);
  out.push({ n, raw: b.length, gzip: g, brotli: r, gz_per_row: g / n, br_per_row: r / n });
  console.log([n, b.length, g, r, (g / n).toFixed(0), (r / n).toFixed(0), (r / b.length * 100).toFixed(2)].join("\t"));
}
fs.writeFileSync("E:/biomni-dive-20261118/data/_scale-curve.json", JSON.stringify(out, null, 1));

// ===== 瘦身后（V3 口径）的规模曲线 =====
const v3 = JSON.parse(fs.readFileSync("E:/biomni-dive-20261118/data/_variants/v3_dict.json", "utf8"));
const v3rows = v3.rows;
console.log("\n== V3 (瘦身后) ==");
console.log(["N", "raw", "gzip", "brotli", "gz/row", "br/row"].join("\t"));
const out2 = [];
for (const n of counts) {
  const b = enc(v3rows.slice(0, n));
  const g = gz(b), r = br(b);
  out2.push({ n, raw: b.length, gzip: g, brotli: r });
  console.log([n, b.length, g, r, (g / n).toFixed(0), (r / n).toFixed(0)].join("\t"));
}
fs.writeFileSync("E:/biomni-dive-20261118/data/_scale-curve-v3.json", JSON.stringify(out2, null, 1));
