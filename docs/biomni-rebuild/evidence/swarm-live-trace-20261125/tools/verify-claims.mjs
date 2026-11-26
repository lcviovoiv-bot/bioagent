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

// ---- workspace layer (05-workspace-tree.md)
const wsp = t => JSON.parse(fs.readFileSync(path.join(D, 'data', 'workspace', `${t}.json`), 'utf8'));
const w1 = wsp('r1'), w2 = wsp('r2'), w3 = wsp('r3');
eq('W15 r1 workspace files', w1.length, 1448);
eq('W15 r2 workspace files', w2.length, 744);
eq('W13 r3 workspace files', w3.length, 18);

const kids1 = {};
t1.nodes.forEach(n => { if (n.parent_session_id && byId1.has(n.parent_session_id)) (kids1[n.parent_session_id] = kids1[n.parent_session_id] || []).push(n); });
const dz = t1.nodes.filter(n => depth(n.session_id) === 1);
const az = t1.nodes.filter(n => depth(n.session_id) === 2);
const aspectOf = n => (kids1[n.session_id] || []).filter(k => depth(k.session_id) === 2).length;
eq('W01 r1 aspect nodes', az.length, 398);
eq('W02 r1 disease nodes', dz.length, 92);
eq('W03 r1 aspect shortfall vs 9/disease', dz.length * 9 - az.length, 430);
const ah = {};
dz.forEach(n => { const c = aspectOf(n); ah[c] = (ah[c] || 0) + 1; });
const ahS = {}; Object.keys(ah).map(Number).sort((a, b) => a - b).forEach(k => (ahS[k] = ah[k]));
eq('W04 r1 aspects-per-disease histogram', ahS, { 0: 14, 1: 5, 2: 10, 3: 7, 4: 17, 5: 5, 6: 9, 7: 9, 8: 2, 9: 14 });
const fullDz = dz.filter(n => aspectOf(n) >= 9);
eq('W05 r1 diseases with full 9 aspects', fullDz.length, 14);

const dirs = {};
w1.forEach(f => {
  const s = f.path.split('/');
  if (s[0] !== 'diseases' || s.length < 4) return;
  const k = s.slice(0, 3).join('/');
  dirs[k] = dirs[k] || { sec: 0, ts: [] };
  dirs[k].ts.push(f.mtime);
  if (s[3] === 'sections' && s[4] !== 'wtest') dirs[k].sec++;
});
eq('W08 r1 disease dirs', Object.keys(dirs).length, 100);
const secHist = {}; Object.values(dirs).forEach(d => (secHist[d.sec] = (secHist[d.sec] || 0) + 1));
const secHistS = {}; Object.keys(secHist).map(Number).sort((a, b) => a - b).forEach(k => (secHistS[k] = secHist[k]));
eq('W08 r1 sections per disease dir (excl. wtest)', secHistS, { 9: 100 });
  eq('W08 r1 total section files (excl. wtest)', Object.values(dirs).reduce((a, d) => a + d.sec, 0), 900);
  eq('W08 r1 wtest self-check residue', w1.filter(f => f.path.endsWith('/sections/wtest')).length, 1);

const firstSec = {};
w1.forEach(f => { const s = f.path.split('/'); if (s[0] === 'diseases' && s[3] === 'sections') { const k = s[2]; if (!firstSec[k] || f.mtime < firstSec[k]) firstSec[k] = f.mtime; } });
const dirOf = name => { const sl = slug(String(name || '')); return Object.keys(dirs).find(k => k.endsWith('/' + sl)) || null; };
const fullT0 = fullDz.map(n => firstSec[Object.keys(firstSec).find(k => dirOf(n.task_name)?.endsWith(k))] ?? '9999');
eq('W06 r1 full-9 diseases all start <= 18:04:46', fullT0.every(t => String(t).slice(0, 19) <= '2026-11-13T18:04:46'), true);
const partDz = dz.filter(n => aspectOf(n) < 9);
const partAvg = partDz.reduce((a, n) => a + aspectOf(n), 0) / partDz.length;
eq('W07 r1 partial diseases mean aspects', Number(partAvg.toFixed(2)), 3.49);

let secGtAgent = 0, secLtAgent = 0;
dz.forEach(n => { const d = dirOf(n.task_name); if (!d) return; const s = dirs[d].sec; if (s > aspectOf(n)) secGtAgent++; if (s < aspectOf(n)) secLtAgent++; });
eq('W09 r1 section>agent count', secGtAgent, 78);
eq('W09 r1 section<agent count', secLtAgent, 0);

