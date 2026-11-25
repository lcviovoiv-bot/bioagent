// Download public replay artifacts by name via the presigned-url indirection.
// Never persists the presigned URL itself; records sha256 + size + name only.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const KEY = { r1: 'e0967dcbdf52481e8ce09892bf190be8', r2: '643d7f678f054848b66a3df33c839ab7', r3: '2c62339c302d43039099d0707d2d91dd' };
const R = 'E:/tmp/biomni-swarm-20261125';
const tag = process.argv[2];
const want = process.argv.slice(3);
const share = KEY[tag];
const res = JSON.parse(fs.readFileSync(`${R}/api/${tag}_results.json`, 'utf8'));
const outDir = path.join(R, 'artifacts', tag);
fs.mkdirSync(outDir, { recursive: true });

const manifest = [];
for (const r of res.results) {
  if (want.length && !want.some(w => r.name.includes(w))) continue;
  const meta = await (await fetch(`https://api.phylo.bio/v2/public/replays/share_${share}/files/${r.result_id}/download`)).json();
  if (!meta.download_url) { console.log(`FAIL ${r.name}`); continue; }
  const buf = Buffer.from(await (await fetch(meta.download_url)).arrayBuffer());
  const safe = r.name.replace(/[\\/]/g, '__');
  fs.writeFileSync(path.join(outDir, safe), buf);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  manifest.push({ name: r.name, bytes: buf.length, sha256: sha, message_id: r.message_id, session_id: r.session_id || null, created_at: r.created_at });
  console.log(`${buf.length.toLocaleString()}b  ${sha.slice(0, 12)}  ${r.name}`);
}
fs.writeFileSync(path.join(R, 'artifacts', `${tag}.sha256.json`), JSON.stringify(manifest, null, 1));
