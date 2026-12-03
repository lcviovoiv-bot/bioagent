// T2 口径的"每行压缩字节"曲线
import fs from "node:fs";
import zlib from "node:zlib";
const rows = JSON.parse(fs.readFileSync("E:/biomni-dive-20261118/data/_variants2/t2_dict.json", "utf8")).rows;
const gz = (b) => zlib.gzipSync(b, { level: 9 }).length;
const br = (b) => zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_LGWIN]: 22 } }).length;
const counts = [79, 84, 93, 105, 116, 130, 131, 140, 147, 180, 215, 230, 280, 324];
const out = [];
console.log(["N", "raw", "gzip", "brotli", "gz/row", "br/row"].join("\t"));
for (const n of counts) {
  const b = Buffer.from(JSON.stringify(rows.slice(0, n)));
  const g = gz(b), r = br(b);
  out.push({ n, raw: b.length, gzip: g, brotli: r });
  console.log([n, b.length, g, r, (g / n).toFixed(0), (r / n).toFixed(0)].join("\t"));
}
fs.writeFileSync("E:/biomni-dive-20261118/data/_scale-curve-t2.json", JSON.stringify(out, null, 1));