const zero = ['loeys-dietz-syndrome', 'brugada-syndrome', 'catecholaminergic-polymorphic-ventricular-tachycardia', 'romano-ward-syndrome', 'arrhythmogenic-cardiomyopathy', 'williams-beuren-syndrome', 'hypoplastic-left-heart-syndrome', 'left-ventricular-noncompaction'];
const zeroLast = zero.map(z => dirs[Object.keys(dirs).find(k => k.endsWith('/' + z))]?.ts.sort().pop());
eq('W10 r1 8 zero-session diseases all finish in 18:29:1x', zeroLast.every(t => t && String(t).slice(0, 19) >= '2026-11-13T18:29:11' && String(t).slice(0, 19) <= '2026-11-13T18:29:17'), true);

const chTs = w1.filter(f => f.path.startsWith('chapters/')).map(f => f.mtime).sort();
eq('W11 r1 last chapter write', chTs[chTs.length - 1].slice(11, 19), '18:31:01');

const r1Last = w2.filter(f => /\/round1\//.test(f.path)).map(f => f.mtime).sort().pop();
const r2Ideas = w2.find(f => /\/round2\/IDEAS\.md$/.test(f.path));
eq('W12 r2 round2 IDEAS written before round1 finished', r2Ideas.mtime < r1Last, true);

const tm = w3.find(f => f.path === 'tournament_matches.json');
eq('W13 r3 tournament_matches exists', !!tm, true);
eq('W13 r3 tournament_matches size', tm.size, 37304);
eq('W13 r3 tournament_matches mtime', tm.mtime.slice(11, 19), '17:33:16');
const r3res = res('r3').results.map(r => r.name);
eq('W14 r3 workspace files absent from results', w3.filter(f => !r3res.some(n => n.includes(f.path))).length, 18);

// ---- r3 工作区文件（06）
const wsDir = path.join(D, 'data', 'ws-r3');
const wsRaw = f => fs.readFileSync(path.join(wsDir, f), 'utf8');
const wsJ = f => JSON.parse(wsRaw(f));
const files18 = [];
(function walkWs(d, rel) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walkWs(path.join(d, e.name), r); else files18.push(r);
  }
})(wsDir, '');
eq('R3 ws files downloaded', files18.length, 18);
eq('R3 ws total bytes', files18.reduce((a, f) => a + fs.statSync(path.join(wsDir, f)).size, 0), 1094257);

const MT = wsJ('tournament_matches.json');
eq('R3 matches total', MT.length, 180);
eq('R3 matches HxH', MT.filter(m => m.a[0] === 'H' && m.b[0] === 'H').length, 120);
eq('R3 matches HxE', MT.filter(m => m.a[0] !== m.b[0]).length, 56);
eq('R3 matches ExE', MT.filter(m => m.a[0] === 'E' && m.b[0] === 'E').length, 4);
eq('R3 ledger fields', Object.keys(MT[0]), ['a', 'b', 'winner', 'rationale']);
const uniqPairs = new Set(MT.map(m => [m.a, m.b].sort().join('|')));
eq('R3 unique pairs', uniqPairs.size, 174);
eq('R3 duplicate pairs', MT.length - uniqPairs.size, 6);
eq('R3 first 120 are H-only', MT.slice(0, 120).every(m => m.a[0] === 'H' && m.b[0] === 'H'), true);

const revA = wsJ('reviews/reviewer_a.json'), revB = wsJ('reviews/reviewer_b.json');
const revC = wsJ('reviews/reviewer_c.json'), revD = wsJ('reviews/reviewer_d.json');
const revList = x => Array.isArray(x) ? x : x.reviews;
const allRevs = [revA, revB, revC, revD].flatMap(revList);
eq('R3 reviewer_a count', revA.reviews.length, 12);
eq('R3 reviewer_b bare array', Array.isArray(revB), true);
eq('R3 reviewer_b count', revB.length, 13);
eq('R3 reviewer_c labels', revC.reviews.map(r => r.label), ['E01', 'E02', 'E03', 'E04']);
eq('R3 reviewer_d labels', revD.map(r => r.label), ['E05', 'E06', 'E07', 'E08']);
const lab = wsJ('hypotheses_all_labeled.json');
const covered = new Set(allRevs.map(r => r.label));
eq('R3 labels total', Object.keys(lab).length, 33);
eq('R3 labels reviewed once each', covered.size, 33);
eq('R3 labels missing review', Object.keys(lab).filter(k => !covered.has(k)).length, 0);
eq('R3 labels reviewed twice', allRevs.length - covered.size, 0);
const meanScore = allRevs.reduce((a, r) => a + (r.novelty + r.correctness + r.testability + r.feasibility) / 4, 0) / allRevs.length;
eq('R3 mean review score', meanScore.toFixed(3), '0.591');

