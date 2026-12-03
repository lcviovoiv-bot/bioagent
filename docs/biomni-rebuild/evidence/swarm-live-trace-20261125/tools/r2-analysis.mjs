// r2-analysis.mjs — 只读、可复算。输入仅本地已落盘的三份 API JSON。
// 运行: node E:/tmp/biomni-swarm-20261125/tools/r2-analysis.mjs
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'E:/tmp/biomni-swarm-20261125';
const MSG = JSON.parse(fs.readFileSync(path.join(BASE, 'api/r2.json'), 'utf8'));
const TREE = JSON.parse(fs.readFileSync(path.join(BASE, 'api/r2_swarm_tree.json'), 'utf8'));
const RES = JSON.parse(fs.readFileSync(path.join(BASE, 'api/r2_results.json'), 'utf8'));

const messages = MSG.messages;
const nodes = TREE.nodes;
const plan = TREE.swarm_plan.tasks;
const results = RES.results;

const out = [];
const say = (...a) => { const s = a.join(' '); out.push(s); };

// ---------- 1. 轮边界 ----------
const roundOf = (name) => {
  const m = /^R(\d+)\s/.exec(name || '');
  return m ? Number(m[1]) : 0;
};
const byRound = {};
for (const n of nodes) {
  const r = roundOf(n.task_name);
  (byRound[r] ||= []).push({
    sid: n.session_id,
    name: n.task_name,
    buildson: n.builds_on,
    role: n.role,
    todos: `${n.todos_done}/${n.todos_total}`,
  });
}
say('=== 1. 轮边界 ===');
say('nodes total', nodes.length, '| depth 全为0（parent 都是 replay-share root）:',
  new Set(nodes.map(n => n.parent_session_id)).size, '个不同 parent');
for (const r of Object.keys(byRound).sort((a, b) => a - b)) {
  say(`R${r}: ${byRound[r].length} 个`, byRound[r].map(x => x.name.replace(/^R\d+\s+Idea:\s*/, '')).join(' , '));
}
// builds_on 关系
const buildPairs = {};
for (const n of nodes) buildPairs[JSON.stringify(n.builds_on)] = (buildPairs[JSON.stringify(n.builds_on)] || 0) + 1;
say('node.builds_on 分布:', JSON.stringify(buildPairs));

// plan 17 条 vs 50 节点
say('\nplan tasks/step:');
let planSteps = 0, planTasks = 0, planCountSum = 0;
for (const p of plan) {
  if (p.kind === 'task') planTasks++;
  else planSteps++;
  planCountSum += (p.count || 0);
  say(` - [${p.kind}] ${p.name} count=${p.count} builds_on=${JSON.stringify(p.builds_on.map(b => b.name))} stage=${p.stage}`);
}
say(`plan: steps=${planSteps} tasks=${planTasks} count合计=${planCountSum}`);

// plan 的 task 条目 count 与节点数对账
const ideaNodes = nodes.filter(n => /Idea:/.test(n.task_name));
say(`Idea 节点=${ideaNodes.length}（plan 5 个 task 条目 × count 10 = ${plan.filter(p => p.kind === 'task').reduce((s, p) => s + p.count, 0)}）`);

// ---------- 2. 跨轮交接证据 ----------
say('\n=== 2. 跨轮交接证据（在根会话 247 条消息里找） ===');
const tool = (m) => (m.tool_calls || []).map(t => t.name);
const argsText = (m) => JSON.stringify((m.tool_calls || []).map(t => t.args || {}));
const textOf = (m) => `${m.content || ''} ${argsText(m)}`;

// 2a 引用了 round2/round3... 路径或上一轮产物
const roundPathRe = /round([2-5])\//g;
const hits = [];
for (const m of messages) {
  const txt = textOf(m);
  const found = new Set();
  let mm;
  while ((mm = roundPathRe.exec(txt))) found.add(mm[1]);
  if (found.size) hits.push({ idx: m.message_index, id: m.message_id, type: m.type, tool: tool(m).join(','), rounds: [...found].join(',') });
}
const hitsByType = {};
for (const h of hits) { const k = h.tool || h.type; hitsByType[k] = (hitsByType[k] || 0) + 1; }
say('引用 roundN/ 路径的消息数:', hits.length, '按工具:', JSON.stringify(hitsByType));
say('前 12 条:');
for (const h of hits.slice(0, 12)) say(`  idx=${h.idx} ${h.id} ${h.type}/${h.tool} rounds=round${h.rounds}`);

