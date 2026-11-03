import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.dirname(fileURLToPath(import.meta.url));
const repo = 'E:\\ResDomain\\_tmp\\llm-phase2-integration-20261030';
const assets = 'E:\\ResDomain\\outputs\\tianhe-batch2-20261030';
const commit = '3cd76d22fc56a17b4b3e9ea5cf50615f28307e2e';
const lockSha = '7d423f365b3601a432ca6b576028790ad6d0260861b04a0de5d7d3418b10df06';
function git(...args) {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
}
function sha(file) { return createHash('sha256').update(readFileSync(file)).digest('hex'); }
const head = git('rev-parse', 'HEAD');
if (head !== commit) throw new Error(`worktree HEAD ${head} != ${commit}`);
const status = git('status', '--porcelain');
if (status) throw new Error(`worktree is not clean: ${status}`);
if (sha(path.join(repo, 'package-lock.json')) !== lockSha) throw new Error('package-lock SHA256 mismatch');
const tracked = git('ls-tree', '-r', '--name-only', commit).split(/\r?\n/);
const unsafe = tracked.filter((p) => /(^|\/)(id_rsa|credentials\.json|secrets?\.(json|ya?ml)|[^/]+\.(pem|p12|pfx|key))$/i.test(p));
if (unsafe.length) throw new Error(`refusing to archive environment or credential-like paths: ${unsafe.join(', ')}`);
const archive = path.join(out, `source-${commit.slice(0, 8)}.tar`);
const include = ['.gitattributes', 'AGENTS.md', 'package.json', 'package-lock.json', 'next.config.ts',
  'postcss.config.mjs', 'eslint.config.mjs', 'components.json', 'tsconfig.json', 'src', 'tests', 'prisma', 'scripts',
  'config', 'control', 'integrations', 'services', 'cli', 'pipelines', 'data', 'public', 'vendor',
  'docs/biomni-rebuild/context-compaction-20261030.md'];
const ar = spawnSync('git', ['-C', repo, 'archive', '--format=tar', `--output=${archive}`, commit, ...include,
  ':(exclude,glob)**/.env*', ':(exclude,glob).env*', ':(exclude,glob)vendor/biogenius/RAGadd/**/*.pdf',
  ':(exclude,glob)vendor/biogenius/doc/**'], { encoding: 'utf8' });
if (ar.status !== 0) throw new Error(`git archive failed: ${ar.stderr}`);
const listed = spawnSync('tar', ['-tf', archive], { encoding: 'utf8' });
if (listed.status !== 0) throw new Error(`cannot inspect source archive: ${listed.stderr}`);
const archivedEnv = listed.stdout.split(/\r?\n/).filter((p) => /(^|\/)\.env[^/]*$/.test(p));
if (archivedEnv.length) throw new Error(`source archive includes environment files: ${archivedEnv.join(', ')}`);
const files = [{ name: path.basename(archive), sha256: sha(archive), bytes: statSync(archive).size }];
for (const name of ['npm-offline-cache.tgz', 'dependency-manifest.json', 'libquery_engine-linux-arm64-openssl-1.1.x.so.node.gz', 'schema-engine-linux-arm64-openssl-1.1.x.gz']) {
  const src = path.join(assets, name), dst = path.join(out, name);
  if (!existsSync(src)) throw new Error(`missing reusable asset ${src}`);
  copyFileSync(src, dst);
  files.push({ name, sha256: sha(dst), bytes: statSync(dst).size });
}
const manifest = {
  candidate_commit: commit,
  source_archive: path.basename(archive),
  package_lock_sha256: lockSha,
  source_files: tracked.length,
  platform: 'linux-arm64-glibc-openssl1.1',
  resource_request: { partition: 'ft_test', nodes: 1, cpus: 4, memory: '24G', walltime: '00:20:00' },
  scope: 'offline install, private Prisma generation, mocked local tests and TypeScript; no live providers, production services, or paid resources',
  database_isolation: 'fresh private remote directory; test files run sequentially; test databases stay in extracted scratch source or per-test temporary directories',
  files,
};
writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
const sums = [...files.map((x) => x.name), 'manifest.json', 'run-validation.py', 'job.sh']
  .map((name) => `${sha(path.join(out, name))}  ${name}`).join('\n') + '\n';
writeFileSync(path.join(out, 'SHA256SUMS'), sums);
console.log(JSON.stringify({ commit, tracked_files: tracked.length, archive: path.basename(archive), archive_sha256: sha(archive), package_lock_sha256: lockSha, files }, null, 2));
