// Correct concurrency: started(down) targets to_task_id; finished(up) originates from from_task_id.
import fs from 'node:fs';
const R = 'E:/tmp/biomni-swarm-20261125';
for (const tag of ['r1', 'r2', 'r3']) {
  const ch = JSON.parse(fs.readFileSync(`${R}/api/${tag}_channel_full.json`, 'utf8'));
  const msgs = ch.messages;
  const open = new Map(); const ivs = []; let orphanFinish = 0;
  for (const m of msgs) {
    const t = Date.parse(m.created_at);
    if (m.kind === 'started') { if (!open.has(m.to_task_id)) open.set(m.to_task_id, t); }
    else if (m.kind === 'finished') {
      if (open.has(m.from_task_id)) { ivs.push([open.get(m.from_task_id), t, m.from_task_id]); open.delete(m.from_task_id); }
      else orphanFinish++;
    }
  }
  const evts = [];
  ivs.forEach(([s, e]) => { evts.push([s, 1]); evts.push([e, -1]); });
  evts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, peak = 0, peakAt = 0;
  for (const [t, d] of evts) { cur += d; if (cur > peak) { peak = cur; peakAt = t; } }
  const durs = ivs.map(([s, e]) => (e - s) / 1000).sort((a, b) => a - b);
  const med = durs.length ? durs[Math.floor(durs.length / 2)] : 0;
  console.log(`${tag}: started=${msgs.filter(m => m.kind === 'started').length} finished=${msgs.filter(m => m.kind === 'finished').length} paired=${ivs.length} orphanFinish=${orphanFinish} stillOpen=${open.size}`);
  console.log(`   PEAK concurrency=${peak} at ${peak ? new Date(peakAt).toISOString() : '-'} | median task duration=${med}s | p90=${durs.length ? durs[Math.floor(durs.length * 0.9)] : 0}s`);
  // buckets of 1 min: distribution of concurrency over time
  const t0 = evts.length ? evts[0][0] : 0, t1 = evts.length ? evts[evts.length - 1][0] : 0;
  const buckets = new Map();
  let i = 0, c = 0;
  for (let t = t0; t <= t1; t += 60000) {
    while (i < evts.length && evts[i][0] <= t) { c += evts[i][1]; i++; }
    buckets.set(Math.round((t - t0) / 60000), c);
  }
  console.log(`   per-minute concurrency: ${[...buckets.values()].join(' ')}`);
}
