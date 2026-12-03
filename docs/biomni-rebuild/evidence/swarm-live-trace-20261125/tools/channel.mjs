// Paginate the full swarm channel (anonymous) for all three replays.
import fs from 'node:fs';
const KEY = { r1: 'e0967dcbdf52481e8ce09892bf190be8', r2: '643d7f678f054848b66a3df33c839ab7', r3: '2c62339c302d43039099d0707d2d91dd' };
const R = 'E:/tmp/biomni-swarm-20261125';
const sleep = ms => new Promise(r => setTimeout(r, ms));

for (const [tag, id] of Object.entries(KEY)) {
  let all = [], before = null, pages = 0;
  while (pages < 60) {
    const q = before ? `?before=${before}` : '';
    const r = await fetch(`https://api.phylo.bio/v2/public/replays/share_${id}/swarm/channel${q}`, { headers: { accept: 'application/json' } });
    if (r.status !== 200) { console.log(`${tag} page${pages} status=${r.status}`); break; }
    const p = await r.json();
    const msgs = p.messages || [];
    all.push(...msgs); pages++;
    if (!p.has_older || !msgs.length) break;
    before = msgs[0].message_id;
    await sleep(200);
  }
  // dedupe by id, keep chronological
  const seen = new Set();
  const uniq = all.filter(m => !seen.has(m.message_id) && seen.add(m.message_id))
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  fs.writeFileSync(`${R}/api/${tag}_channel_full.json`, JSON.stringify({ count: uniq.length, pages, messages: uniq }, null, 1));

  const kinds = {}; const edges = new Map(); let cross = 0;
  const parentOf = new Map();
  for (const m of uniq) {
    kinds[m.kind] = (kinds[m.kind] || 0) + 1;
    const k = `${m.from_task_name} → ${m.to_task_name}`;
    edges.set(k, (edges.get(k) || 0) + 1);
  }
  // detect non-parent edges: group by from_task and count distinct recipients
  const recips = new Map();
  uniq.forEach(m => { if (!recips.has(m.from_task_name)) recips.set(m.from_task_name, new Set()); recips.get(m.from_task_name).add(m.to_task_name); });
  const multi = [...recips.entries()].filter(([, s]) => s.size > 1);
  console.log(`\n${tag}: ${uniq.length} channel messages in ${pages} pages; kinds=${JSON.stringify(kinds)}; distinct edges=${edges.size}`);
  console.log(`  senders=${recips.size}; senders writing to >1 recipient: ${multi.length}`);
  multi.slice(0, 6).forEach(([k, s]) => console.log(`   ${k} → ${[...s].slice(0, 5).join(', ')} (${s.size})`));
}
