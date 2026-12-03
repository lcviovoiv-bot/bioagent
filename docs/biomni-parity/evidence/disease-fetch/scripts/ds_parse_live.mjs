// 首屏 CPU：外层 12 MB JSON.parse + 内层 payload 字符串再 parse（实测）
import fs from "node:fs";
const p = "E:/tmp/r4git/public/bioagent-apps/atlas/app-query-data.json";
const b = fs.readFileSync(p);
const t = b.toString("utf8");
let o;
for (let i = 0; i < 2; i++) o = JSON.parse(t);
const ts = [];
for (let i = 0; i < 7; i++) { const s = process.hrtime.bigint(); o = JSON.parse(t); ts.push(Number(process.hrtime.bigint() - s) / 1e6); }
ts.sort((a, b) => a - b);
const cell = Object.values(o[0].data.rows[0])[0];
console.log("outer parse median ms", ts[3].toFixed(1), "| file", b.length, "| AD cell chars", cell.length);
const ts2 = [];
for (let i = 0; i < 7; i++) { const s = process.hrtime.bigint(); JSON.parse(cell); ts2.push(Number(process.hrtime.bigint() - s) / 1e6); }
ts2.sort((a, b) => a - b);
console.log("inner parse median ms", ts2[3].toFixed(1));
console.log("total first-screen parse ms", (ts[3] + ts2[3]).toFixed(1));

// 回包序列化成本：S3 瘦身后必须 stringify 再塞进字符串
const t2 = JSON.parse(fs.readFileSync("E:/biomni-dive-20261118/data/_variants2/t2_dict.json", "utf8"));
const v0 = JSON.parse(fs.readFileSync("E:/biomni-dive-20261118/data/_ad-payload.json", "utf8"));
for (const [name, obj] of [["V0", v0], ["T2", t2]]) {
  for (let i = 0; i < 2; i++) JSON.stringify(obj);
  const t3 = [];
  for (let i = 0; i < 7; i++) { const s = process.hrtime.bigint(); JSON.stringify(obj); t3.push(Number(process.hrtime.bigint() - s) / 1e6); }
  t3.sort((a, b) => a - b);
  console.log(`${name} stringify median ms`, t3[3].toFixed(1));
}
