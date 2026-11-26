#!/usr/bin/env node
// r3-analysis.mjs — 只读取证：Phylo Biomni 公开回放 share_2c62339c302d43039099d0707d2d91dd
// 从本地 r3.json 提取：模块源码切片 / 锦标赛比较记录 / 评审分工 / 演化血缘 / 数字口径。
// 不联网，不写远端。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'E:/tmp/biomni-swarm-20261125';
const API = path.join(ROOT, 'api');
const OUT = path.join(ROOT, 'trace');
fs.mkdirSync(OUT, { recursive: true });

const d = JSON.parse(fs.readFileSync(path.join(API, 'r3.json'), 'utf8'));
const msgs = d.messages;
const byId = new Map();
for (const m of msgs) if (m.type === 'tool' && m.tool_call_id) byId.set(m.tool_call_id, m);

// ---- 1. 线性调用表：assistant 的 tool_calls 与 tool 结果配对 ------------------
const calls = [];
for (const m of msgs) {
  if (m.type !== 'assistant' || !Array.isArray(m.tool_calls)) continue;
  for (const tc of m.tool_calls) {
    const r = byId.get(tc.id);
    calls.push({
      idx: m.message_index,
      tool: tc.name,
      args: tc.args || {},
      out_idx: r ? r.message_index : null,
      out_len: r ? String(r.content || '').length : 0,
    });
  }
}

// ---- 2. 编排器/模块源码还原：定位含源码的 Bash 输出 -------------------------
const codeHits = calls.filter(
  (c) => c.tool === 'Bash' && /sed -n|grep -n "def "/.test(String(c.args.command || ''))
);
const codeReport = codeHits.map((c) => ({
  idx: c.idx,
  cmd: String(c.args.command).replace(/\s+/g, ' ').slice(0, 200),
  out_idx: c.out_idx,
  out_len: c.out_len,
}));

// 源码行的归属：靠文件头/first def 判定
const srcOut = {};
for (const c of codeHits) {
  const txt = String(byId.get(c.out_idx)?.content || '');
  srcOut[c.idx] = txt;
}

