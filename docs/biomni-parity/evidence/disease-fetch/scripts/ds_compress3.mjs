// 修正版变体：压缩 + 解析实测
import fs from "node:fs";
import zlib from "node:zlib";

const DIR = "E:/biomni-dive-20261118/data/_variants2";
const gz = (b) => zlib.gzipSync(b, { level: 9 }).length;
const br = (b) => zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_LGWIN]: 22 } }).length;
const out = [];
console.log(["variant", "raw", "gzip", "brotli", "gz%", "br%", "parse_ms"].join("\t"));
for (const f of ["t1_nomv", "t2_dict", "t3_metric_prose_only"]) {
  const b = fs.readFileSync(`${DIR}/${f}.json`);
  const txt = b.toString("utf8");
  for (let i = 0; i < 3; i++) JSON.parse(txt);
  const ts = [];
  for (let i = 0; i < 9; i++) { const t = process.hrtime.bigint(); JSON.parse(txt); ts.push(Number(process.hrtime.bigint() - t) / 1e6); }
  ts.sort((a, b) => a - b);
  const rec = { variant: f, raw: b.length, gzip: gz(b), brotli: br(b), parse_ms: +ts[4].toFixed(1) };
  out.push(rec);
  console.log([f, rec.raw, rec.gzip, rec.brotli, (rec.gzip / rec.raw * 100).toFixed(1), (rec.brotli / rec.raw * 100).toFixed(1), rec.parse_ms].join("\t"));
}
// T3 主包：t2 去掉 metrics 文案（等价 t3_prose_split 减去 _metric_prose 字段）
const t2 = JSON.parse(fs.readFileSync(`${DIR}/t2_dict.json`, "utf8"));
const prose = JSON.parse(fs.readFileSync(`${DIR}/t3_metric_prose_only.json`, "utf8"));
t2.metrics.forEach((m, i) => m.__prose = i);
const main = JSON.parse(JSON.stringify(t2));
main.metrics.forEach((m) => delete m.__prose);
const mb = Buffer.from(JSON.stringify(main));
console.log(["T3_main(metrics无文案)", mb.length, gz(mb), br(mb)].join("\t"));
fs.writeFileSync("E:/biomni-dive-20261118/data/_variants2-compress.json", JSON.stringify({ rows: out, t3_main: { raw: mb.length, gzip: gz(mb), brotli: br(mb) } }, null, 1));
