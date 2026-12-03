// Cross-replay: approval / steering / plan_review / delegation contract.
import fs from 'node:fs';
const R = 'E:/tmp/biomni-swarm-20261125';
const out = [];
const log = (...a) => { const s = a.join(' '); out.push(s); console.log(s); };
const clip = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + `…[${s.length}c]` : s; };

for (const tag of ['r1', 'r2', 'r3']) {
  const root = JSON.parse(fs.readFileSync(`${R}/api/${tag}.json`, 'utf8'));
  const tree = JSON.parse(fs.readFileSync(`${R}/api/${tag}_swarm_tree.json`, 'utf8'));
  const ms = root.messages;
  log(`\n${'='.repeat(70)}\n${tag}  ${root.session.session_name}   msgs=${ms.length}\n${'='.repeat(70)}`);

  // plan_review / clarification / planmode signals
  const pr = ms.filter(m => m.plan_review);
  log(`[plan_review] ${pr.length}`);
  pr.forEach(m => log(`  idx=${m.message_index} ${clip(JSON.stringify(m.plan_review), 700)}`));

  const cl = ms.filter(m => (m.clarification_questions || []).length || m.is_clarification_response);
  log(`[clarification] ${cl.length} messages; questions=${cl.reduce((a, m) => a + (m.clarification_questions || []).length, 0)}`);
  cl.slice(0, 6).forEach(m => log(`  idx=${m.message_index} type=${m.type} q=${(m.clarification_questions || []).map(q => clip(typeof q === 'string' ? q : (q.question || q.text), 120)).join(' || ')} resp=${clip(m.clarification_response, 100)}`));

  const pm = ms.filter(m => (m.tool_calls || []).some(tc => /PlanMode/i.test(tc.tool_name || tc.name || '')) || /PlanMode/.test(m.tool_name || ''));
  log(`[plan mode] ${pm.length} calls`);
  pm.forEach(m => {
    const tc = (m.tool_calls || [])[0];
    log(`  idx=${m.message_index} ${tc ? (tc.tool_name || tc.name) + ' ' + clip(JSON.stringify(tc.arguments ?? tc.args ?? tc.input), 400) : m.tool_name}`);
  });

  // approval decisions from user
  const userMsgs = ms.filter(m => m.type === 'user');
  log(`[user turns] ${userMsgs.length}`);
  userMsgs.forEach(m => log(`  idx=${m.message_index} t=${m.created_at} kind=${m.message_kind || ''} :: ${clip(m.content, 500)}`));

  // delegation prompts sent by lead
  const delegate = ms.filter(m => (m.tool_calls || []).some(tc => /SendUserMessage|delegate|spawn|task/i.test(tc.tool_name || tc.name || '')));
  log(`[lead->child or user messages] ${delegate.length}`);
  delegate.slice(0, 8).forEach(m => {
    const tc = (m.tool_calls || [])[0];
    const a = tc?.arguments ?? tc?.args ?? tc?.input;
    log(`  idx=${m.message_index} ${tc?.tool_name || tc?.name} :: ${clip(typeof a === 'string' ? a : JSON.stringify(a), 320)}`);
  });

  // plan vs tree name match
  const plan = tree.swarm_plan;
  if (plan) {
    const nodeNames = new Set(tree.nodes.map(n => (n.task_name || '').trim()));
    const planNames = plan.tasks.map(t => t.name);
    const matched = planNames.filter(n => nodeNames.has(n));
    log(`[plan<->tree] plan=${planNames.length} nodes=${tree.nodes.length} exact-match=${matched.length}`);
    log(`  plan tasks with no matching node: ${planNames.filter(n => !nodeNames.has(n)).length}`);
    const sample = planNames.filter(n => !nodeNames.has(n)).slice(0, 8);
    log(`  e.g. ${sample.join(' | ')}`);
    const taskOnly = plan.tasks.filter(t => (t.kind || 'task') === 'task');
    log(`  kind=task: ${taskOnly.length}, sum(count)=${taskOnly.reduce((a, t) => a + (t.count || 1), 0)}`);
  }
}
fs.writeFileSync(`${R}/reports/cross-approval.md`, '# 跨回放：审批/干预/委派契约\n\n```\n' + out.join('\n') + '\n```\n');
