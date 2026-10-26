/**
 * r8_scripts.js —— 第8轮：抓技能包内的可执行脚本源码（平台规则的最终出处）
 * 全部 GET，零额度消耗。
 *
 * 用法: node r8_scripts.js <port> <outdir>
 */
'use strict';
const fs = require('fs');
const PORT = process.argv[2] || '9333';
const OUTDIR = process.argv[3] || 'D:/Bioserver/_rea_web/r8';
fs.mkdirSync(OUTDIR, { recursive: true });
const API = 'https://api.phylo.bio';
const SID = 'sess_fe126540427e';

const MOD = 'skill_a17672704d3aebe3732a6019c9abf454';  // nextflow-module-author
const ANA = 'skill_3b0f28f5e91e373bd891d0fcc1078bde';  // nextflow-from-analysis
const VAL = 'skill_d4b0864d45f94e9f8e11e696a7908ea5';  // nextflow-hpc-validate

// [保存名, 技能, 相对路径]
const TARGETS = [
  ['preflight_py', VAL, 'scripts/preflight.py'],
  ['submission_py', VAL, 'scripts/submission.py'],
  ['concordance_py', VAL, 'scripts/concordance.py'],
  ['nfcore_index_py', MOD, 'scripts/nfcore_index.py'],
  ['registry_py', MOD, 'scripts/registry.py'],
  ['nfcore_github_py', MOD, 'scripts/nfcore_github.py'],
  ['find_container_py', MOD, 'scripts/find_container.py'],
  ['vendor_nfcore_py', MOD, 'scripts/vendor_nfcore.py'],
  ['module_flags_py', MOD, 'scripts/module_flags.py'],
  ['check_wiring_py', MOD, 'scripts/check_wiring.py'],
  ['check_ext_args_py', MOD, 'scripts/check_ext_args.py'],
  ['lint_module_py', MOD, 'scripts/lint_module.py'],
  ['scaffold_local_module_py', MOD, 'scripts/scaffold_local_module.py'],
  ['smoke_local_module_py', MOD, 'scripts/smoke_local_module.py'],
  ['validate_local_scripts_py', MOD, 'scripts/validate_local_scripts.py'],
  ['offline_and_registry_md', MOD, 'references/offline-and-registry.md'],
  ['nfcore_module_conventions_md', MOD, 'references/nf-core-module-conventions.md'],
  ['step_mapping_md', ANA, 'references/step-mapping.md'],
  ['render_configs_py', ANA, 'scripts/render_configs.py'],
  ['timings_py', ANA, 'scripts/timings.py'],
  ['extract_trace_py', ANA, 'scripts/extract_trace.py'],
  ['compose_py', ANA, 'scripts/compose.py'],
  ['tpl_main_nf', ANA, 'templates/pipeline/main.nf'],
  ['tpl_workflows_pipeline_nf', ANA, 'templates/pipeline/workflows/pipeline.nf'],
  ['tpl_sw_versions_main_nf', ANA, 'templates/pipeline/modules/local/software_versions/main.nf'],
  ['tpl_samplesheet_fastq_nf', ANA, 'templates/pipeline/subworkflows/local/samplesheet_fastq/main.nf'],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const pages = list.filter((x) => x.type === 'page');
  let target = pages.find((p) => p.url.includes('biomni.phylo.bio'));
  if (!target) {
    target = pages[0];
    const ws0 = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => { ws0.onopen = r; });
    ws0.send(JSON.stringify({ id: 1, method: 'Page.navigate', params: { url: `https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/${SID}` } }));
    await sleep(15000);
    ws0.close();
  }
  if (!target) { console.log('NO TARGET'); process.exit(2); }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const waiters = new Map();
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  console.log('CDP OK ->', target.url);
  function send(method, params) {
    const i = ++id;
    ws.send(JSON.stringify({ id: i, method, params: params || {} }));
    return new Promise((r) => waiters.set(i, r));
  }
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const cb = waiters.get(m.id); if (cb) { waiters.delete(m.id); cb(m); } }
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable', { maxResourceBufferSize: 80 * 1024 * 1024, maxTotalBufferSize: 400 * 1024 * 1024 });

  async function get(url, tries = 4) {
    const expr = `(async()=>{try{let r=await fetch(${JSON.stringify(url)},{credentials:'include',headers:{'X-Platform':'web'}});let t=await r.text();return JSON.stringify({s:r.status,b:t})}catch(e){return JSON.stringify({s:0,err:String(e)})}})()`;
    for (let k = 0; k < tries; k++) {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout: 60000 });
      const v = (((r.result || {}).result || {}).value) || '';
      let o = null;
      try { o = JSON.parse(v); } catch (e) { o = null; }
      if (o && o.s && o.s !== 0) return o;
      console.log(`   retry ${k + 1} -> ${v.slice(0, 100)}`);
      await sleep(2500);
    }
    return { s: -1, err: 'giveup' };
  }

  const log = [];
  for (const [name, skill, path] of TARGETS) {
    const url = `${API}/v2/know-how/skills/${skill}/files/${encodeURIComponent(path)}?projection=published`;
    const o = await get(url);
    const ext = path.endsWith('.md') ? '.md' : (path.endsWith('.nf') ? '.nf' : (path.endsWith('.py') ? '.py' : '.txt'));
    if (o.s === 200) fs.writeFileSync(`${OUTDIR}/${name}${ext}`, o.b, 'utf8');
    console.log(`  [${o.s}] ${String((o.b || '').length).padStart(7)}  ${name}${ext}`);
    log.push({ name: name + ext, skill, path, status: o.s, chars: (o.b || '').length });
    await sleep(300);
  }

  fs.writeFileSync(`${OUTDIR}/_manifest.json`, JSON.stringify(log, null, 2), 'utf8');
  console.log('\n== 汇总 ==');
  const ok = log.filter((l) => l.status === 200).length;
  console.log(`  成功 ${ok}/${log.length}，总字节 ${log.reduce((a, b) => a + b.chars, 0)}`);
  for (const l of log) if (l.status !== 200) console.log(`  FAIL ${l.status} ${l.name}`);
  ws.close();
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
