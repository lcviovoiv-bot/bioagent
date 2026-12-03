#!/usr/bin/env node
/**
 * r1-analysis.mjs — 只读取证脚本：Phylo Biomni 公开回放
 * "Rare Disease Atlas Agent Swarm" (share_e0967dcbdf52481e8ce09892bf190be8)
 *
 * 输入（本地已落盘副本，不做任何网络请求）：
 *   api/r1.json             根会话 152 条消息
 *   api/r1_results.json     /results 端点
 *   api/r1_swarm_tree.json  /swarm/tree 端点
 * 运行：node tools/r1-analysis.mjs            -> 打印全部可复算数字
 *       node tools/r1-analysis.mjs --json     -> 机器可读 JSON
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

const sess = read('api/r1.json');
const tree = read('api/r1_swarm_tree.json');
const results = read('api/r1_results.json');

const msgs = sess.messages ?? [];
const nodes = tree.nodes ?? [];
const byId = new Map(nodes.map((n) => [n.session_id, n]));
const kids = new Map();
for (const n of nodes) {
  if (!kids.has(n.parent_session_id)) kids.set(n.parent_session_id, []);
  kids.get(n.parent_session_id).push(n);
}
const childrenOf = (id) => kids.get(id) ?? [];

const depthOf = (n) => {
  let d = 0, cur = n, guard = 0;
  while (byId.has(cur.parent_session_id) && guard++ < 50) { d++; cur = byId.get(cur.parent_session_id); }
  return d;
};
const counts = (arr, fn) => arr.reduce((acc, x) => (acc[fn(x)] = (acc[fn(x)] ?? 0) + 1, acc), {});
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/* ---------- 1. plan ---------- */
const plan = tree.swarm_plan ?? { tasks: [] };
const planTasks = plan.tasks ?? [];
const planByStage = counts(planTasks, (t) => t.stage);
const planNoteSet = [...new Set(planTasks.map((t) => t.note).filter(Boolean))];
const planKinds = counts(planTasks, (t) => t.kind);
const planOutputs = planTasks.filter((t) => t.output != null).length;
const planBuildsOn = planTasks.filter((t) => (t.builds_on ?? []).length > 0).length;
const planNames = new Set(planTasks.map((t) => t.name));
// plan 里出现"aspect/方面"层吗？
const aspectInPlan = planTasks.filter((t) => /aspect|genetics|epidemiology|diagnosis/i.test(`${t.name} ${t.role}`));

/* ---------- 2. tree ---------- */
const depths = counts(nodes, depthOf);
const d0 = nodes.filter((n) => !byId.has(n.parent_session_id));
const d1 = nodes.filter((n) => depthOf(n) === 1);
const d2 = nodes.filter((n) => depthOf(n) === 2);
const statuses = counts(nodes, (n) => n.session_status);
const leafCount = nodes.filter((n) => childrenOf(n.session_id).length === 0).length;
const todoDone = nodes.reduce((s, n) => s + (n.todos_done ?? 0), 0);
const todoTotal = nodes.reduce((s, n) => s + (n.todos_total ?? 0), 0);
const nodesWithTodos = nodes.filter((n) => (n.todos_total ?? 0) > 0).length;
const buildsOnNodes = nodes.filter((n) => (n.builds_on ?? []).length > 0).length;

const perSystem = d0.map((o) => {
  const ds = childrenOf(o.session_id);
  let desc = 0; const seen = new Set(); const stack = [...ds];
  while (stack.length) {
    const k = stack.pop();
    if (seen.has(k.session_id)) continue;
    seen.add(k.session_id); desc++;
    stack.push(...childrenOf(k.session_id));
  }
  const aspectCounts = ds.map((d) => childrenOf(d.session_id).length);
  return {
    system: o.session_name,
    diseases_in_tree: ds.length,
    aspect_nodes: desc - ds.length,
    diseases_with_9_aspects: aspectCounts.filter((c) => c === 9).length,
    diseases_with_0_aspects: aspectCounts.filter((c) => c === 0).length,
    todos: `${o.todos_done}/${o.todos_total}`,
    status: o.session_status,
    diseases: ds.map((d) => d.session_name),
  };
});

