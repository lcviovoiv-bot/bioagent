// 变体压缩 + JSON.parse 实测（AD 单条）
import fs from "node:fs";
import zlib from "node:zlib";

const DIR = "E:/biomni-dive-20261118/data/_variants";
const V0 = "E:/biomni-dive-20261118/data/_ad-payload.json";
const files = [["V0_full", V0], ...fs.readdirSync(DIR).sort().map((f) => [f.replace(".json", ""), `${DIR}/${f}`])];

const gz = (b) => zlib.gzipSync(b, { level: 9 }).length;
const br = (b) => zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_LGWIN]: 22 } }).length;

const out = [];
console.log(["variant", "raw", "gzip", "brotli", "parse_ms(median)"].join("\t"));
for (const [name, p] of files) {
  const b = fs.readFileSync(p);
  const txt = b.toString("utf8");
  // 预热
  for (let i = 0; i < 3; i++) JSON.parse(txt);
  const ts = [];
  for (let i = 0; i < 9; i++) {
    const t = process.hrtime.bigint();
    JSON.parse(txt);
    ts.push(Number(process.hrtime.bigint() - t) / 1e6);
  }
  ts.sort((a, b) => a - b);
  const med = ts[Math.floor(ts.length / 2)];
  const rec = { variant: name, raw: b.length, gzip: gz(b), brotli: br(b), parse_ms_median: +med.toFixed(1) };
  out.push(rec);
  console.log([name, rec.raw, rec.gzip, rec.brotli, rec.parse_ms_median].join("\t"));
}
fs.writeFileSync("E:/biomni-dive-20261118/data/_variants-compress.json", JSON.stringify(out, null, 1));
