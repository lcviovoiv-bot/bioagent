#!/usr/bin/env node
/**
 * BioGenius AI-ops CLI — super-admin only; propose → approve → apply.
 *
 *   npm run ai-ops -- login --user admin --password admin123
 *   npm run ai-ops -- whoami
 *   npm run ai-ops -- propose --action noop.ping --payload '{}'
 *   npm run ai-ops -- review list
 *   npm run ai-ops -- review approve --id <id>
 *   npm run ai-ops -- apply --id <id> --token <approvalToken>
 *
 * Never prints Tianhe/VPN secrets. Tokens stay in ~/.biogenius/ops.json — do not paste into chat.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from "fs";
import { homedir } from "os";
import { join } from "path";

type OpsConfig = { apiBase: string; token: string; username: string; expiresAt: string };

const CONFIG_DIR = join(homedir(), ".biogenius");
const CONFIG_PATH = join(CONFIG_DIR, "ops.json");

function loadConfig(): OpsConfig {
  if (!existsSync(CONFIG_PATH)) {
    throw new Error("未登录。先运行: npm run ai-ops -- login --user <超管> --password <密码>");
  }
  return JSON.parse(readFileSync(CONFIG_PATH, "utf8")) as OpsConfig;
}

function saveConfig(cfg: OpsConfig) {
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

function clearConfig() {
  if (existsSync(CONFIG_PATH)) unlinkSync(CONFIG_PATH);
}

function apiBaseFromArgs(args: string[]) {
  const i = args.indexOf("--api");
  if (i >= 0 && args[i + 1]) return args[i + 1].replace(/\/$/, "");
  return process.env.BIOGENIUS_API || process.env.AI_OPS_API || "http://127.0.0.1:43127";
}

function flag(args: string[], name: string) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function hasFlag(args: string[], name: string) {
  return args.includes(name);
}

async function api(path: string, init?: RequestInit & { cfg?: OpsConfig }) {
  const cfg = init?.cfg ?? loadConfig();
  const { cfg: _c, ...rest } = init || {};
  const res = await fetch(`${cfg.apiBase}${path}`, {
    ...rest,
    headers: {
      "Content-Type": "application/json",
      "x-ops-cli-token": cfg.token,
      ...(rest.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = typeof data.error === "string" ? data.error : `HTTP ${res.status}`;
    throw new Error(err);
  }
  return data;
}

async function cmdLogin(args: string[]) {
  const username = flag(args, "--user") || flag(args, "--username");
  const password = flag(args, "--password");
  if (!username || !password) {
    throw new Error("用法: ai-ops login --user <超管> --password <密码> [--api URL]");
  }
  const base = apiBaseFromArgs(args);
  const res = await fetch(`${base}/api/ops/ai/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const data = (await res.json()) as {
    error?: string;
    token?: string;
    expiresAt?: string;
    username?: string;
    role?: string;
  };
  if (!res.ok || !data.token || !data.expiresAt || !data.username) {
    throw new Error(data.error || "登录失败");
  }
  saveConfig({
    apiBase: base,
    token: data.token,
    username: data.username,
    expiresAt: data.expiresAt,
  });
  console.log(JSON.stringify({ ok: true, username: data.username, role: data.role, expiresAt: data.expiresAt, config: CONFIG_PATH }, null, 2));
}

async function cmdWhoami() {
  const data = await api("/api/ops/ai/whoami");
  console.log(JSON.stringify(data, null, 2));
}

async function cmdLogout() {
  try {
    const cfg = loadConfig();
    await api("/api/ops/ai/logout", { method: "POST", cfg });
  } catch {
    // still clear local
  }
  clearConfig();
  console.log(JSON.stringify({ ok: true }));
}

async function cmdPropose(args: string[]) {
  const action = flag(args, "--action");
  const payloadRaw = flag(args, "--payload") || "{}";
  const reason = flag(args, "--reason") || "";
  const sensitive = hasFlag(args, "--sensitive");
  if (!action) throw new Error("用法: ai-ops propose --action <name> --payload '<json>' [--reason ...] [--sensitive]");
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(payloadRaw) as Record<string, unknown>;
  } catch {
    throw new Error("payload 不是合法 JSON");
  }
  const data = await api("/api/ops/ai/propose", {
    method: "POST",
    body: JSON.stringify({ action, payload, reason, sensitive }),
  });
  console.log(JSON.stringify(data, null, 2));
}

async function cmdStatus(args: string[]) {
  const id = flag(args, "--id");
  if (id) {
    const data = await api(`/api/ops/ai/changes/${id}`);
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  const status = flag(args, "--status");
  const q = status ? `?status=${encodeURIComponent(status)}` : "";
  const data = await api(`/api/ops/ai/changes${q}`);
  console.log(JSON.stringify(data, null, 2));
}

async function cmdApply(args: string[]) {
  const id = flag(args, "--id");
  const token = flag(args, "--token");
  if (!id || !token) throw new Error("用法: ai-ops apply --id <changeId> --token <approvalToken>");
  const data = await api(`/api/ops/ai/changes/${id}/apply`, {
    method: "POST",
    body: JSON.stringify({ approvalToken: token }),
  });
  console.log(JSON.stringify(data, null, 2));
}

async function cmdReview(args: string[]) {
  const sub = args[0];
  if (sub === "list") {
    const status = flag(args, "--status") || "pending";
    const data = await api(`/api/ops/ai/reviews?status=${encodeURIComponent(status)}`);
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  if (sub === "approve" || sub === "reject") {
    const id = flag(args, "--id");
    if (!id) throw new Error(`用法: ai-ops review ${sub} --id <id> [--note ...]`);
    const note = flag(args, "--note") || "";
    const data = await api(`/api/ops/ai/reviews/${id}`, {
      method: "POST",
      body: JSON.stringify({ decision: sub, note }),
    });
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  throw new Error("用法: ai-ops review list|approve|reject ...");
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const rest = argv.slice(1);
  switch (cmd) {
    case "login":
      await cmdLogin(rest);
      break;
    case "whoami":
      await cmdWhoami();
      break;
    case "logout":
      await cmdLogout();
      break;
    case "propose":
      await cmdPropose(rest);
      break;
    case "status":
      await cmdStatus(rest);
      break;
    case "apply":
      await cmdApply(rest);
      break;
    case "review":
      await cmdReview(rest);
      break;
    default:
      console.error(`未知命令: ${cmd || "(empty)"}
用法:
  ai-ops login --user <超管> --password <密码> [--api URL]
  ai-ops whoami | logout
  ai-ops propose --action <name> --payload '<json>' [--reason] [--sensitive]
  ai-ops status [--id ID] [--status pending]
  ai-ops apply --id <id> --token <approvalToken>
  ai-ops review list|approve|reject ...`);
      process.exit(1);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
