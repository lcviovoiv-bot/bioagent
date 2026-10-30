import { spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.dirname(fileURLToPath(import.meta.url));
const repo = 'E:\\ResDomain\\_tmp\\llm-phase2-integration-20261030';
const run1 = 'E:\\ResDomain\\outputs\\llm-phase2-20261030';
const baseCommit = '3cd76d22fc56a17b4b3e9ea5cf50615f28307e2e';
const commit = 'a6eec6e363f0e3e422cf654ce573d5697d0c13c3';
const lockSha = '7d423f365b3601a432ca6b576028790ad6d0260861b04a0de5d7d3418b10df06';
const paths = ['src/app/api/files/[...path]/route.ts', 'tests/chat-memory.test.ts', 'tests/sms.test.ts'];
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
const changed = git('diff', '--name-only', baseCommit, commit).split(/\r?\n/).filter(Boolean).sort();
if (JSON.stringify(changed) !== JSON.stringify([...paths].sort())) throw new Error(`diff paths differ: ${changed.join(', ')}`);
if (sha(path.join(repo, 'package-lock.json')) !== lockSha) throw new Error('package-lock SHA256 mismatch');

const baseArchive = path.join(run1, 'source-3cd76d22.tar');
const baseHash = '1d86b23fb542a7b73e58db94f8999cb964a1235c05392c969007af4d165c0a0d';
if (sha(baseArchive) !== baseHash) throw new Error('base source archive SHA256 mismatch');
const localBase = path.join(out, path.basename(baseArchive));
copyFileSync(baseArchive, localBase);

const overlay = path.join(out, `overlay-${commit.slice(0, 8)}.tar`);
const archive = spawnSync('git', ['-C', repo, 'archive', '--format=tar', `--output=${overlay}`, commit, ...paths], { encoding: 'utf8' });
if (archive.status !== 0) throw new Error(`overlay git archive failed: ${archive.stderr}`);
const listed = spawnSync('tar', ['-tf', overlay], { encoding: 'utf8' });
if (listed.status !== 0) throw new Error(`cannot list overlay: ${listed.stderr}`);
const overlayFiles = listed.stdout.split(/\r?\n/).filter((x) => x && !x.endsWith('/')).sort();
if (JSON.stringify(overlayFiles) !== JSON.stringify([...paths].sort())) throw new Error(`overlay entries differ: ${overlayFiles.join(', ')}`);

const sourceList = spawnSync('tar', ['-tf', localBase], { encoding: 'utf8' });
if (sourceList.status !== 0) throw new Error(`cannot list base source archive: ${sourceList.stderr}`);
const sourceEntries = sourceList.stdout.split(/\r?\n/).filter(Boolean);
const sourceFiles = sourceEntries.filter((x) => !x.endsWith('/'));
const oldManifest = JSON.parse(readFileSync(path.join(run1, 'manifest.json'), 'utf8'));
const byName = Object.fromEntries(oldManifest.files.map((f) => [f.name, f]));
const assets = ['npm-offline-cache.tgz', 'dependency-manifest.json', 'libquery_engine-linux-arm64-openssl-1.1.x.so.node.gz', 'schema-engine-linux-arm64-openssl-1.1.x.gz'].map((name) => byName[name]);
if (assets.some((x) => !x)) throw new Error('prior manifest missing a reusable offline asset');
const files = [
  { name: path.basename(localBase), sha256: sha(localBase), bytes: statSync(localBase).size },
  { name: path.basename(overlay), sha256: sha(overlay), bytes: statSync(overlay).size },
  ...assets,
];
const manifest = {
  candidate_commit: commit,
  base_commit: baseCommit,
  package_lock_sha256: lockSha,
  overlay_paths: paths,
  source_archive: { name: path.basename(localBase), sha256: sha(localBase), bytes: statSync(localBase).size,
    entry_count: sourceEntries.length, file_count: sourceFiles.length },
  overlay_archive: { name: path.basename(overlay), sha256: sha(overlay), bytes: statSync(overlay).size,
    entry_count: overlayFiles.length },
  platform: 'linux-arm64-glibc-openssl1.1',
  resource_request: { partition: 'ft_test', nodes: 1, cpus: 4, memory: '24G', walltime: '00:20:00' },
  scope: 'offline install, private Prisma generation, mocked local tests, DB and SMS regressions, file-download boundary, TypeScript; no live providers, production services, or paid resources',
  database_isolation: 'fresh private remote run2 directory; test files run sequentially; each database remains inside extracted scratch source or test-owned temporary directory',
  files,
};
writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
const sumNames = [...files.map((x) => x.name), 'manifest.json', 'run-validation.py', 'job.sh'];
writeFileSync(path.join(out, 'SHA256SUMS'), sumNames.map((name) => {
  const found = files.find((x) => x.name === name);
  const digest = found?.sha256 ?? sha(path.join(out, name));
  return `${digest}  ${name}`;
}).join('\n') + '\n');
console.log(JSON.stringify({ head, clean: true, package_lock_sha256: lockSha, diff_paths: changed,
  source_archive_sha256: sha(localBase), source_archive_entries: sourceEntries.length, source_archive_files: sourceFiles.length,
  overlay_archive_sha256: sha(overlay), overlay_entries: overlayFiles, files }, null, 2));
