import fs from "node:fs";

const OUT = "E:/tmp/biomni-swarm-20261125/workspace";
fs.mkdirSync(OUT, { recursive: true });

const REPLAYS = {
  r1: "share_e0967dcbdf52481e8ce09892bf190be8",
  r2: "share_643d7f678f054848b66a3df33c839ab7",
  r3: "share_2c62339c302d43039099d0707d2d91dd",
};

async function list(share, path) {
  const u = `https://api.phylo.bio/v2/public/replays/${share}/swarm/workspace${path ? `?path=${encodeURIComponent(path)}` : ""}`;
  const r = await fetch(u, { headers: { "User-Agent": "ws-walk" } });
  if (r.status !== 200) throw new Error(`${r.status} ${path}`);
  return await r.json();
}

for (const [tag, share] of Object.entries(REPLAYS)) {
  const all = [];
  const queue = [""];
  let reqs = 0;
  const seen = new Set();
  while (queue.length) {
    const p = queue.shift();
    if (seen.has(p)) continue;
    seen.add(p);
    let j;
    try { j = await list(share, p); } catch (e) { console.log(`  SKIP ${p}: ${e.message}`); continue; }
    reqs++;
    for (const d of j.folders || []) queue.push(p ? `${p}/${d}` : d);
    for (const f of j.files || []) all.push({ path: p ? `${p}/${f.name}` : f.name, size: f.size, mtime: f.last_modified });
  }
  all.sort((a, b) => String(a.mtime).localeCompare(String(b.mtime)));
  fs.writeFileSync(`${OUT}/${tag}.json`, JSON.stringify(all, null, 1), "utf8");
  const dirs = new Set(all.map((x) => x.path.includes("/") ? x.path.slice(0, x.path.lastIndexOf("/")) : "(root)"));
  console.log(`${tag}: files=${all.length} dirs=${dirs.size} requests=${reqs} span=${all[0]?.mtime} -> ${all[all.length - 1]?.mtime}`);
}
