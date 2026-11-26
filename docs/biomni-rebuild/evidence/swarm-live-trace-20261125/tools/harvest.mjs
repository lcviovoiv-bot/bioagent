// Harvest public replay trajectories (anonymous). Saves per-session messages + computes metrics.
// Usage: node harvest.mjs <r1|r2|r3> [maxSessions] [filterRegex]
import fs from 'node:fs';
import path from 'node:path';

const KEY = { r1: 'e0967dcbdf52481e8ce09892bf190be8', r2: '643d7f678f054848b66a3df33c839ab7', r3: '2c62339c302d43039099d0707d2d91dd' };
const tag = process.argv[2];
const shareId = `share_${KEY[tag]}`;
const maxSessions = Number(process.argv[3] || 9999);
const filter = process.argv[4] ? new RegExp(process.argv[4], 'i') : null;
const ROOT = 'E:/tmp/biomni-swarm-20261125';
const outDir = path.join(ROOT, 'sessions', tag);
fs.mkdirSync(outDir, { recursive: true });

const tree = JSON.parse(fs.readFileSync(path.join(ROOT, 'api', `${tag}_swarm_tree.json`), 'utf8'));
const nodes = tree.nodes;
const byId = new Map(nodes.map(n => [n.session_id, n]));
const depthOf = id => { let d = 0, cur = byId.get(id); while (cur && byId.has(cur.parent_session_id)) { d++; cur = byId.get(cur.parent_session_id); } return d; };

let targets = nodes;
if (filter) targets = nodes.filter(n => filter.test(n.task_name || '') || filter.test(n.session_name || '') || filter.test(n.role || ''));
// always include roots and keep breadth-first order
targets = targets.slice(0, maxSessions);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const fetchJson = async (url, tries = 3) => {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { accept: 'application/json' } });
      if (r.status === 200) return await r.json();
      if (r.status === 404) return { __status: 404 };
      await sleep(600 * (i + 1));
    } catch { await sleep(800 * (i + 1)); }
  }
  return { __status: 'failed' };
};

const results = [];
let done = 0;
const queue = [...targets];
const workers = Array.from({ length: 4 }, async () => {
  while (queue.length) {
    const n = queue.shift();
    const file = path.join(outDir, `${n.session_id}.json`);
    let data;
    if (fs.existsSync(file)) data = JSON.parse(fs.readFileSync(file, 'utf8'));
    else {
      data = await fetchJson(`https://api.phylo.bio/v2/public/replays/${shareId}/messages?session_id=${n.session_id}&limit=500`);
      fs.writeFileSync(file, JSON.stringify(data));
      await sleep(250);
    }
    const msgs = data.messages || [];
    const times = msgs.map(m => Date.parse(m.created_at)).filter(t => !isNaN(t));
    const toolNames = {};
    const resultFiles = [];
    let chars = 0;
    for (const m of msgs) {
      chars += (m.content || '').length;
      for (const tc of (m.tool_calls || [])) {
        const nm = tc.tool_name || tc.name || tc.function?.name || '?';
        toolNames[nm] = (toolNames[nm] || 0) + 1;
      }
      if (m.tool_name) toolNames[m.tool_name] = (toolNames[m.tool_name] || 0) + 1;
      for (const f of (m.result_files || [])) resultFiles.push(f.file_name || f.name || f.file_id || JSON.stringify(f).slice(0, 80));
    }
    results.push({
      session_id: n.session_id, parent: n.parent_session_id, task_name: n.task_name,
      depth: depthOf(n.session_id), status: n.session_status, role: n.role,
      todos: `${n.todos_done}/${n.todos_total}`, builds_on: n.builds_on,
      msgs: msgs.length, total: data.total, chars,
      first: times.length ? new Date(Math.min(...times)).toISOString() : null,
      last: times.length ? new Date(Math.max(...times)).toISOString() : null,
      span_s: times.length ? Math.round((Math.max(...times) - Math.min(...times)) / 1000) : null,
      toolNames, resultFiles: resultFiles.slice(0, 40), resultFileCount: resultFiles.length,
    });
    done++;
    if (done % 10 === 0) console.log(`[${tag}] ${done}/${targets.length}`);
  }
});
await Promise.all(workers);

fs.writeFileSync(path.join(ROOT, 'api', `${tag}_sessions_index.json`), JSON.stringify(results, null, 1));

// concurrency from [first,last] intervals
const iv = results.filter(r => r.first).map(r => [Date.parse(r.first), Date.parse(r.last)]).sort((a, b) => a[0] - b[0]);
let peak = 0, cur = 0, peakAt = null;
const evts = [];
iv.forEach(([s, e]) => { evts.push([s, 1]); evts.push([e, -1]); });
evts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
for (const [t, d] of evts) { cur += d; if (cur > peak) { peak = cur; peakAt = t; } }
console.log(JSON.stringify({
  tag, sessions: results.length, treeNodes: nodes.length, truncated: tree.truncated,
  peakConcurrentIntervalOverlap: peak, peakAt: peakAt ? new Date(peakAt).toISOString() : null,
  totalResultFiles: results.reduce((a, r) => a + r.resultFileCount, 0),
}, null, 1));
