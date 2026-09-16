#!/usr/bin/env node
/**
 * BioGenius CLI — TB-scale data: prefer register-path; sync to object store when needed.
 *
 *   npx tsx cli/biogenius.ts login --phone 13800138000 --password demo1234
 *   npx tsx cli/biogenius.ts dataset create --name WGS-cohort
 *   npx tsx cli/biogenius.ts dataset register-path /data/wgs/sample_R1.fastq.gz
 *   npx tsx cli/biogenius.ts sync ./fastq --dataset <id>
 */
import { createHash } from "crypto";
import { createReadStream, statSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import { basename, join, resolve } from "path";
import { readdir } from "fs/promises";

type Config = { apiBase: string; userId: string; token: string };

const CONFIG_DIR = join(homedir(), ".biogenius");
const CONFIG_PATH = join(CONFIG_DIR, "config.json");

function loadConfig(): Config {
  if (!existsSync(CONFIG_PATH)) {
    throw new Error("未登录。先运行: biogenius login --phone <手机号> --password <密码>");
  }
  return JSON.parse(readFileSync(CONFIG_PATH, "utf8")) as Config;
}

function saveConfig(cfg: Config) {
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
}

function apiBaseFromArgs(args: string[]) {
  const i = args.indexOf("--api");
  if (i >= 0 && args[i + 1]) return args[i + 1].replace(/\/$/, "");
  return process.env.BIOGENIUS_API || "http://127.0.0.1:43127";
}

function flag(args: string[], name: string) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function api(cfg: Config, path: string, init?: RequestInit) {
  const res = await fetch(`${cfg.apiBase}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "X-User-Id": cfg.userId,
      "X-Auth-Token": cfg.token,
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  return data as { dataset?: { id: string }; upload?: { uploadUrl: string; objectKey: string; uri: string; headers?: Record<string, string> } } & Record<string, unknown>;
}

async function cmdLogin(args: string[]) {
  const phone = flag(args, "--phone");
  const password = flag(args, "--password");
  if (!phone || !password) throw new Error("用法: biogenius login --phone <手机号> --password <密码> [--api URL]");
  const base = apiBaseFromArgs(args);
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password }),
  });
  const data = (await res.json()) as { error?: string; user?: { id: string }; token?: string };
  if (!res.ok || !data.user || !data.token) throw new Error(data.error || "登录失败");
  saveConfig({ apiBase: base, userId: data.user.id, token: data.token });
  console.log(`已登录 ${phone} → ${base}`);
  console.log(`凭证写入 ${CONFIG_PATH}`);
}

async function cmdDataset(args: string[]) {
  const cfg = loadConfig();
  const sub = args[0];
  if (sub === "create") {
    const name = flag(args, "--name") || "CLI 数据集";
    const data = await api(cfg, "/api/datasets", {
      method: "POST",
      body: JSON.stringify({ name, source: "object" }),
    });
    console.log(JSON.stringify(data.dataset, null, 2));
    return;
  }
  if (sub === "list") {
    const data = await api(cfg, "/api/datasets");
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  if (sub === "register-path") {
    const path = args[1];
    if (!path) throw new Error("用法: biogenius dataset register-path /abs/path.fastq.gz [--name NAME] [--dataset ID]");
    let sizeBytes = 0;
    let sha256 = flag(args, "--sha256") || "";
    const local = path.replace(/^hpc:\/\//, "").replace(/^file:\/\//, "");
    if (existsSync(local)) {
      sizeBytes = statSync(local).size;
      if (flag(args, "--hash") === "true" || args.includes("--hash")) {
        sha256 = await hashFile(local);
      }
    }
    const data = await api(cfg, "/api/datasets", {
      method: "POST",
      body: JSON.stringify({
        action: "register-path",
        path,
        name: flag(args, "--name") || basename(local),
        datasetId: flag(args, "--dataset"),
        datasetName: flag(args, "--dataset-name"),
        sizeBytes,
        sha256,
      }),
    });
    console.log("已登记外部路径（不上传字节，任务将就近读取）");
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  throw new Error("用法: biogenius dataset <create|list|register-path>");
}

async function hashFile(filePath: string) {
  const hash = createHash("sha256");
  await new Promise<void>((resolvePromise, reject) => {
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolvePromise());
  });
  return hash.digest("hex");
}

async function listFilesRecursive(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listFilesRecursive(full)));
    else out.push(full);
  }
  return out;
}

async function cmdSync(args: string[]) {
  const cfg = loadConfig();
  const target = args[0];
  if (!target) throw new Error("用法: biogenius sync <file-or-dir> [--dataset ID] [--dataset-name NAME]");
  const abs = resolve(target);
  if (!existsSync(abs)) throw new Error(`不存在: ${abs}`);
  let datasetId = flag(args, "--dataset");
  if (!datasetId) {
    const created = await api(cfg, "/api/datasets", {
      method: "POST",
      body: JSON.stringify({
        name: flag(args, "--dataset-name") || `sync-${basename(abs)}`,
        source: "object",
      }),
    });
    datasetId = created.dataset?.id;
    console.log(`创建数据集 ${datasetId}`);
  }

  const files = statSync(abs).isDirectory() ? await listFilesRecursive(abs) : [abs];
  for (const file of files) {
    const st = statSync(file);
    const filename = basename(file);
    console.log(`→ ${filename} (${st.size} bytes)`);
    const prepared = await api(cfg, `/api/datasets/${datasetId}`, {
      method: "POST",
      body: JSON.stringify({
        action: "presign",
        filename,
        sizeBytes: st.size,
      }),
    });
    const uploadUrl = prepared.upload?.uploadUrl as string;
    const headers = (prepared.upload?.headers || {}) as Record<string, string>;
    const bodyStream = createReadStream(file);
    const put = await fetch(uploadUrl, {
      method: "PUT",
      headers,
      // @ts-expect-error Node fetch accepts stream
      body: bodyStream,
      duplex: "half",
    } as RequestInit);
    if (!put.ok) {
      const errText = await put.text();
      throw new Error(`上传失败 ${filename}: ${put.status} ${errText}`);
    }
    const putJson = (await put.json()) as { sizeBytes?: number };
    await api(cfg, `/api/datasets/${datasetId}`, {
      method: "POST",
      body: JSON.stringify({
        action: "complete",
        objectKey: prepared.upload?.objectKey,
        sizeBytes: putJson.sizeBytes ?? st.size,
      }),
    });
    console.log(`  完成 ${prepared.upload?.uri}`);
  }
  console.log("sync 完成。大文件已直传对象存储，未经过网页表单。");
}

function help() {
  console.log(`BioGenius CLI — AI-Driven Bioinformatics Agent Platform

优先就近计算（不搬 TB 数据）:
  biogenius login --phone 13800138000 --password demo1234
  biogenius dataset register-path /data/wgs/sample_R1.fastq.gz

必须集中到平台对象存储时:
  biogenius dataset create --name cohort-A
  biogenius sync ./fastq --dataset <id>

其他:
  biogenius dataset list
  biogenius login --api http://127.0.0.1:43127 --phone ... --password ...
`);
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (!cmd || cmd === "-h" || cmd === "--help") return help();
  if (cmd === "login") return cmdLogin(args.slice(1));
  if (cmd === "dataset") return cmdDataset(args.slice(1));
  if (cmd === "sync") return cmdSync(args.slice(1));
  help();
  throw new Error(`未知命令: ${cmd}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
