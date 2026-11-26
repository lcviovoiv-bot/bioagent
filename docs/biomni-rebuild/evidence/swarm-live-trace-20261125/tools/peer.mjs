// Determine whether swarm channel messages are peer-to-peer or strictly parent<->child.
import fs from 'node:fs';
const R = 'E:/tmp/biomni-swarm-20261125';
for (const tag of ['r1', 'r2', 'r3']) {
  const tree = JSON.parse(fs.readFileSync(`${R}/api/${tag}_swarm_tree.json`, 'utf8'));
  const ch = JSON.parse(fs.readFileSync(`${R}/api/${tag}_channel_full.json`, 'utf8'));
  const parent = new Map(tree.nodes.map(n => [n.task_name, n.parent_session_id]));
  const nameById = new Map(tree.nodes.map(n => [n.session_id, n.task_name]));
  const ROOT_PARENT = tree.nodes[0]?.parent_session_id;

  let up = 0, down = 0, peer = 0, self = 0, rootInvolved = 0;
  const peerSamples = []; const questionSamples = [];
  for (const m of ch.messages) {
    if (m.from_task_id === m.to_task_id) { self++; continue; }
    const toIsParent = parent.get(m.from_task_name) === m.to_task_id;
    const fromIsParent = parent.get(m.to_task_name) === m.from_task_id;
    const rootIn = m.from_task_id === ROOT_PARENT || m.to_task_id === ROOT_PARENT;
    if (toIsParent) up++;
    else if (fromIsParent) down++;
    else if (rootIn) rootInvolved++;
    else { peer++; if (peerSamples.length < 8) peerSamples.push(m); }
    if (m.kind === 'question' && questionSamples.length < 6) questionSamples.push(m);
  }
  console.log(`\n=== ${tag}  channel=${ch.messages.length}`);
  console.log(`  child→parent(up)=${up}  parent→child(down)=${down}  root-involved(≠direct parent)=${rootInvolved}  peer(child↔child)=${peer}  self=${self}`);
  peerSamples.forEach(m => console.log(`   PEER [${m.kind}] ${m.from_task_name} → ${m.to_task_name}: ${String(m.body).replace(/\s+/g, ' ').slice(0, 200)}`));
  questionSamples.forEach(m => console.log(`   Q [${m.kind}] ${m.from_task_name} → ${m.to_task_name}: ${String(m.body).replace(/\s+/g, ' ').slice(0, 200)}`));

  // who the root talks to, and whether root is a "hub" for notes
  const rootMsgs = ch.messages.filter(m => m.from_task_id === ROOT_PARENT || m.to_task_id === ROOT_PARENT);
  console.log(`  root-involved messages: ${rootMsgs.length} (${(100 * rootMsgs.length / ch.messages.length).toFixed(1)}%)`);

  // time span + rate
  const ts = ch.messages.map(m => Date.parse(m.created_at)).filter(Boolean).sort((a, b) => a - b);
  if (ts.length) console.log(`  channel span: ${new Date(ts[0]).toISOString()} → ${new Date(ts[ts.length - 1]).toISOString()} (${((ts[ts.length - 1] - ts[0]) / 3600000).toFixed(2)}h)`);

  // concurrency from started/finished pairs per task
  const open = new Map(); const ivs = [];
  for (const m of ch.messages) {
    if (m.kind === 'started') open.set(m.from_task_id, Date.parse(m.created_at));
    if (m.kind === 'finished' && open.has(m.from_task_id)) { ivs.push([open.get(m.from_task_id), Date.parse(m.created_at)]); open.delete(m.from_task_id); }
  }
  const evts = [];
  ivs.forEach(([s, e]) => { evts.push([s, 1]); evts.push([e, -1]); });
  evts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, peak = 0, peakAt = 0;
  for (const [t, d] of evts) { cur += d; if (cur > peak) { peak = cur; peakAt = t; } }
  console.log(`  closed intervals=${ivs.length}, unclosed=${open.size}, PEAK concurrency=${peak} at ${peak ? new Date(peakAt).toISOString() : '-'}`);
  if (open.size) console.log(`  unclosed tasks: ${[...open.keys()].slice(0, 5).join(', ')}${open.size > 5 ? ' …' : ''}`);
}
