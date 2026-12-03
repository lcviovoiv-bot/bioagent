// Fetch specific workspace files by key through the public replay endpoint.
// usage: node tools/fetch-keys.mjs <share> <outDir> <key> [key...]
//        node tools/fetch-keys.mjs <share> <outDir> --from <listFile>
import fs from "node:fs";
import path from "node:path";

const [share, outDir, ...rest] = process.argv.slice(2);
if (!share || !outDir) {
  console.error("usage: node tools/fetch-keys.mjs <share> <outDir> <key...|--from list.txt>");
  process.exit(1);
}
let keys = rest;
if (rest[0] === "--from") {
  keys = fs.readFileSync(rest[1], "utf8").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

const API = `https://api.phylo.bio/v2/public/replays/${share}/swarm/workspace/url`;
fs.mkdirSync(outDir, { recursive: true });

let ok = 0;
let bytes = 0;
for (const key of keys) {
  try {
    const r = await fetch(`${API}?key=${encodeURIComponent(key)}&inline=false`);
    if (!r.ok) throw new Error(`url ${r.status}`);
    const { url } = await r.json();
    if (!url) throw new Error("no url");
    const b = await fetch(url);
    if (!b.ok) throw new Error(`s3 ${b.status}`);
    const buf = Buffer.from(await b.arrayBuffer());
    const dest = path.join(outDir, key);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    ok++;
    bytes += buf.length;
    console.log(`${String(buf.length).padStart(8)}  ${key}`);
  } catch (e) {
    console.log(`FAIL      ${key}  ${e.message}`);
  }
}
console.log(`\ndone ${ok}/${keys.length}, ${(bytes / 1024).toFixed(1)} KiB -> ${outDir}`);