/* ---------- 3. 扇出分布 ---------- */
const fanout = counts(d1, (d) => childrenOf(d.session_id).length);
const zeroAspect = d1.filter((d) => childrenOf(d.session_id).length === 0)
  .map((d) => ({ disease: d.session_name, system: byId.get(d.parent_session_id)?.session_name ?? '?' }));
const ge4 = d1.filter((d) => childrenOf(d.session_id).length >= 4).length;
// depth2 节点的 role 是否"一个方面一个 agent"：<disease> <aspect> aspect for ... / ... section
const d2RoleSingleAspect = d2.filter((n) => /\b(aspect|section)\b/i.test(n.role ?? '')).length;
const d2RoleMultiAspect = d2.filter((n) => /(3|three)[^.]*aspect/i.test(n.role ?? '')).length;
// 每个 depth2 节点的 role 里包含的方面名（用于确认一节点=一方面）
const ASPECTS = ['genetics', 'epidemiology', 'clinical-features', 'diagnosis', 'approved-therapies', 'clinical-trials', 'natural-history', 'models', 'organisations'];
const d2AspectNameHits = d2.map((n) => ASPECTS.filter((a) => (n.role ?? '').toLowerCase().includes(a)).length);
const d2ExactlyOneAspectName = d2AspectNameHits.filter((c) => c === 1).length;
const d2Todos = counts(d2, (n) => `${n.todos_done}/${n.todos_total}`);

/* ---------- 4. results ---------- */
const rs = results.results ?? [];
const rsPrefix = counts(rs, (x) => (x.name.includes('/') ? x.name.split('/')[0] : '(root)'));
const rsMime = counts(rs, (x) => x.mime_type);
const rsEmptySession = rs.filter((x) => !x.session_id).length;
const rsFields = Object.keys(rs[0] ?? {});
const rootMsgIds = new Set(msgs.map((m) => m.message_id));
const rsMsgInRoot = rs.filter((x) => rootMsgIds.has(x.message_id)).length;
const rsSizes = rs.map((x) => x.size).sort((a, b) => a - b);
const rsCreated = rs.map((x) => x.created_at).sort();

