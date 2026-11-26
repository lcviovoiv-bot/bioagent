import fs from "node:fs";
const f = "E:/tmp/biomni-swarm-20261125/frontend/chunks/7597-735d142a3433f799.js";
const s = fs.readFileSync(f, "utf8");
const needles = ["/v2/public/replays/", "/swarm/", "workspace"];
for (const n of needles) {
  let i = -1, c = 0;
  while ((i = s.indexOf(n, i + 1)) !== -1 && c < 4) {
    c++;
    console.log(`\n=== [${n}] @${i}`);
    console.log(s.slice(Math.max(0, i - 700), i + 900));
  }
}
