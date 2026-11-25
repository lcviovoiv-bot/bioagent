// Self-check: recompute every headline number in README.md from data/ and assert.
// Usage: node verify-claims.mjs
import fs from 'node:fs';
import path from 'node:path';

const D = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const load = f => JSON.parse(fs.readFileSync(path.join(D, 'data', f), 'utf8'));
const tree = t => load(`${t}_swarm_tree.json`);
const root = t => load(`${t}.json`);
const res = t => load(`${t}_results.json`);
const ch = t => load(`${t}_channel_full.json`);

const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
let pass = 0, fail = 0;
const eq = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  got=${JSON.stringify(got)}${ok ? '' : ' want=' + JSON.stringify(want)}`);
};

// ---- r1
const t1 = tree('r1'), r1 = root('r1'), s1 = res('r1'), c1 = ch('r1');
const p1 = t1.swarm_plan.tasks;
eq('r1 plan tasks', p1.length, 110);
eq('r1 plan all kind=task', [...new Set(p1.map(t => t.kind || 'task'))], ['task']);
eq('r1 nodes', t1.nodes.length, 500);
eq('r1 truncated', t1.truncated, true);
const byId1 = new Map(t1.nodes.map(n => [n.session_id, n]));
const depth = id => { let d = 0, cur = byId1.get(id); while (cur && byId1.has(cur.parent_session_id)) { d++; cur = byId1.get(cur.parent_session_id); } return d; };
const hist = {}; t1.nodes.forEach(n => { const v = depth(n.session_id); hist[v] = (hist[v] || 0) + 1; });
eq('r1 depth histogram', hist, { 0: 10, 1: 92, 2: 398 });
const nodeNames = new Set(t1.nodes.map(n => n.task_name.trim()));
const absent = p1.map(t => t.name).filter(n => !nodeNames.has(n.trim()));
eq('r1 plan tasks with no session', absent.length, 8);
const kgs = s1.results.filter(r => r.name.startsWith('knowledge-graphs/')).map(r => r.name.split('/')[1].replace('.html', ''));
eq('r1 KG artifacts', kgs.length, 100);
eq('r1 absent-but-artifacted', absent.filter(n => kgs.includes(slug(n))).length, 8);
eq('r1 results total', s1.total, 104);
eq('r1 results session_id all empty', [...new Set(s1.results.map(r => r.session_id))], ['']);
eq('r1 channel messages', c1.messages.length, 2380);
const k1 = {}; c1.messages.forEach(m => k1[m.kind] = (k1[m.kind] || 0) + 1);
eq('r1 channel kinds', k1, { started: 500, finished: 1037, note: 801, result: 32, question: 10 });
const parentName = new Map(t1.nodes.map(n => [n.task_name, n.parent_session_id]));
const peer1 = c1.messages.filter(m => m.from_task_id !== m.to_task_id
  && parentName.get(m.from_task_name) !== m.to_task_id
  && parentName.get(m.to_task_name) !== m.from_task_id).length;
eq('r1 peer (child<->child) messages', peer1, 0);

// ---- r2
const t2 = tree('r2'), s2 = res('r2'), c2 = ch('r2');
eq('r2 nodes', t2.nodes.length, 50);
const r2rounds = {}; t2.nodes.forEach(n => { const m = /^(R\d)/.exec(n.task_name); r2rounds[m[1]] = (r2rounds[m[1]] || 0) + 1; });
eq('r2 nodes per round', r2rounds, { R1: 10, R2: 10, R3: 10, R4: 10, R5: 10 });
const p2 = t2.swarm_plan.tasks;
eq('r2 plan steps', p2.filter(t => t.kind === 'step').length, 12);
eq('r2 plan task count sum', p2.filter(t => (t.kind || 'task') === 'task').reduce((a, t) => a + (t.count || 1), 0), 50);
const csv = fs.readFileSync(path.join(D, 'data', 'r2-leaderboard.csv'), 'utf8').trim().split('\n').slice(1);
eq('r2 leaderboard rows', csv.length, 51);
const best = Math.min(...csv.map(l => +l.split(',')[2]));
eq('r2 best macro-RMSE', Number(best.toFixed(4)), 0.7037);
eq('r2 improvement vs 0.784 (%)', Number((((0.784 - best) / 0.784) * 100).toFixed(1)), 10.2);
const parent2 = new Map(t2.nodes.map(n => [n.task_name, n.parent_session_id]));
const peer2 = c2.messages.filter(m => m.from_task_id !== m.to_task_id
  && parent2.get(m.from_task_name) !== m.to_task_id
  && parent2.get(m.to_task_name) !== m.from_task_id).length;
eq('r2 peer messages', peer2, 0);

// ---- r3
const t3 = tree('r3'), c3 = ch('r3');
eq('r3 nodes', t3.nodes.length, 9);
const p3 = t3.swarm_plan.tasks;
eq('r3 plan parts', [p3.filter(t => t.kind === 'step').length, p3.filter(t => (t.kind || 'task') === 'task').length, p3.filter(t => t.kind === 'decision').length], [5, 7, 1]);
const planTaskNames = p3.filter(t => (t.kind || 'task') === 'task').map(t => t.name);
const extra = t3.nodes.map(n => n.task_name).filter(n => !planTaskNames.includes(n));
eq('r3 nodes beyond plan', extra, ['Reviewer C', 'Reviewer D']);
eq('r3 channel messages', c3.messages.length, 18);
eq('r3 channel notes', c3.messages.filter(m => m.kind === 'note').length, 0);
const parent3 = new Map(t3.nodes.map(n => [n.task_name, n.parent_session_id]));
const peer3 = c3.messages.filter(m => m.from_task_id !== m.to_task_id
  && parent3.get(m.from_task_name) !== m.to_task_id
  && parent3.get(m.to_task_name) !== m.from_task_id).length;
eq('r3 peer messages', peer3, 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