// Elo：起 1200，每人前 5 场 K=32 后 K=16
const eloR = (ms, n1 = 5, k1 = 32, k2 = 16) => {
  const r = {}, p = {};
  const g = x => (r[x] = r[x] ?? 1200);
  for (const m of ms) {
    const ka = (p[m.a] || 0) < n1 ? k1 : k2, kb = (p[m.b] || 0) < n1 ? k1 : k2;
    const ra = g(m.a), rb = g(m.b);
    const ea = 1 / (1 + 10 ** ((rb - ra) / 400));
    const sa = m.winner === m.a ? 1 : 0;
    r[m.a] = ra + ka * (sa - ea); r[m.b] = rb + kb * ((1 - sa) - (1 - ea));
    p[m.a] = (p[m.a] || 0) + 1; p[m.b] = (p[m.b] || 0) + 1;
  }
  return r;
};
const PUB120 = { H21: 1313, H11: 1277, H16: 1262, H12: 1249, H15: 1240, H05: 1225, H24: 1216, H23: 1216, H01: 1211, H03: 1209, H04: 1208, H09: 1203, H13: 1200, H02: 1192 };
const r120 = eloR(MT.slice(0, 120));
const d120 = Object.entries(PUB120).map(([l, v]) => Math.abs((r120[l] ?? 1200) - v));
eq('R3 round1 elo within 0.5', d120.filter(d => d <= 0.5).length, 11);
eq('R3 round1 elo max err', Number(Math.max(...d120).toFixed(2)), 6.62);
const PUB180 = { H21: 1368, H11: 1335, H12: 1290, H16: 1265, H15: 1258, E06: 1255 };
const r180 = eloR(MT);
eq('R3 round2 top-6 drift', Object.keys(PUB180).map(l => Math.round((r180[l] ?? 1200) - PUB180[l])), [-27, -28, -20, -1, -9, -2]);

const brief = wsRaw('BRIEF_generation.md');
eq('R3 brief demands 5 hypotheses', /Produce \*\*exactly 5 hypotheses\*\*/.test(brief), true);
eq('R3 brief sets shared path', brief.includes('/mnt/swarm-workspace/hypotheses/<axis_slug>.json'), true);
const kids = wsJ('children_review.json');
eq('R3 unplanned note', /shows this child as unplanned/.test(kids['Reviewer C'].note || ''), true);
eq('R3 naming convention in note', /repeated tasks as "<name>: <item>"/.test(kids['Reviewer C'].note || ''), true);

let cites = 0, withDoi = 0; const dois = new Set();
for (const v of Object.values(lab)) for (const c of v.citations || []) { cites++; if (c.doi) { withDoi++; dois.add(c.doi); } }
eq('R3 citations total', cites, 338);
eq('R3 citations with DOI', withDoi, 278);
eq('R3 unique DOIs', dois.size, 232);

// 评审质量（06 §5.1–5.2）
const has = s => typeof s === 'string' && s.trim().length > 0 && !/^none|^no |^n\/a/i.test(s.trim());
eq('R3 reviews flagging citation issues', allRevs.filter(r => has(r.citation_issues)).length, 28);
eq('R3 reviews with sharper discriminator', allRevs.filter(r => has(r.sharper_discriminator)).length, 33);
const evAll = allRevs.flatMap(r => r.evidence || []);
eq('R3 review evidence items', evAll.length, 168);
eq('R3 review evidence contradicts', evAll.filter(e => e.supports_or_contradicts === 'contradicts').length, 37);
const revDois = new Set(evAll.map(e => e.doi).filter(Boolean));
eq('R3 review unique DOIs', revDois.size, 125);
eq('R3 review DOI overlap with generators', [...revDois].filter(d => dois.has(d)).length, 69);
const assump = allRevs.flatMap(r => r.assumptions || []);
eq('R3 assumptions audited', assump.length, 119);
eq('R3 assumptions uncertain', assump.filter(a => a.plausibility === 'uncertain').length, 78);
const parentRefs = Object.values(lab).filter(h => h.parents).flatMap(h => h.parents);
eq('R3 evolved parent refs', parentRefs.length, 22);
eq('R3 evolved unique parents', new Set(parentRefs).size, 11);
eq('R3 evolved variants parent an E', parentRefs.filter(p => p[0] === 'E').length, 0);

