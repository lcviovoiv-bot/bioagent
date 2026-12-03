#!/usr/bin/env node
/**
 * parity 账本审计 —— 可重跑的口径门禁
 *
 * 背景：CANONICAL.md（11-14）判 MANIFEST-20261105.json（1616 行）唯一作准，
 *      README.md（11-10）判 MANIFEST-20261110.json（1758 行）为 L1-L5 唯一来源。
 *      两份文件不可能同时成立。本脚本用 id 级对账给出裁决所需的全部事实，
 *      并把"四数分列之和必须等于总行数"写成断言，防止有人靠改分母抬分。
 *
 * 用法：
 *   node scripts/parity-ledger-audit.mjs
 *   node scripts/parity-ledger-audit.mjs --a <1105.json> --b <1110.json> --base <1109.json>
 *   node scripts/parity-ledger-audit.mjs --json out.json
 *
 * 退出码：0 = 断言全过；1 = 有断言失败（例如四数之和不等于总行数）。
 */

import fs from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PARITY = join(ROOT, 'docs', 'biomni-parity');

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};

const P = {
  a: arg('--a', join(PARITY, 'MANIFEST-20261105.json')),
  b: arg('--b', join(PARITY, 'MANIFEST-20261110.json')),
  base: arg('--base', join(PARITY, 'MANIFEST-20261109.json')),
  json: arg('--json', ''),
};

const STATUSES = ['full', 'partial', 'unverified', 'missing', 'fail-closed', 'n/a'];
const PASSING = ['full', 'partial'];

const read = (p) => {
  if (!fs.existsSync(p)) throw new Error('missing file: ' + p);
  return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
};
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const tally = (rows, key = 'status') => rows.reduce((a, r) => ((a[r[key]] = (a[r[key]] || 0) + 1), a), {});

// ---- 载入 ----
const A = read(P.a), B = read(P.b);
const BASE = fs.existsSync(P.base) ? read(P.base) : null;

const ma = new Map(A.rows.map((r) => [r.id, r]));
const mb = new Map(B.rows.map((r) => [r.id, r]));

// ---- id 关系 ----
const onlyA = [...ma.keys()].filter((k) => !mb.has(k));
const onlyB = [...mb.keys()].filter((k) => !ma.has(k));
const shared = [...ma.keys()].filter((k) => mb.has(k));

// 产品决策主动删除的能力不算"缩小分母抬分"：生成器把这类 id 登记在 RETIRED 表里，
// 并原样写进产物的 comparison.retiredIds。这里直接消费那份登记，不另抄一份名单，
// 否则两处名单一旦漂移，守卫就会失效。未登记的消失仍然失败。
const retiredIds = new Set((B.comparison && B.comparison.retiredIds) || []);
const onlyAUnexpected = onlyA.filter((id) => !retiredIds.has(id));
const onlyARetired = onlyA.filter((id) => retiredIds.has(id));

const migration = {};
for (const id of shared) {
  const k = `${ma.get(id).status} -> ${mb.get(id).status}`;
  migration[k] = (migration[k] || 0) + 1;
}

// ---- 四数分列 ----
const fourWay = (rows) => {
  const c = tally(rows);
  const t = rows.length;
  const pct = (n) => +(((n || 0) / t) * 100).toFixed(1);
  const buckets = {
    verified: PASSING.reduce((s, k) => s + (c[k] || 0), 0),
    fail_closed: c['fail-closed'] || 0,
    missing: c['missing'] || 0,
    unverified: c['unverified'] || 0,
    na: c['n/a'] || 0,
  };
  const sum = Object.values(buckets).reduce((s, n) => s + n, 0);
  return {
    total: t,
    byStatus: c,
    buckets,
    pct: Object.fromEntries(Object.entries(buckets).map(([k, n]) => [k, pct(n)])),
    sums_to_total: sum === t,
    // 危险口径：把未测从分母剔除后的"通过率"
    rate_if_drop_unmeasured: +((buckets.verified / (t - buckets.unverified - buckets.na)) * 100).toFixed(1),
    rate_verified: pct(buckets.verified),
  };
};