// 2b 委派消息里是否列上一轮结果：找 SendUserMessage/派生子任务 notebook cell 里的 "ROUND" "best" "previous"
say('\n--- 委派内容里提到 previous/best/leaderboard/round 的消息（type=assistant 且 tool 是 NotebookEdit/Bash/Write/SendUserMessage）---');
const handRe = /(previous (round|best)|round[- ]?1|R1 winner|best performer|leaderboard|carry(ing)? (the )?best)/i;
const handHits = messages.filter(m => m.type === 'assistant' && handRe.test(textOf(m)));
say('命中数:', handHits.length);
for (const m of handHits.slice(0, 20)) {
  const t = textOf(m);
  const ki = t.search(handRe);
  say(`  idx=${m.message_index} ${m.message_id} [${tool(m)}] …${t.slice(Math.max(0, ki - 60), ki + 140).replace(/\s+/g, ' ')}…`);
}

// 2c Read 工具目标（是否有前轮文件）
say('\n--- 根会话 Read 调用的目标文件 ---');
const reads = [];
for (const m of messages) for (const tc of (m.tool_calls || [])) {
  if (tc.name === 'Read') reads.push({ idx: m.message_index, id: m.message_id, fp: tc.args?.file_path });
}
const readPaths = {};
for (const r of reads) readPaths[r.fp] = (readPaths[r.fp] || 0) + 1;
say('Read 次数', reads.length, '唯一路径', Object.keys(readPaths).length);
for (const [p, c] of Object.entries(readPaths)) say(`  ${c}× ${p}`);

// 2d 产物命名是否带轮次
say('\n--- results 端点产物名 ---');
const resRounds = {};
for (const r of results) {
  const m = /(?:round|r)([1-5])/i.exec(r.name);
  const k = m ? `R${m[1]}` : 'no-round-prefix';
  (resRounds[k] ||= []).push(r.name);
}
for (const [k, v] of Object.entries(resRounds)) say(`  ${k}: ${v.join(' , ')}`);

// 2e 找 R2/R3 的派生子任务 cell 里传给子任务的具体输入（上一轮目录）
say('\n--- 每个 round 派生子任务的那条消息（NotebookEdit 含 "child task"/ROOT/COMMON）---');
for (const m of messages) {
  const t = textOf(m);
  if (m.type === 'assistant' && /Round-\d child|Start 10 Round|parallel children|child tasks in parallel|10 .*child/i.test(t)) {
    const r2 = [...new Set((t.match(/round[1-5]/gi) || []).map(s => s.toLowerCase()))].join(',');
    const r1 = [...new Set((t.match(/round1/gi) || []).map(s => s.toLowerCase()))].join(',');
    say(`  idx=${m.message_index} ${m.message_id} tool=${tool(m)} 提及轮次=${r2 || '(无)'}`);
  }
}

// 2f 成员侧交接声明：节点 todo 里引用前轮
say('\n--- 节点 todo 引用前轮（成员侧交接声明）---');
const prevRe = /(round-?\d|R\d artifacts|R\d[- ]winning|R\d checkpoint|R\d KPGT|round-\d winner)/i;
let prevN = 0;
for (const n of nodes) {
  const hit = (n.todos || []).filter(t => prevRe.test(t.title));
  if (hit.length) { prevN++; say(`  ${n.task_name} :: ${hit.map(h => h.title).join(' | ')}`); }
}
say('  命中节点数', prevN, '/', nodes.length);