/* ---------- 5. 根会话工具调用 ---------- */
const calls = [];
for (const m of msgs) for (const c of (m.tool_calls ?? [])) calls.push({ idx: m.message_index, mid: m.message_id, ...c });
const callNames = counts(calls, (c) => c.name);
const writePaths = calls.filter((c) => c.name === 'Write').map((c) => ({ idx: c.idx, mid: c.mid, path: c.args?.file_path, len: (c.args?.content ?? '').length }));
const editPaths = counts(calls.filter((c) => c.name === 'Edit'), (c) => c.args?.file_path);
const bashCmds = calls.filter((c) => c.name === 'Bash').map((c) => ({ idx: c.idx, cmd: String(c.args?.command ?? '') }));
// 根会话通过 Bash 直接读到的成员产物路径
const memberPathRe = /\/mnt\/swarm-workspace\/(?:diseases\/[a-z-]+\/[a-z0-9-]+\/(?:kg\.json|kg\.html|article\.md|facts\.json)|chapters\/[a-z-]+\.md)/g;
const memberReads = [];
for (const b of bashCmds) for (const p of b.cmd.match(memberPathRe) ?? []) memberReads.push({ idx: b.idx, path: p });
// notebook 里的委派/广播
const nbOps = {};
for (const c of calls.filter((x) => x.name === 'NotebookEdit'))
  for (const e of (c.args?.edits ?? []))
    for (const m of String(e.source ?? '').matchAll(/manage_biomnis\(\s*"([a-z_]+)"/g)) nbOps[m[1]] = (nbOps[m[1]] ?? 0) + 1;

// 组装脚本（根会话自己写的 build_atlas.py）读了哪些成员产物
const buildCall = calls.find((c) => c.name === 'Write' && String(c.args?.file_path ?? '').includes('build_atlas.py'));
const buildSrc = String(buildCall?.args?.content ?? '');
const buildReadPatterns = [...new Set(buildSrc.split('\n').filter((l) => /os\.path\.join|open\(/.test(l) && /WS|workspace|diseases|chapters|facts|article|kg/.test(l)).map((l) => l.trim()))];
const bashOutput = (i) => String(msgs.find((m) => m.message_index === i)?.content ?? '').trim().split('\n').slice(-3).join(' | ');
const assemblerRuns = calls.filter((c) => c.name === 'Bash' && /build_atlas\.py/.test(String(c.args?.command ?? '')))
  .map((c) => ({ idx: c.idx, result: bashOutput(c.idx + 1) }));

// 时间跨度
const ts = msgs.map((m) => m.created_at).filter(Boolean).sort();

/* ---------- 6. 结果文件 vs 树节点 ---------- */
const kgSlugs = rs.filter((x) => x.name.startsWith('knowledge-graphs/')).map((x) => x.name.split('/')[1].replace(/\.html$/, ''));
const treeSlugs = new Set(d1.map((d) => slug(d.session_name)));
const onlyResults = kgSlugs.filter((s) => !treeSlugs.has(s));
const onlyTree = [...treeSlugs].filter((s) => !kgSlugs.includes(s));

const out = {
  session: { name: sess.session.session_name, status: sess.session.session_status, created: sess.session.created_at, shared: sess.session.shared_at, messages: sess.total_messages },
  rootMsgSpan: [ts[0], ts[ts.length - 1]],
  plan: {
    tasks: planTasks.length, kinds: planKinds, byStage: planByStage,
    notes: planNoteSet, outputNull: planOutputs, withBuildsOn: planBuildsOn,
    namesInPlan: [...planNames], aspectLayerInPlan: aspectInPlan.map((t) => t.name),
    designIntentTotal: 10 + 100 + 900,
  },
  tree: {
    nodes: nodes.length, truncated: tree.truncated, statuses, depths, leafCount,
    todos: `${todoDone}/${todoTotal}`, nodesWithTodos, buildsOnNodes,
    perSystem,
  },
  fanout: { distribution: fanout, diseases: d1.length, diseasesWithZeroAspects: zeroAspect, diseasesWith4Plus: ge4,
    d2RoleSingleAspect, d2RoleMultiAspect, d2ExactlyOneAspectName, d2Todos },
  results: { total: results.total, returned: rs.length, limit: results.limit, skip: results.skip,
    prefixes: rsPrefix, mime: rsMime, fields: rsFields, emptySessionId: rsEmptySession,
    msgIdFoundInRoot: rsMsgInRoot, sizeMin: rsSizes[0], sizeMax: rsSizes[rsSizes.length - 1],
    createdSpan: [rsCreated[0], rsCreated[rsCreated.length - 1]],
    kgSlugsCount: kgSlugs.length, onlyInResults: onlyResults, onlyInTree: onlyTree },
  rootCalls: { names: callNames, writes: writePaths, edits: editPaths, memberReads, nbOps, bashCount: bashCmds.length,
    assembler: { path: buildCall?.args?.file_path, reads: buildReadPatterns, runs: assemblerRuns } },
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(out, null, 2));
} else {
  const P = (t, v) => console.log(`\n## ${t}\n${typeof v === 'string' ? v : JSON.stringify(v, null, 2)}`);
  console.log('Rare Disease Atlas r1 — 可复算数字');
  P('session', out.session);
  P('rootMsgSpan', out.rootMsgSpan);
  P('plan', out.plan);
  P('tree', out.tree);
  P('fanout', out.fanout);
  P('results', out.results);
  P('rootCalls', out.rootCalls);
}
