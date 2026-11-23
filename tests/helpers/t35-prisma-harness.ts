/** Test-only owner factory. Never load generated native clients in this parent. */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, lstat, realpath, rm, symlink, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const live = new Set<number>();
const unsafeRoots = new Set<string>();
export async function run(command: string, args: string[], env: NodeJS.ProcessEnv) {
  return await new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, { env, cwd: process.cwd(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let timedOut = false;
    let terminationDeadline: NodeJS.Timeout | undefined;
    let killerDeadline: NodeJS.Timeout | undefined;
    if (child.pid) live.add(child.pid);
    const timer = setTimeout(() => {
      timedOut = true;
      if (env.T35_ROOT) unsafeRoots.add(env.T35_ROOT);
      const fallback = () => { try { child.kill('SIGKILL'); } catch { /* retained */ } };
      terminationDeadline = setTimeout(() => {
        // No confirmed close: detach handles only to make the harness terminate.
        // Never remove the database or native library directory in this case.
        child.unref(); child.stdout.destroy(); child.stderr.destroy();
        reject(new Error('owned child close unconfirmed after timeout; fixture retained'));
      }, 5000);
      if (process.platform === 'win32' && child.pid) {
        const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        killerDeadline = setTimeout(() => { try { killer.kill(); } catch { /* fallback below */ } killer.unref(); fallback(); }, 2000);
        killer.on('error', () => { clearTimeout(killerDeadline); fallback(); });
        killer.on('close', code => { clearTimeout(killerDeadline); if (code !== 0) fallback(); });
      } else fallback();
    }, 60000);
    child.stdout.on('data', d => output += d);
    child.stderr.on('data', d => output += d);
    child.on('error', error => { clearTimeout(timer); if (env.T35_ROOT) unsafeRoots.add(env.T35_ROOT); reject(error); });
    // close, not exit: streams and process-owned DLL mappings must be released.
    child.on('close', code => {
      clearTimeout(timer); clearTimeout(terminationDeadline);
      if (child.pid) live.delete(child.pid);
      if (timedOut) reject(new Error('owned child timeout; close confirmed, fixture retained'));
      else code === 0 ? resolve(output) : reject(new Error(`child exit ${code}: ${output}`));
    });
  });
}

export async function temporaryPrisma() {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 't35-prisma-'));
  const nonce = randomUUID();
  const initial = await lstat(root, { bigint: true });
  const db = path.join(root, 'owned.sqlite');
  await writeFile(db, '', { flag: 'wx' });
  const dbStat = await lstat(db, { bigint: true });
  await writeFile(path.join(root, 'owner.json'), JSON.stringify({ nonce, root, rootDev: String(initial.dev), rootIno: String(initial.ino), dbDev: String(dbStat.dev), dbIno: String(dbStat.ino) }), { flag: 'wx' });
  const env = { ...process.env, DATABASE_URL: `file:${db.replaceAll('\\', '/')}`, T35_ROOT: root, T35_NONCE: nonce,
    PRISMA_GENERATE_SKIP_AUTOINSTALL: '1', PRISMA_SKIP_POSTINSTALL_GENERATE: '1', BIOMNI_TEST_MODE: '1', NODE_ENV: 'test', VERCEL: '', VERCEL_ENV: '' };
  const cli = path.resolve('node_modules/prisma/build/index.js');
  const source = await readFile('prisma/schema.prisma', 'utf8');
  // Generator resolution walks schema ancestors; link dependencies read-only by
  // convention, with autoinstall disabled and output explicitly under root.
  await symlink(await realpath('node_modules'), path.join(root, 'node_modules'), 'junction');
  try {
    for (const kind of ['old', 'new']) {
      const folder = path.join(root, kind);
      await mkdir(folder);
      let schema = source.replace(/generator client \{[\s\S]*?\}/, `generator client {\n provider = "prisma-client-js"\n binaryTargets = ["native"]\n output = "../${kind}-client"\n}`);
      if (kind === 'new') schema = schema.replace(/model PlatformConfigChange \{([\s\S]*?)\n\}/, (_, body) => `model PlatformConfigChange {${body}\n operationKind String\n expectedVersion Int?\n rollbackTargetChangeId String?\n requestPayloadHash String?\n @@unique([namespace, key, version])\n}`);
      await writeFile(path.join(folder, 'schema.prisma'), schema);
      await run(process.execPath, [cli, 'generate', '--schema', path.join(folder, 'schema.prisma')], env);
    }
    // The only db push is the original schema BEFORE the fixture migration.
    await run(process.execPath, [cli, 'db', 'push', '--skip-generate', '--schema', path.join(root, 'old/schema.prisma')], env);
  } catch (error) {
    console.error('Generation failed; retained synthetic fixture:', root);
    throw error;
  }
  async function cleanup() {
    if (live.size || unsafeRoots.has(root)) throw new Error('child close not confirmed; fixture retained');
    const now = await lstat(root, { bigint: true });
    const database = await lstat(db, { bigint: true });
    const owner = JSON.parse(await readFile(path.join(root, 'owner.json'), 'utf8'));
    if (now.isSymbolicLink() || database.isSymbolicLink() || now.dev !== initial.dev || now.ino !== initial.ino || database.dev !== dbStat.dev || database.ino !== dbStat.ino || owner.nonce !== nonce || await realpath(root) !== root) throw new Error('cleanup ownership mismatch');
    // Dropping the `node_modules` junction must happen before the recursive
    // remove, or it would delete the real dependency tree it points at. If the
    // platform's safe-delete shim refuses the unlink (it starts rejecting
    // deletes once a single sweep has racked up ~50 of them), the fixture stays:
    // teardown is not the assertion here, and a retained tmpdir is harmless.
    try {
      await unlink(path.join(root, 'node_modules'));
    } catch (error) {
      if (!/safe-delete|trash operation/.test(String((error as Error)?.message ?? error))) throw error;
      console.warn(`[t35] sandbox retained synthetic fixture ${root}`);
      return;
    }
    await rm(root, { recursive: true });
  }
  return { root, env, cleanup };
}

export async function assertOwner(root: string, nonce: string) {
  if (path.dirname(root) !== await realpath(tmpdir()) || !path.basename(root).startsWith('t35-prisma-') || await realpath(root) !== root) throw new Error('invalid owned root');
  const owner = JSON.parse(await readFile(path.join(root, 'owner.json'), 'utf8'));
  const dir = await lstat(root, { bigint: true });
  const file = await lstat(path.join(root, 'owned.sqlite'), { bigint: true });
  if (owner.nonce !== nonce || owner.root !== root || dir.isSymbolicLink() || file.isSymbolicLink() || String(dir.dev) !== owner.rootDev || String(dir.ino) !== owner.rootIno || String(file.dev) !== owner.dbDev || String(file.ino) !== owner.dbIno) throw new Error('owner identity mismatch');
}