// ---------- 3. 评测口径 ----------
say('\n=== 3. 评测口径（根会话可见性） ===');
const metricTokens = {
  'RMSE': /rmse/i, 'MAE': /\bmae\b|mean[ _]absolute/i, 'R2': /\br2\b|r\^2|r²|macro_r2/i,
  'Spearman': /spearman|rho/i, 'scaffold_split': /scaffold/i, 'random_split': /random[ _]split/i,
  'minus_scaffold': /minus[- ]?scaffold|minimum scaffold|min_?scaffold/i,
};
for (const [k, re] of Object.entries(metricTokens)) {
  const ms = messages.filter(m => re.test(textOf(m)));
  say(`${k}: 可见=${ms.length > 0} 命中 ${ms.length} 条` + (ms.length ? ` 首个 idx=${ms[0].message_index} ${ms[0].message_id}` : ''));
}
// split 细节
say('\n--- split 描述（含 "981" "3924" "zero scaffold overlap"）---');
for (const re of [/scaffold overlap/i, /98[0-9]/]) {
  const m = messages.find(x => re.test(textOf(x)));
  if (m) say(`  idx=${m.message_index} ${m.message_id} ${textOf(m).match(/.{0,100}(scaffold overlap|981|980).{0,120}/is)?.[0]?.replace(/\s+/g, ' ')}`);
}
// 失败实验
say('\n--- 失败/报错可见性 ---');
const errs = messages.filter(m => m.error || (m.type === 'tool' && /Traceback|Error|failed|failed:/i.test(m.content || '')));
say('error 字段或 tool 输出含 Error/Traceback/failed 的消息:', errs.length);
for (const m of errs.slice(0, 10)) say(`  idx=${m.message_index} ${m.message_id} [${m.tool_name || m.type}] ${(m.content || JSON.stringify(m.error) || '').slice(0, 120).replace(/\s+/g, ' ')}`);

// 每轮 leaderboard 更新（Merge 步骤）出现位置
say('\n--- leaderboard / Merge 相关消息 ---');
for (const m of messages.filter(x => /leaderboard|Merge R\d|rank results/i.test(textOf(x))).slice(0, 14)) {
  say(`  idx=${m.message_index} ${m.message_id} [${tool(m).join(',') || m.type}] ${textOf(m).replace(/\s+/g, ' ').slice(0, 140)}`);
}

// ---------- 4. 轮内并发 ----------
say('\n=== 4. 轮内并发 ===');
say('tree 节点含时间戳字段:', Object.keys(nodes[0]).filter(k => /time|created|start|end/i.test(k)).join(',') || '(无)');
// 派生子任务 cell 的执行时长
say('\n启动子任务 cell 的 NotebookEdit 执行时长（root 侧）:');
for (const m of messages) {
  const idx = messages.findIndex(x => x.message_id === m.message_id);
  const nt = messages[idx + 1];
  if (m.type === 'assistant' && nt && nt.type === 'tool' && /child task|Start 10|parallel/i.test(textOf(m))) {
    say(`  idx=${m.message_index} → next tool idx=${nt.message_index} exec_ms=${nt.execution_time_ms}`);
  }
}
// 每个 round 的 idea 节点创建批次：靠消息里 "-> sess_xxx" 的映射条数
say('\n每批派生子任务时一次返回的 session 映射条数（消息内含 "-> sess_" 的计数）:');
for (const m of messages) {
  const c = (textOf(m).match(/->\s*sess_[0-9a-f]+/g) || []).length;
  if (c) say(`  idx=${m.message_index} ${m.message_id} 映射数=${c}`);
}

// ---------- 5. 谁做汇总 ----------
say('\n=== 5. 汇总者 ===');
// 读 leaderboard、写 leaderboard、Bash 汇总
const merger = messages.filter(m => /cyp_swarm_leaderboard|macro_rmse|rank/i.test(textOf(m)) && m.type === 'assistant');
say('root assistant 参与汇总的消息数:', merger.length);
for (const m of merger.slice(0, 16)) say(`  idx=${m.message_index} ${m.message_id} tools=${tool(m).join(',') || '(text)'}`);
// 是否有子 agent 消息（subagent_* 字段）
const subMsgs = messages.filter(m => m.subagent_id || m.subagent_name || m.is_system_delegated);
say('\n带 subagent_* / is_system_delegated 的消息数:', subMsgs.length);
const subNames = {};
for (const m of subMsgs) { const k = m.subagent_name || m.subagent_display_name || '(none)'; subNames[k] = (subNames[k] || 0) + 1; }
say('subagent 名:', JSON.stringify(subNames));

// 汇总输出
const outPath = path.join(BASE, 'reports/r2-analysis.out.txt');
fs.writeFileSync(outPath, out.join('\n'));
console.log(out.join('\n'));
console.log('\n[saved]', outPath);
