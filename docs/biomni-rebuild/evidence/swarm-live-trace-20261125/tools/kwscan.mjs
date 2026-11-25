// Keyword scanner over downloaded chunks. Read-only.
import fs from 'node:fs';
import path from 'node:path';

const dir = 'frontend/chunks';
const kws = process.argv.slice(2);
const files = fs.readdirSync(dir).filter(f => f.endsWith('.js'));
const rows = [];
for (const f of files) {
  const s = fs.readFileSync(path.join(dir, f), 'utf8');
  for (const kw of kws) {
    let idx = -1, n = 0;
    while ((idx = s.indexOf(kw, idx + 1)) !== -1 && n < 6) {
      rows.push({ kw, file: f, offset: idx, ctx: s.slice(Math.max(0, idx - 100), idx + 100).replace(/\n/g, ' ') });
      n++;
    }
    if (n >= 6) rows.push({ kw, file: f, offset: -1, ctx: `…(${n}+ hits, truncated)` });
  }
}
const byKw = {};
for (const r of rows) (byKw[r.kw] ||= []).push(r);
for (const kw of kws) {
  const rs = byKw[kw] || [];
  console.log(`\n### ${kw}  (${rs.length} hits, ${new Set(rs.map(r => r.file)).size} files)`);
  for (const r of rs.slice(0, 14)) console.log(`  ${r.file} @${r.offset}\n     ${r.ctx}`);
}