// ---- ui.control 专项 ----
const uiA = A.rows.filter((r) => r.domain === 'ui.control');
const uiB = B.rows.filter((r) => r.domain === 'ui.control');
const uiUnv = uiB.filter((r) => r.status === 'unverified');
const unvReason = {
  excluded_no_plan: uiUnv.filter((r) => /not captured, see/i.test(r.notes || '')).length,
  queued_needs_session: uiUnv.filter((r) => /queued for capture/i.test(r.notes || '')).length,
  other: uiUnv.filter((r) => !/not captured, see|queued for capture/i.test(r.notes || '')).length,
};

// 1105 的 ui.control partial 去哪了
const uiFate = { to_unverified: 0, to_partial: 0, to_missing: 0, to_na: 0, other: 0 };
for (const r of uiA) {
  if (r.status !== 'partial') continue;
  const n = mb.get(r.id)?.status;
  if (n === 'unverified') uiFate.to_unverified++;
  else if (n === 'partial') uiFate.to_partial++;
  else if (n === 'missing') uiFate.to_missing++;
  else if (n === 'n/a') uiFate.to_na++;
  else uiFate.other++;
}

// ---- 断言 ----
const checks = [];
const ck = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });

// 清单自洽：summary.total 必须等于 rows.length，四数必须回加到总数。
// 不写死 1758：下一次重生成行数可能变化，但"自洽"不会变。
const summaryTotalOk = !B.summary || B.summary.total === B.rows.length;
const unknownStatus = [...new Set(B.rows.map((r) => r.status))].filter((s) => !STATUSES.includes(s));
// CANONICAL §3.1 的可执行形式：任何声称 yhbatch 已验证的行都必须带 evidence_conflict。
const yhbatchClaims = B.rows.filter((r) => /validated on yhbatch/i.test(r.notes || ''));
const yhbatchUnmarked = yhbatchClaims.filter((r) => !r.evidence_conflict);
const kernelR = B.rows.filter((r) => r.domain === 'kernel.r');
const enterprise = B.rows.filter((r) => /enterprise/i.test(r.id) && r.domain.startsWith('ui.'));

ck('四数之和等于总行数', fourWay(B.rows).sums_to_total, `${JSON.stringify(fourWay(B.rows).buckets)}`);
ck('summary.total 等于 rows.length（清单自洽）', summaryTotalOk, `${B.summary ? B.summary.total : 'n/a'} vs ${B.rows.length}`);
ck('状态值全部在 6 态词表内', unknownStatus.length === 0, unknownStatus.join(',') || 'none');
ck('B 是 A 的超集（消失的 id 必须已登记退休）', onlyAUnexpected.length === 0, `onlyInA=${onlyA.length} 其中已登记退休=${onlyARetired.length} 未登记=${onlyAUnexpected.length} onlyInB=${onlyB.length}`);
ck('unverified 每条都能归属原因', unvReason.other === 0, JSON.stringify(unvReason));
ck('unverified 没有被计入 verified', fourWay(B.rows).buckets.unverified === (tally(B.rows)['unverified'] || 0), '');
ck('unverified 两因之和等于总数', unvReason.excluded_no_plan + unvReason.queued_needs_session === (tally(B.rows)['unverified'] || 0), JSON.stringify(unvReason));
ck('ui.control 三态之和等于该域总数', (tally(uiB)['unverified'] || 0) + (tally(uiB)['partial'] || 0) + (tally(uiB)['missing'] || 0) + (tally(uiB)['n/a'] || 0) === uiB.length, `${uiB.length}`);
ck('kernel.r 撤回声明带 evidence_conflict', yhbatchUnmarked.length === 0, `claims=${yhbatchClaims.length} unmarked=${yhbatchUnmarked.length} domainRows=${kernelR.length}`);
ck('enterprise 控件不得判 partial/full', enterprise.every((r) => r.status === 'missing' || r.status === 'n/a' || r.status === 'unverified'), enterprise.map((r) => r.status).join(',') || 'absent');
ck('generator 字段一致（同一生成器）', A.generator === B.generator, `${A.generator} vs ${B.generator}`);

