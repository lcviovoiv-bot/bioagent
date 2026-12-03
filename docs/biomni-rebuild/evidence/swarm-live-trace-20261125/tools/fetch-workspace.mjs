import fs from "node:fs";
import path from "node:path";

const SHARE = process.argv[2] || "share_2c62339c302d43039099d0707d2d91dd";
const TAG = process.argv[3] || "r3";
const OUT = "E:/tmp/biomni-swarm-20261125/artifacts/ws-" + TAG;
const API = `https://api.phylo.bio/v2/public/replays/${SHARE}/swarm/workspace/url`;
const WS = `https://api.phylo.bio/v2/public/replays/${SHARE}/swarm/workspace`;

async function j(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return r.json();
}

async function list(dir = "") {
  const j1 = await j(dir ? `${WS}?path=${encodeURIComponent(dir)}` : WS);
  let out = (j1.files || []).map((f) => f.key || (dir ? `${dir}/${f.name}` : f.name));
  for (const sub of j1.folders || []) {
    const child = dir ? `${dir}/${sub}` : sub;
    out = out.concat(await list(child));
  }
  return out;
}

const keys = await list();
console.log("keys:", keys.length);
fs.mkdirSync(OUT, { recursive: true });
let ok = 0, bytes = 0;
for (const k of keys) {
  try {
    const { url } = await j(`${API}?key=${encodeURIComponent(k)}&inline=false`);
    const r = await fetch(url);
    if (!r.ok) throw new Error(`S3 ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    const dest = path.join(OUT, k);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    ok++; bytes += buf.length;
    console.log(`${String(buf.length).padStart(8)}  ${k}`);
  } catch (e) {
    console.log(`FAIL  ${k}  ${e.message}`);
  }
}
console.log(`\ndone ${ok}/${keys.length} files, ${(bytes / 1048576).toFixed(2)} MB -> ${OUT}`);