// ---- 07: r1 章节署名与 500 上限的代价
const wsR1 = path.join(D, 'data', 'ws-r1');
const r1Raw = f => fs.readFileSync(path.join(wsR1, f), 'utf8');
const wsR1Files = [];
(function walk1(d, rel) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const r = rel ? rel + '/' + e.name : e.name; if (e.isDirectory()) walk1(path.join(d, e.name), r); else wsR1Files.push(r); } })(wsR1, '');
eq('R7 r1 ws files on disk', wsR1Files.length, 11);
const conv = r1Raw('CONVENTIONS.md');
eq('R7 conv v1 (900 aspects)', /900 aspect agents \(9 per disease, one agent per aspect/.test(conv), true);
eq('R7 conv v2 (3 groups, not 9)', /starts \*\*3 aspect agents in parallel\*\*, not 9/.test(conv), true);
eq('R7 conv v3 (fallback authorized)', /CAP STATUS \(final\)[\s\S]*write any missing section files yourself/.test(conv), true);
const chapters = fs.readdirSync(path.join(wsR1, 'chapters'));
eq('R7 chapter files', chapters.length, 10);
eq('R7 chapters carry the 5-column table', chapters.every(f =>
  /Disease \| Causal gene\(s\) \| Inheritance \| Approved therapy \(yes\/no\) \| Open trials \(n\)/.test(r1Raw('chapters/' + f))), true);
eq('R7 CV chapter self-reports 2 vs 8', /2 via child tasks: PAH, vEDS; 8 in-task/.test(r1Raw('chapters/cardiovascular.md')), true);
const sys1 = t1.nodes.filter(n => n.parent_session_id === 'replay-share_e0967dcbdf52481e8ce09892bf190be8');
eq('R7 system members', sys1.length, 10);
const dis1 = t1.nodes.filter(n => sys1.some(s => s.session_id === n.parent_session_id));
eq('R7 disease members', dis1.length, 92);
const cvNode = sys1.find(s => /Cardiovascular/.test(s.task_name));
eq('R7 CV disease members', t1.nodes.filter(n => n.parent_session_id === cvNode.session_id).length, 2);
const asp1 = t1.nodes.filter(n => dis1.some(d => d.session_id === n.parent_session_id));
eq('R7 aspect members', asp1.length, 398);
eq('R7 group-style aspect names', asp1.filter(n => /(genetics-epidemiology|clinical-diagnosis|therapies-resources)\s*$/.test(n.task_name)).length, 0);
const ah7 = {}; dis1.forEach(d => { const c = t1.nodes.filter(x => x.parent_session_id === d.session_id).length; ah7[c] = (ah7[c] || 0) + 1; });
eq('R7 aspects-per-disease histogram', ah7, { 0: 14, 1: 5, 2: 10, 3: 7, 4: 17, 5: 5, 6: 9, 7: 9, 8: 2, 9: 14 });
eq('R7 system nodes with chapter todo', t1.nodes.filter(n => /chapter/i.test(JSON.stringify(n.todos || []))).length, 9);

// ---- 频道方向（三份回放，按树祖先关系判定）
let totM = 0, dnM = 0, upM = 0, sibM = 0, cxM = 0;
for (const tag of ['r1', 'r2', 'r3']) {
  const treeN = tree(tag).nodes;
  const par = new Map(treeN.map(n => [n.session_id, n.parent_session_id]));
  const isAnc = (id, s) => { let c = par.get(id); while (c) { if (c === s) return true; c = par.get(c); } return false; };
  for (const m of ch(tag).messages) {
    totM++;
    if (m.from_task_id === m.to_task_id) { sibM++; continue; }
    if (isAnc(m.to_task_id, m.from_task_id)) dnM++;
    else if (isAnc(m.from_task_id, m.to_task_id)) upM++;
    else if (par.get(m.from_task_id) === par.get(m.to_task_id)) sibM++;
    else cxM++;
  }
}
eq('R7 channel messages (3 replays)', totM, 2549);
eq('R7 channel down / up', [dnM, upM], [1121, 1428]);
eq('R7 channel sibling + cross-branch', [sibM, cxM], [0, 0]);
eq('R7 r1 root sent', c1.messages.filter(m => m.from_task_name === 'Rare Disease Atlas Agent Swarm').length, 48);

// ---- 08: r2 跨轮交接
const wsR2 = path.join(D, 'data', 'ws-r2');
const P2 = 'replay-share_643d7f678f054848b66a3df33c839ab7/cyp_swarm/';
const rd2 = f => JSON.parse(fs.readFileSync(path.join(wsR2, P2 + f), 'utf8'));
eq('R8 channel messages', c2.messages.length, 151);
eq('R8 finished events', c2.messages.filter(m => m.kind === 'finished').length, 94);
eq('R8 corrective questions', c2.messages.filter(m => m.kind === 'question').length, 3);
eq('R8 five briefs present', [1, 2, 3, 4, 5].every(r => fs.existsSync(path.join(wsR2, P2 + 'round' + r + '/IDEAS.md'))), true);
eq('R8 winner chain 4dp', [
  rd2('round1/01-chemprop-multitask/result.json').macro_rmse.toFixed(4),
  rd2('round2/06-top3-oof-fusion/result.json').macro_rmse.toFixed(4),
  rd2('round3/04-chemberta-mtr-fusion-member/result.json').macro_rmse.toFixed(4),
  rd2('round4/04-kpgt-graph-pretrain/result.json').macro_rmse.toFixed(4),
], ['0.7425', '0.7243', '0.7214', '0.7060']);
const het = rd2('round1/09-heteroscedastic-noise-aware/result.json');
eq('R8 1.273 lives in prose', [/\b1\.273\b/.test(het.methods), het.macro_rmse.toFixed(4)], [true, '0.9171']);
eq('R8 members with result.json', [1, 2, 3, 4, 5].reduce((n, r) =>
  n + fs.readdirSync(path.join(wsR2, P2 + 'round' + r), { withFileTypes: true })
    .filter(d => d.isDirectory() && fs.existsSync(path.join(wsR2, P2 + 'round' + r, d.name, 'result.json'))).length, 0), 50);

// ---- 09: r3 K 值反推
eq('R9 matches', MT.length, 180);
eq('R9 match fields', Object.keys(MT[0]), ['a', 'b', 'winner', 'rationale']);
const nb3 = load('ws-r3-notebook/worker-0.ipynb');
const cellOut3 = i => ((nb3.cells[i] && nb3.cells[i].outputs) || []).map(o =>
  o.text ? o.text.join('') : (o.data && o.data['text/plain'] ? o.data['text/plain'].join('') : '')).join('\n');
const tbl3 = i => {
  const line = (cellOut3(i).match(/H\d\d:\d{4}(\s*\|\s*[HE]\d\d:\d{4})*/) || [])[0] || '';
  const out = {};
  for (const p of line.split('|')) { const m = p.trim().match(/^([HE]\d\d):(\d+)$/); if (m) out[m[1]] = +m[2]; }
  return out;
};
const fin3 = {};
for (const m of cellOut3(50).matchAll(/\((\d+), '([HE]\d\d)', (\d+)\)/g)) fin3[m[2]] = +m[1];
const snaps3 = [];
for (let i = 12; i <= 21; i++) snaps3.push({ after: (i - 11) * 12, table: tbl3(i) });
snaps3.push({ after: 180, table: fin3 });
const replay3 = limit => {
  const elo = new Map(), pl = new Map();
  const g = l => (elo.has(l) ? elo.get(l) : 1200);
  MT.slice(0, limit).forEach((x, i) => {
    const ra = g(x.a), rb = g(x.b);
    const pa = 1 / (1 + Math.pow(10, (rb - ra) / 400));
    const sa = x.winner === x.a ? 1 : 0;
    const forced = i + 1 === 66;
    const ka = forced || (pl.get(x.a) || 0) < 5 ? 32 : 16;
    const kb = forced || (pl.get(x.b) || 0) < 5 ? 32 : 16;
    elo.set(x.a, ra + ka * (sa - pa));
    elo.set(x.b, rb + kb * (1 - sa - (1 - pa)));
    pl.set(x.a, (pl.get(x.a) || 0) + 1);
    pl.set(x.b, (pl.get(x.b) || 0) + 1);
  });
  return elo;
};
let ex3 = 0, tt3 = 0, ex180 = 0, tt180 = 0;
for (const s of snaps3) {
  const elo = replay3(s.after);
  for (const [l, w] of Object.entries(s.table)) {
    const got = Math.round(elo.has(l) ? elo.get(l) : 1200);
    if (s.after === 180) { tt180++; if (got === w) ex180++; } else { tt3++; if (got === w) ex3++; }
  }
}
eq('R9 Elo snapshots t<=120 exact', [ex3, tt3], [250, 250]);
eq('R9 Elo final table exact', [ex180, tt180], [15, 33]);
eq('R9 state.matches had 13 fields incl elo before/after', /'elo_a_before', 'elo_b_before', 'elo_a_after', 'elo_b_after'/.test(cellOut3(12)), true);


console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
