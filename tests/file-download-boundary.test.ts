import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { constants, mkdtempSync, realpathSync } from "node:fs";
import { mkdir, open, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { generateApiKey } from "../src/lib/api-keys/key";

const repoRoot = process.cwd();
const tempParent = realpathSync(tmpdir());
const temp = mkdtempSync(join(tempParent, "file-download-boundary-"));
const dbPath = join(temp, "fixture.db");
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = `file:${dbPath.replaceAll("\\", "/")}`;
process.env.SESSION_SECRET = "file-download-boundary-fixture";

let prisma: typeof import("../src/lib/db").prisma;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let SESSION_COOKIE: typeof import("../src/lib/auth").SESSION_COOKIE;
let GET: typeof import("../src/app/api/files/[...path]/route").GET;
let sequence = 0;

before(async () => {
  const sqlite = await import("node:sqlite");
  const db = new sqlite.DatabaseSync(dbPath);
  db.close();
  execFileSync(process.execPath, [join(repoRoot, "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--schema", join(repoRoot, "prisma/schema.prisma")], {
    cwd: temp, env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL }, stdio: "pipe", timeout: 60_000,
  });
  ({ prisma } = await import("../src/lib/db"));
  ({ createUserSession, SESSION_COOKIE } = await import("../src/lib/auth"));
  ({ GET } = await import("../src/app/api/files/[...path]/route"));
  process.chdir(temp);
});

it("projects result metadata only from the owned project and exact task output", async () => {
  const user = await owner();
  const other = await owner();
  const extraProject = await prisma.project.create({ data: { userId: user.id, name: "other project" } });
  const task = await prisma.conversation.create({ data: { userId: user.id, projectId: user.projectId } });
  const otherTask = await prisma.conversation.create({ data: { userId: user.id, projectId: user.projectId } });
  const apiKey = async (userId: string, scopes = "tasks:read") => {
    const { prefix, keyHash, plaintext } = generateApiKey();
    const { id } = await prisma.apiKey.create({ data: { userId, name: "fixture", prefix, keyHash, scopes } });
    return { id, plaintext };
  };
  const [key, otherKey, projectOnlyKey] = await Promise.all([apiKey(user.id), apiKey(other.id), apiKey(user.id, "projects:read")]);
  const goodPath = [user.id, user.projectId, "out", task.id, "result 42.txt"];
  const otherTaskPath = [user.id, user.projectId, "out", otherTask.id, goodPath.at(-1)!];
  const bytes = Buffer.from("42");
  const [good, wrongUser, wrongProject, wrongTask] = await Promise.all([
    register(user.projectId, goodPath, bytes),
    register(other.projectId, goodPath, bytes),
    register(extraProject.id, goodPath, bytes),
    register(user.projectId, otherTaskPath, bytes),
  ]);
  const href = (path: string[]) => `/api/files/${path.map(encodeURIComponent).join("/")}`;
  const artifacts = [
    { fileId: good.id, name: good.name, href: href(goodPath) },
    { fileId: wrongUser.id, name: wrongUser.name, href: href(goodPath) },
    { fileId: wrongProject.id, name: wrongProject.name, href: href(goodPath) },
    { fileId: wrongTask.id, name: wrongTask.name, href: href(otherTaskPath) },
    { fileId: good.id, name: good.name, href: href(otherTaskPath) },
  ];
  const message = await prisma.message.create({ data: {
    conversationId: task.id, role: "assistant", content: "42", payload: JSON.stringify({ artifacts }),
  } });
  const { GET: list } = await import("../src/app/api/v1/experimental/tasks/[id]/results/route");
  const { GET: resultDownload } = await import("../src/app/api/v1/experimental/tasks/[id]/results/[resultId]/download/route");
  const request = (token: string) => new Request("http://localhost/api/v1/experimental/tasks/fixture/results", {
    headers: { Authorization: `Bearer ${token}` },
  });
  const params = { params: Promise.resolve({ id: task.id }) };
  const response = await list(request(key.plaintext), params);
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.deepEqual(data.map((row: { result_id: string }) => row.result_id), artifacts.map((_, index) => `${message.id}:${index}`));
  assert.deepEqual(data.map((row: { size_bytes: number | null; mime_type: string | null }) => [row.size_bytes, row.mime_type]), [
    [2, "application/octet-stream"], [null, null], [null, null], [null, null], [null, null],
  ]);
  assert.equal((await list(request(otherKey.plaintext), params)).status, 404);
  assert.equal((await list(request(projectOnlyKey.plaintext), params)).status, 403);
  const downloadParams = { params: Promise.resolve({ id: task.id, resultId: `${message.id}:0` }) };
  const url = await resultDownload(request(key.plaintext), downloadParams);
  assert.equal(url.status, 200);
  // 已知 ProjectFile 行的结果走公开内容路由（同一把 bearer key 可下载）。断言对
  // `publicContentHref()` 复算，而不是写死某个 URL 形状 —— 13d0e521 把这里从
  // `/api/files/...` 改成 `/api/v1/experimental/files/{id}/content` 时，写死的期望
  // 就悄悄变成了红灯。
  const { publicContentHref } = await import("../src/lib/api-keys/results");
  assert.equal((await url.json()).download_url, publicContentHref(good.id));
  assert.equal((await resultDownload(request(otherKey.plaintext), downloadParams)).status, 404);
  assert.equal((await resultDownload(request(projectOnlyKey.plaintext), downloadParams)).status, 403);

  const { PUBLIC_RATE_LIMITS, publicApiLimiter } = await import("../src/lib/api-keys/limit");
  for (const rateClass of ["read", "download"] as const) {
    for (let i = 1; i < PUBLIC_RATE_LIMITS[rateClass]; i++) assert.equal(publicApiLimiter(key.id, rateClass).allowed, true);
  }
  for (const denied of [await list(request(key.plaintext), params), await resultDownload(request(key.plaintext), downloadParams)]) {
    assert.equal(denied.status, 429);
    assert.match(denied.headers.get("retry-after") ?? "", /^[1-9]\d*$/);
  }
});

after(async () => {
  try { await prisma?.$disconnect(); }
  finally {
    process.chdir(repoRoot);
    const resolved = realpathSync(temp);
    assert.equal(resolved, temp);
    assert.equal(dirname(resolved), tempParent);
    await rm(resolved, { recursive: true, force: true });
  }
});

async function owner() {
  const n = ++sequence;
  const id = `download-boundary-${n}`;
  await prisma.user.create({ data: { id, nickname: "fixture", orgName: "local", phone: `137${String(n).padStart(8, "0")}` } });
  const project = await prisma.project.create({ data: { userId: id, name: "fixture" } });
  return { id, projectId: project.id, token: await createUserSession(id) };
}

async function register(projectId: string, parts: string[], contents: Buffer, storedPath = parts.join("/")) {
  return prisma.projectFile.create({ data: { projectId, relPath: storedPath, name: parts.at(-1)!, kind: "output", size: BigInt(contents.length), sha256: createHash("sha256").update(contents).digest("hex") } });
}

async function download(parts: string[], token: string, inline = false) {
  const request = new Request(`http://localhost/api/files/fixture${inline ? "?inline=1" : ""}`, {
    headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}` },
  });
  return GET(request, { params: Promise.resolve({ path: parts }) });
}

function unavailableSymlink(error: unknown): boolean {
  return ["EPERM", "EACCES", "ENOSYS", "ENOTSUP"].includes((error as NodeJS.ErrnoException).code ?? "");
}

describe("registered file download boundary", () => {
  it("serves registered inputs and job outputs, including Windows-separator records on any platform", async () => {
    const user = await owner();
    for (const parts of [[user.id, user.projectId, "in", "input.tsv"], [user.id, user.projectId, "job", "out", "result.txt"]]) {
      const bytes = Buffer.from(`fixture:${parts.at(-1)}`);
      const file = join(temp, "blobs", ...parts);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, bytes);
      await register(user.projectId, parts, bytes, parts.at(-1) === "result.txt" ? parts.join("\\") : parts.join("/"));
      const response = await download(parts, user.token);
      assert.equal(response.status, 200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    }
  });

  it("keeps the registered SVG inline response and browser rewrite", async () => {
    const user = await owner();
    const parts = [user.id, user.projectId, "out", "figure.svg"];
    const bytes = Buffer.from('<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<svg xmlns="http://www.w3.org/2000/svg"><text>x</text></svg>');
    const file = join(temp, "blobs", ...parts);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes);
    await register(user.projectId, parts, bytes);
    const response = await download(parts, user.token, true);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/svg+xml");
    assert.match(response.headers.get("content-disposition") ?? "", /^inline;/);
    const rendered = await response.text();
    assert.match(rendered, /^<svg/);
    assert.doesNotMatch(rendered, /<\?xml|<!DOCTYPE/i);
  });

  it("accepts duplicate owned registrations without weakening the user prefix", async () => {
    const user = await owner();
    const parts = [user.id, user.projectId, "in", "duplicate.txt"];
    const file = join(temp, "blobs", ...parts);
    const bytes = Buffer.from("duplicate metadata");
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes);
    await register(user.projectId, parts, bytes);
    await register(user.projectId, parts, bytes);
    assert.equal((await download(parts, user.token)).status, 200);
    assert.equal((await download([user.id.toUpperCase(), ...parts.slice(1)], user.token)).status, 403);
  });

  it("does not decode literal percent sequences a second time", async () => {
    const user = await owner();
    const parts = [user.id, user.projectId, "%2e%2e", "literal.txt"];
    const file = join(temp, "blobs", ...parts);
    const bytes = Buffer.from("literal directory name");
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes);
    await register(user.projectId, parts, bytes);
    const response = await download(parts, user.token);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), bytes.toString());
  });

  it("rejects other owners and files without an owned registration", async () => {
    const user = await owner();
    const other = await owner();
    const foreign = [other.id, other.projectId, "out", "foreign.txt"];
    const bytes = Buffer.from("not yours");
    const foreignFile = join(temp, "blobs", ...foreign);
    await mkdir(dirname(foreignFile), { recursive: true });
    await writeFile(foreignFile, bytes);
    await register(other.projectId, foreign, bytes);
    assert.equal((await download(foreign, user.token)).status, 403);
    const unregistered = [user.id, user.projectId, "out", "unregistered.txt"];
    const file = join(temp, "blobs", ...unregistered);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes);
    assert.equal((await download(unregistered, user.token)).status, 404);
    await register(other.projectId, unregistered, bytes);
    assert.equal((await download(unregistered, user.token)).status, 404);
  });

  it("rejects dot segments, decoded separators, drive paths, NUL and empty components", async () => {
    const user = await owner();
    // Next passes decoded catch-all components; these exercise that contract
    // directly and do not claim to run a full Next HTTP server.
    for (const segment of ["", ".", "..", decodeURIComponent("%2e%2e"), decodeURIComponent("%2F"), decodeURIComponent("%5C"), "C:", "name:stream", "\0"]) {
      assert.equal((await download([user.id, segment, "file.txt"], user.token)).status, 404, JSON.stringify(segment));
    }
    assert.equal((await download([], user.token)).status, 404);
  });

  it("rejects an owned registered file symlink to another user's bytes", async (t) => {
    const user = await owner();
    const other = await owner();
    const victim = join(temp, "blobs", other.id, other.projectId, "secret.txt");
    const parts = [user.id, user.projectId, "out", "linked.txt"];
    const link = join(temp, "blobs", ...parts);
    await mkdir(dirname(victim), { recursive: true });
    await mkdir(dirname(link), { recursive: true });
    await writeFile(victim, "other user's secret");
    try { await symlink(victim, link, "file"); }
    catch (error) { if (unavailableSymlink(error)) return t.skip("file symlinks unavailable"); throw error; }
    await register(user.projectId, parts, Buffer.from("owned metadata"));
    assert.equal((await download(parts, user.token)).status, 404);
  });

  it("rejects a final file replaced by a symlink after realpath validation", async (t) => {
    const nofollow = constants.O_NOFOLLOW;
    if (!nofollow) return t.skip("O_NOFOLLOW is not available on this platform");
    const user = await owner();
    const other = await owner();
    const victim = join(temp, "blobs", other.id, other.projectId, "secret.txt");
    const parts = [user.id, user.projectId, "out", "race.txt"];
    const target = join(temp, "blobs", ...parts);
    const probe = join(dirname(target), "nofollow-probe");
    const safeBytes = Buffer.from("owned content");
    await mkdir(dirname(victim), { recursive: true });
    await mkdir(dirname(target), { recursive: true });
    await writeFile(victim, "other user's secret");
    await writeFile(target, safeBytes);
    await register(user.projectId, parts, safeBytes);
    try { await symlink(victim, probe, "file"); }
    catch (error) { if (unavailableSymlink(error)) return t.skip("file symlinks unavailable"); throw error; }
    let supported = false;
    try {
      const handle = await open(probe, constants.O_RDONLY | nofollow);
      await handle.close();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ELOOP") supported = true;
      else if (!["EINVAL", "ENOTSUP", "ENOSYS"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    } finally { await unlink(probe); }
    if (!supported) return t.skip("O_NOFOLLOW does not reject a final symlink on this platform");

    const requireFromRepo = createRequire(join(repoRoot, "package.json"));
    const fsPromises: typeof import("node:fs/promises") = requireFromRepo("node:fs/promises");
    const descriptor = Object.getOwnPropertyDescriptor(fsPromises, "open");
    assert.ok(descriptor);
    const original = fsPromises.open;
    let swapped = false;
    const restore = () => {
      Object.defineProperty(fsPromises, "open", descriptor);
      syncBuiltinESMExports();
    };
    t.after(restore);
    try {
      Object.defineProperty(fsPromises, "open", { ...descriptor, value: async (filename: Parameters<typeof original>[0], flags: Parameters<typeof original>[1], mode?: Parameters<typeof original>[2]) => {
        if (String(filename) === target) {
          swapped = true;
          await unlink(target);
          await symlink(victim, target, "file");
        }
        return original(filename, flags, mode);
      } });
      syncBuiltinESMExports();
      const response = await download(parts, user.token);
      assert.equal(swapped, true, "the swap must occur at the actual open boundary");
      assert.equal(response.status, 404);
    } finally { restore(); }
  });

  it("rejects a final symlink swapped in after lstat and before final realpath", async (t) => {
    const nofollow = constants.O_NOFOLLOW;
    if (!nofollow) return t.skip("O_NOFOLLOW is not available on this platform");
    const user = await owner();
    const parts = [user.id, user.projectId, "out", "race-before-realpath.txt"];
    const target = join(temp, "blobs", ...parts);
    // A real file inside the same user's root, intentionally not registered.
    // Thus realpath containment alone would pass and opening the resolved path
    // would incorrectly return this unregistered file's contents.
    const victim = join(temp, "blobs", user.id, user.projectId, "unregistered-secret.txt");
    const probe = join(dirname(target), "nofollow-before-realpath-probe");
    const safeBytes = Buffer.from("registered original");
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, safeBytes);
    await writeFile(victim, "same user unregistered content");
    await register(user.projectId, parts, safeBytes);
    try { await symlink(victim, probe, "file"); }
    catch (error) { if (unavailableSymlink(error)) return t.skip("file symlinks unavailable"); throw error; }
    let supported = false;
    try {
      const handle = await open(probe, constants.O_RDONLY | nofollow);
      await handle.close();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ELOOP") supported = true;
      else if (!["EINVAL", "ENOTSUP", "ENOSYS"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    } finally { await unlink(probe); }
    if (!supported) return t.skip("O_NOFOLLOW does not reject a final symlink on this platform");

    const requireFromRepo = createRequire(join(repoRoot, "package.json"));
    const fsPromises: typeof import("node:fs/promises") = requireFromRepo("node:fs/promises");
    const descriptor = Object.getOwnPropertyDescriptor(fsPromises, "realpath");
    assert.ok(descriptor);
    const original = fsPromises.realpath;
    let swapped = false;
    const restore = () => {
      Object.defineProperty(fsPromises, "realpath", descriptor);
      syncBuiltinESMExports();
    };
    t.after(restore);
    try {
      Object.defineProperty(fsPromises, "realpath", { ...descriptor, value: async (...args: unknown[]) => {
        if (String(args[0]) === target) {
          await unlink(target);
          await symlink(victim, target, "file");
          const actual = await Reflect.apply(original, fsPromises, args);
          assert.equal(actual, await original(victim));
          swapped = true;
          return actual;
        }
        return Reflect.apply(original, fsPromises, args);
      } });
      syncBuiltinESMExports();
      const response = await download(parts, user.token);
      assert.equal(swapped, true, "the swap must occur at the final realpath boundary");
      assert.equal(response.status, 404);
    } finally { restore(); }
  });

  it("rejects an intermediate directory link to another user's bytes", async (t) => {
    const user = await owner();
    const other = await owner();
    const victimRoot = join(temp, "blobs", other.id, other.projectId);
    const link = join(temp, "blobs", user.id, user.projectId, "out", "linked-directory");
    const parts = [user.id, user.projectId, "out", "linked-directory", "secret.txt"];
    await mkdir(victimRoot, { recursive: true });
    await mkdir(dirname(link), { recursive: true });
    await writeFile(join(victimRoot, "secret.txt"), "other user's secret");
    try { await symlink(victimRoot, link, process.platform === "win32" ? "junction" : "dir"); }
    catch (error) { if (unavailableSymlink(error)) return t.skip("directory symlinks unavailable"); throw error; }
    await register(user.projectId, parts, Buffer.from("owned metadata"));
    assert.equal((await download(parts, user.token)).status, 404);
  });

  it("rejects a linked blobs root", async (t) => {
    const user = await owner();
    const parts = [user.id, user.projectId, "in", "input.txt"];
    const bytes = Buffer.from("registered file");
    const file = join(temp, "blobs", ...parts);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes);
    await register(user.projectId, parts, bytes);
    const alternate = join(temp, "linked-root-case");
    await mkdir(alternate);
    try { await symlink(join(temp, "blobs"), join(alternate, "blobs"), process.platform === "win32" ? "junction" : "dir"); }
    catch (error) { if (unavailableSymlink(error)) return t.skip("directory symlinks unavailable"); throw error; }
    try {
      process.chdir(alternate);
      assert.equal((await download(parts, user.token)).status, 404);
    } finally { process.chdir(temp); }
  });

  it("rejects a user directory symlink or junction to another user", async (t) => {
    const user = await owner();
    const other = await owner();
    const victimRoot = join(temp, "blobs", other.id);
    const parts = [user.id, other.projectId, "secret.txt"];
    await mkdir(join(victimRoot, other.projectId), { recursive: true });
    await writeFile(join(victimRoot, other.projectId, "secret.txt"), "other user's secret");
    try { await symlink(victimRoot, join(temp, "blobs", user.id), process.platform === "win32" ? "junction" : "dir"); }
    catch (error) { if (unavailableSymlink(error)) return t.skip("directory symlinks unavailable"); throw error; }
    await register(user.projectId, parts, Buffer.from("owned metadata"));
    assert.equal((await download(parts, user.token)).status, 404);
  });
});

/**
 * 共享项目下的字节读面。
 *
 * 项目成员拿到的 relPath 以**归属人** id 开头，而前端 `apiFilesHref` 会先补自己的 id，
 * 所以下载路由不能再用「第一段必须是调用者」当权限判据 —— 判据是 `resolveProjectAccess`
 * 算出的角色。这里钉住三条：成员能读、工作区可见（同组织）能读、两者都不满足的人读不到。
 */
describe("shared project downloads", () => {
  it("serves a member and a same-org workspace viewer, and refuses everyone else", async () => {
    const host = await owner();
    const mate = await owner();
    const colleague = await owner();
    const stranger = await owner();
    const orgId = `org-shared-${++sequence}`;
    await prisma.organization.create({ data: { id: orgId, name: "lab", slug: orgId, ownerUserId: host.id } });
    await prisma.organizationMember.createMany({
      data: [
        { organizationId: orgId, userId: host.id, role: "owner" },
        { organizationId: orgId, userId: colleague.id, role: "member" },
      ],
    });

    const parts = [host.id, host.projectId, "out", "shared.txt"];
    const bytes = Buffer.from("shared bytes");
    const file = join(temp, "blobs", ...parts);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes);
    await register(host.projectId, parts, bytes);

    // 显式成员（viewer）能读，且拿到的是归属人的字节。
    await prisma.projectMember.create({ data: { projectId: host.projectId, userId: mate.id, role: "viewer" } });
    const asMate = await download(parts, mate.token);
    assert.equal(asMate.status, 200);
    assert.equal(Buffer.from(await asMate.arrayBuffer()).toString(), bytes.toString());

    const task = await prisma.conversation.create({ data: { userId: host.id, projectId: host.projectId } });
    const taskParts = [host.id, host.projectId, "out", task.id, "private.txt"];
    const taskFile = join(temp, "blobs", ...taskParts);
    await mkdir(dirname(taskFile), { recursive: true });
    await writeFile(taskFile, bytes);
    await register(host.projectId, taskParts, bytes);
    const { buildFilesArchive } = await import("../src/lib/files/archive");
    const archive = () => buildFilesArchive(mate.id, [taskParts.join("/")]);
    assert.equal((await download(taskParts, mate.token)).status, 403);
    await assert.rejects(archive);
    await prisma.conversation.update({ where: { id: task.id }, data: { sharedWithProjectId: host.projectId } });
    assert.equal((await download(taskParts, mate.token)).status, 200);
    assert.ok(await archive());
    await prisma.conversation.update({ where: { id: task.id }, data: { sharedWithProjectId: null } });
    assert.equal((await download(taskParts, mate.token)).status, 403);
    await assert.rejects(archive);

    // 工作区可见是显式开关：没开之前同组织也读不到。
    assert.equal((await download(parts, colleague.token)).status, 403);
    await prisma.project.update({ where: { id: host.projectId }, data: { workspaceAccess: "viewer" } });
    assert.equal((await download(parts, colleague.token)).status, 200);
    // 不同组织的人即使项目对工作区开放也读不到。
    assert.equal((await download(parts, stranger.token)).status, 403);

    // 撤销可见性后立刻回到 403（不靠缓存、不靠前端隐藏）。
    await prisma.project.update({ where: { id: host.projectId }, data: { workspaceAccess: "" } });
    assert.equal((await download(parts, colleague.token)).status, 403);
  });
});
