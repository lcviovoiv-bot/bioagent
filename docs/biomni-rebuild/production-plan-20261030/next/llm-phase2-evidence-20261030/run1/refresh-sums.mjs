import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const root = path.dirname(new URL(import.meta.url).pathname.replace(/^\//, '').replaceAll('%3A', ':'));
const names = ['source-3cd76d22.tar', 'npm-offline-cache.tgz', 'dependency-manifest.json',
  'libquery_engine-linux-arm64-openssl-1.1.x.so.node.gz', 'schema-engine-linux-arm64-openssl-1.1.x.gz',
  'manifest.json', 'run-validation.py', 'job.sh'];
const digest = (name) => createHash('sha256').update(readFileSync(path.join(root, name))).digest('hex');
writeFileSync(path.join(root, 'SHA256SUMS'), names.map((name) => `${digest(name)}  ${name}`).join('\n') + '\n');
console.log('SHA256SUMS refreshed for ' + names.length + ' bundle files');