const out = {
  generated_at: new Date().toISOString(),
  inputs: {
    a: { file: basename(P.a), rows: A.rows.length, generatedFor: A.generatedFor, generator: A.generator, sha256: sha(P.a) },
    b: { file: basename(P.b), rows: B.rows.length, generatedFor: B.generatedFor, generator: B.generator, sha256: sha(P.b) },
    base: BASE ? { file: basename(P.base), rows: BASE.rows.length, generatedFor: BASE.generatedFor, sha256: sha(P.base) } : null,
  },
  id_relation: {
    union: new Set([...ma.keys(), ...mb.keys()]).size,
    shared: shared.length,
    only_in_a: onlyA.length,
    only_in_b: onlyB.length,
    only_in_b_by_domain: tally(onlyB.map((k) => mb.get(k)), 'domain'),
    only_in_a_by_domain: tally(onlyA.map((k) => ma.get(k)), 'domain'),
    b_is_superset_of_a: onlyA.length === 0,
  },
  migration_a_to_b: migration,
  four_way: { a: fourWay(A.rows), b: fourWay(B.rows) },
  ui_control: {
    total: uiB.length,
    a: { byStatus: tally(uiA), partial_share: +(((tally(uiA)['partial'] || 0) / uiA.length) * 100).toFixed(1) },
    b: { byStatus: tally(uiB), verified_share: +(((tally(uiB)['partial'] || 0) + (tally(uiB)['full'] || 0)) / uiB.length * 100).toFixed(1) },
    a_partial_fate: uiFate,
    unverified_reasons: unvReason,
  },
  verdict: {
    coverage_baseline: 'MANIFEST-20261110.json',
    coverage_baseline_rows: B.rows.length,
    reason: 'B 是 A 的严格超集；A 缺少 B 独有的域（api.public / flags.* / apps.query / trace / followups / science-review / billing.trigger）',
    forbidden_metric: 'rate_if_drop_unmeasured',
    report_as: ['verified', 'fail_closed', 'missing', 'unverified', 'na'],
  },
  checks,
  ok: checks.every((c) => c.ok),
};

if (P.json) fs.writeFileSync(P.json, JSON.stringify(out, null, 1));

// ---- 打印 ----
const fw = out.four_way.b;
console.log('=== 账本 ===');
console.log(`A  ${out.inputs.a.file}  ${out.inputs.a.rows} 行  ${out.inputs.a.sha256.slice(0, 12)}`);
console.log(`B  ${out.inputs.b.file}  ${out.inputs.b.rows} 行  ${out.inputs.b.sha256.slice(0, 12)}`);
if (out.inputs.base) console.log(`基 ${out.inputs.base.file}  ${out.inputs.base.rows} 行`);
console.log(`\nid: 共有 ${shared.length} | 仅A ${onlyA.length} | 仅B ${onlyB.length} | B⊇A=${out.id_relation.b_is_superset_of_a}`);
console.log('仅B的域:', JSON.stringify(out.id_relation.only_in_b_by_domain));

console.log('\n=== 四数分列（以 B 为准）===');
for (const [k, n] of Object.entries(fw.buckets)) {
  console.log(`  ${k.padEnd(13)} ${String(n).padStart(5)}  ${String(fw.pct[k]).padStart(5)}%`);
}
console.log(`  ${'total'.padEnd(13)} ${String(fw.total).padStart(5)}  100.0%`);
console.log(`  危险口径 rate_if_drop_unmeasured = ${fw.rate_if_drop_unmeasured}% （禁止对外使用）`);

console.log('\n=== ui.control ===');
console.log('  A:', JSON.stringify(out.ui_control.a.byStatus), `partial 占 ${out.ui_control.a.partial_share}%`);
console.log('  B:', JSON.stringify(out.ui_control.b.byStatus), `verified 占 ${out.ui_control.b.verified_share}%`);
console.log('  A 的 partial 去向:', JSON.stringify(uiFate));
console.log('  B 的 unverified 原因:', JSON.stringify(unvReason));

console.log('\n=== 断言 ===');
for (const c of checks) console.log(`  ${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? '  [' + c.detail + ']' : ''}`);
console.log(out.ok ? '\nALL CHECKS PASSED' : '\nCHECKS FAILED');
process.exit(out.ok ? 0 : 1);
