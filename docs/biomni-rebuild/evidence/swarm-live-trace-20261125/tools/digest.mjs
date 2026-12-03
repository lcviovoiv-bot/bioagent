// Digest a public replay into a compact, citable timeline + member table.
// Usage: node digest.mjs <r1|r2|r3>
import fs from 'node:fs';

const tag = process.argv[2];
const R = 'E:/tmp/biomni-swarm-20261125';
const root = JSON.parse(fs.readFileSync(`${R}/api/${tag}.json`, 'utf8'));
const tree = JSON.parse(fs.readFileSync(`${R}/api/${tag}_swarm_tree.json`, 'utf8'));
const res = JSON.parse(fs.readFileSync(`${R}/api/${tag}_results.json`, 'utf8'));

const clip = (s, n) => {
  s = String(s ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n) + ` …[${s.length}c]` : s;
};

const lines = [];
lines.push(`# ${tag} replay digest`);
lines.push(`session: ${root.session.session_name} | status=${root.session.session_status} | mode=${root.session.session_mode} | created=${root.session.created_at} | shared=${root.session.shared_at} | has_swarm=${root.session.has_swarm}`);
lines.push(`messages: ${root.messages.length} (total ${root.total_messages})`);
lines.push('');

// ---- plan
const plan = tree.swarm_plan;
lines.push('## swarm_plan');
if (plan) {
  lines.push(`tasks=${plan.tasks.length} repeat_if=${plan.repeat_if}`);
  lines.push('| # | kind | name | under | count | builds_on | next | role | note | stage |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|');
  plan.tasks.forEach((t, i) => {
    lines.push(`| ${i} | ${t.kind || 'task'} | ${t.name} | ${t.under || ''} | ${t.count ?? 1} | ${(t.builds_on || []).map(b => (typeof b === 'string' ? b : b.name)).join('; ')} | ${(t.next || []).map(x => (typeof x === 'string' ? x : `${x.name}${x.when ? ' [' + x.when + ']' : ''}`)).join('; ')} | ${clip(t.role, 60)} | ${clip(t.note, 80)} | ${t.stage || ''} |`);
  });
} else lines.push('(none)');
lines.push('');

// ---- tree
lines.push(`## tree nodes (${tree.nodes.length}, truncated=${tree.truncated}, status=${tree.session_status}, background_work=${tree.background_work}, awaiting_input=${tree.awaiting_input})`);
lines.push('| session_id | task_name | parent | status | todos | builds_on | role |');
lines.push('|---|---|---|---|---|---|---|');
tree.nodes.forEach(n => {
  lines.push(`| ${n.session_id} | ${n.task_name} | ${n.parent_session_id} | ${n.session_status} | ${n.todos_done}/${n.todos_total} | ${(n.builds_on || []).join('; ')} | ${clip(n.role, 70)} |`);
});
lines.push('');
// todo detail for nodes that have them
const withTodos = tree.nodes.filter(n => (n.todos || []).length && tree.nodes.length <= 60);
if (withTodos.length) {
  lines.push('## node todos');
  withTodos.forEach(n => {
    lines.push(`### ${n.task_name} (${n.session_id}) todos_stale=${n.todos_stale}`);
    n.todos.forEach(t => lines.push(`- [${t.status}] ${t.title}`));
  });
  lines.push('');
}

// ---- results
lines.push(`## results (total ${res.total}, limit ${res.limit}, skip ${res.skip})`);
(res.results || []).forEach(r => lines.push(`- ${JSON.stringify(r).slice(0, 400)}`));
lines.push('');

// ---- message timeline
lines.push('## message timeline');
lines.push('| idx | id | type | tool | args | result/out | exec_ms | files |');
lines.push('|---|---|---|---|---|---|---|---|');
root.messages.forEach(m => {
  const tcs = m.tool_calls || [];
  const args = tcs.map(tc => {
    const a = tc.arguments ?? tc.args ?? tc.input ?? tc.parameters;
    return `${tc.tool_name || tc.name || tc.function?.name}(${clip(typeof a === 'string' ? a : JSON.stringify(a), 260)})`;
  }).join(' ');
  let out = '';
  if (m.type === 'tool') out = clip(m.content, 260);
  else if (m.type === 'assistant') out = clip(m.content, 300);
  else out = clip(m.content, 300);
  const files = (m.result_files || []).map(f => f.file_name || f.name || f.file_id).slice(0, 6).join('; ');
  lines.push(`| ${m.message_index} | ${m.message_id} | ${m.type} | ${m.tool_name || ''} | ${args || '—'} | ${out} | ${m.execution_time_ms ?? ''} | ${files} |`);
});

fs.writeFileSync(`${R}/reports/${tag}.digest.md`, lines.join('\n'));
console.log(`wrote reports/${tag}.digest.md  ${lines.length} lines, ${(lines.join('\n').length / 1024).toFixed(0)}KB`);