// ---- 3. 锦标赛比较：从 NotebookEdit 的 Python 字面量里抠出 (A,B,winner,rationale)
const TUP = /\('([HE]\d\d)','([HE]\d\d)','([HE]\d\d)',\s*'((?:[^'\\]|\\.)*)'\)/g;
const matchRounds = [];
for (const c of calls) {
  if (c.tool !== 'NotebookEdit') continue;
  const desc = String(c.args.description || '');
  const edits = Array.isArray(c.args.edits) ? c.args.edits : [];
  for (const e of edits) {
    const src = String(e.source || '');
    const rows = [];
    let m;
    TUP.lastIndex = 0;
    while ((m = TUP.exec(src))) {
      rows.push({ a: m[1], b: m[2], winner: m[3], rationale: m[4].replace(/\\'/g, "'") });
    }
    if (rows.length) matchRounds.push({ idx: c.idx, desc, n: rows.length, rows });
  }
}
const matches = matchRounds.flatMap((r) =>
  r.rows.map((x) => ({ round_idx: r.idx, round: r.desc, ...x }))
);
const overall = {};
for (const mt of matches) {
  for (const h of [mt.a, mt.b]) overall[h] = (overall[h] || 0) + 1;
}
const wins = {};
for (const mt of matches) wins[mt.winner] = (wins[mt.winner] || 0) + 1;

fs.writeFileSync(path.join(OUT, 'matches.json'), JSON.stringify(matches, null, 1), 'utf8');
fs.writeFileSync(
  path.join(OUT, 'matches.csv'),
  'round_idx,round,a,b,winner\n' +
    matches.map((m) => `${m.round_idx},"${m.round}","${m.a}","${m.b}","${m.winner}"`).join('\n'),
  'utf8'
);

// 重复对局检查
const seen = new Set();
let dup = 0;
for (const m of matches) {
  const k = [m.a, m.b].sort().join('|');
  if (seen.has(k)) dup++;
  seen.add(k);
}

// ---- 4. 假设清单与轴分布 ---------------------------------------------------
const listOut = String(msgs.find((m) => m.message_index === 80)?.content || '');
const hypRows = listOut
  .split('\n')
  .map((l) => l.match(/^\[(\d+)\]\s+(\S+)\s+(\S+)\s+\|\s+(.*)$/))
  .filter(Boolean)
  .map((m) => ({
    idx: Number(m[1]),
    label: 'H' + String(Number(m[1]) + 1).padStart(2, '0'),
    axis: m[2],
    strategy: m[3],
    title: m[4].trim(),
  }));
const byAxis = {};
for (const h of hypRows) byAxis[h.axis] = (byAxis[h.axis] || 0) + 1;
const byStrategy = {};
for (const h of hypRows) byStrategy[h.strategy] = (byStrategy[h.strategy] || 0) + 1;

// ---- 5. 演化变体 -----------------------------------------------------------
const evolved = [];
for (const c of calls) {
  if (c.tool !== 'Write') continue;
  const fp = String(c.args.file_path || '');
  if (!/evolved_round\d\.json/.test(fp)) continue;
  const s = String(c.args.content || '');
  const re =
    /"label":\s*"(E\d\d)"[\s\S]{0,400}?"strategy":\s*"([a-z_]+)",\s*"parents":\s*\[([^\]]*)\]/g;
  let mm;
  while ((mm = re.exec(s))) {
    evolved.push({
      round: /round(\d)/.exec(fp)[1],
      label: mm[1],
      strategy: mm[2],
      parents: mm[3].split(',').map((x) => x.trim().replace(/"/g, '')).filter(Boolean),
      file: fp,
      write_idx: c.idx,
    });
  }
}

// ---- 6. 评审分工 -----------------------------------------------------------
const revA = String(msgs.find((m) => m.message_index === 108)?.content || '');
const assignA = /assigned\s*<class 'list'>\s*\[([^\]]*)\]/.exec(revA);
const tree = JSON.parse(fs.readFileSync(path.join(API, 'r3_swarm_tree.json'), 'utf8'));
const members = tree.nodes.map((n) => ({
  name: n.session_name,
  role: n.role,
  todos: `${n.todos_done}/${n.todos_total}`,
  todo_titles: n.todos.map((t) => t.title),
  sid: n.session_id,
}));

// ---- 7. 汇总 -----------------------------------------------------------------
const summary = {
  messages_total: msgs.length,
  types: msgs.reduce((a, m) => ((a[m.type] = (a[m.type] || 0) + 1), a), {}),
  tool_calls: calls.length,
  tool_hist: calls.reduce((a, c) => ((a[c.tool] = (a[c.tool] || 0) + 1), a), {}),
  subagent_messages_in_root: msgs.filter((m) => m.subagent_id).length,
  code_reads: codeReport,
  matches: {
    rounds: matchRounds.map((r) => ({ idx: r.idx, desc: r.desc, n: r.n })),
    total: matches.length,
    distinct_pairs: seen.size,
    duplicates: dup,
    per_hypothesis: overall,
    wins,
  },
  hypotheses: { n: hypRows.length, by_axis: byAxis, by_strategy: byStrategy, labels: hypRows.map((h) => `${h.label}:${h.axis}`) },
  evolved: evolved,
  reviewer_a_assigned: assignA ? assignA[1].replace(/['"\s]/g, '').split(',').filter(Boolean) : null,
  members,
};
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 1), 'utf8');

// 人读摘要
console.log('=== messages', summary.messages_total, JSON.stringify(summary.types));
console.log('=== tool calls', summary.tool_calls, JSON.stringify(summary.tool_hist));
console.log('=== subagent msgs in root', summary.subagent_messages_in_root);
console.log('=== code reads');
for (const c of codeReport) console.log('   #' + c.idx, c.out_len, 'bytes |', c.cmd);
console.log('=== tournament');
for (const r of summary.matches.rounds) console.log('   #' + r.idx, r.n, r.desc);
console.log('   total', matches.length, 'distinct', seen.size, 'dup', dup);
console.log('   per-hyp', JSON.stringify(overall));
console.log('   wins', JSON.stringify(wins));
console.log('=== hypotheses', hypRows.length, JSON.stringify(byAxis), JSON.stringify(byStrategy));
console.log('=== evolved', evolved.map((e) => `${e.label}(${e.strategy})<-${e.parents.join('+')}`).join(' '));
console.log('=== reviewer A assigned', summary.reviewer_a_assigned);
console.log('=== members');
for (const m of members) console.log('   ' + m.name.padEnd(20), m.todos, '|', m.todo_titles.length ? m.todo_titles[0] : '(no todos)');
