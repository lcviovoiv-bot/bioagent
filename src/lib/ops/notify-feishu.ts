/**
 * Feishu group-bot webhook outlet for the ops approval queue (L4/L5).
 *
 * The queue used to be pull-only: `proposeChange` wrote a pending
 * OpsChangeRequest and nobody heard anything until a human happened to open
 * /admin/reviews. This module is the push side — fire-and-forget after a proposal
 * lands, never on the request hot path.
 *
 * Rules, matching the rest of the self-improvement stack:
 *   - no channel configured → disabled, no-op, never an error (fail-silent);
 *   - any network/HTTP/JSON failure → swallowed, the queue row is the record;
 *   - never sends from a test run, whatever the environment says (see
 *     `notificationsSuppressed`);
 *   - the optional secret implements Feishu's custom-bot signature check.
 *
 * Two channels, tried in order; the first that accepts the message wins:
 *
 *   1. group-bot webhook — works from any host, needs a 群机器人 URL;
 *   2. lark-cli — the already-authenticated Feishu app on this machine
 *      (app bot or the authorized user), for deployments that never created a
 *      custom bot. Runs `lark-cli im +messages-send` as a child process.
 *
 * Configure (see .env.example):
 *   BIOGENIUS_FEISHU_WEBHOOK_URL    https://open.feishu.cn/open-apis/bot/v2/hook/<token>
 *   BIOGENIUS_FEISHU_WEBHOOK_SECRET required only if the bot enables 签名校验
 *   BIOGENIUS_LARK_NOTIFY_USER      ou_xxx recipient for the lark-cli channel
 *   BIOGENIUS_LARK_CLI_BIN          optional lark-cli path (default: resolved from PATH)
 *   BIOGENIUS_OPS_BASE_URL          site origin, so messages carry a clickable /admin/reviews link
 */

import { createHmac } from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);
const NOTIFY_TIMEOUT_MS = 10_000;

export function feishuWebhookUrl(): string {
  return (process.env.BIOGENIUS_FEISHU_WEBHOOK_URL || "").trim();
}

/** Recipient open_id for the lark-cli channel; empty disables that channel. */
export function larkNotifyUser(): string {
  return (process.env.BIOGENIUS_LARK_NOTIFY_USER || "").trim();
}

/** lark-cli binary. Defaults to `lark-cli` resolved from PATH. */
export function larkCliBin(): string {
  return (process.env.BIOGENIUS_LARK_CLI_BIN || "lark-cli").trim();
}

/**
 * True while this process is a test run, in which case nothing may leave the
 * machine.
 *
 * `scripts/test-env.ts` deletes the Feishu variables at startup, but that is
 * not enough on its own: importing Prisma Client re-hydrates `.env` into
 * `process.env` and silently puts them back, so every suite that touches the
 * database regained a live notification channel and pushed real messages. The
 * guard is therefore re-evaluated here, at send time, where it cannot be
 * undone by a later import.
 *
 * Tests that drive the transports against a stubbed fetch / stubbed child
 * process opt back in explicitly with BIOGENIUS_NOTIFY_ALLOW_IN_TESTS=1.
 *
 * The signals are deliberately independent of the launch command: the Node
 * test runner's own NODE_TEST_CONTEXT is checked alongside the `npm test`
 * script's variables, because running one suite directly is a normal thing to
 * do and must not be able to deliver live messages.
 */
export function notificationsSuppressed(): boolean {
  if ((process.env.BIOGENIUS_NOTIFY_ALLOW_IN_TESTS || "").trim() === "1") return false;
  // Node's own test runner sets NODE_TEST_CONTEXT in every test-file child
  // process, and it is the only signal that survives being launched directly.
  // NODE_ENV/BIOGENIUS_TEST_MODE come from the `npm test` script, so running a
  // single suite by hand (`npx tsx --test tests/ai-ops.test.ts`) left the guard
  // disarmed; .env then supplied a live lark-cli recipient and the suite pushed
  // real approval notices for proposals that only ever existed in a throwaway
  // SQLite file. Never rely on how the run was started.
  if (process.env.NODE_TEST_CONTEXT) return true;
  return process.env.NODE_ENV === "test" || (process.env.BIOGENIUS_TEST_MODE || "").trim() === "1";
}

/** Ops console deep link, or a plain hint when no site origin is configured. */
export function opsReviewEntry(): string {
  const base = (process.env.BIOGENIUS_OPS_BASE_URL || "").trim().replace(/\/+$/, "");
  return base ? `${base}/admin/reviews` : "管理后台 /admin/reviews（超管登录）";
}

/**
 * Feishu custom-bot signature: HMAC-SHA256 keyed by `${timestamp}\n${secret}`
 * with an empty message, base64-encoded (per the official webhook docs).
 */
export function feishuSign(secret: string, timestampSec: number): string {
  return createHmac("sha256", `${timestampSec}\n${secret}`).update("").digest("base64");
}

/** Send one text message over the group-bot webhook. Never throws. */
export async function notifyFeishuWebhook(title: string, lines: string[]): Promise<boolean> {
  const url = feishuWebhookUrl();
  if (!url || notificationsSuppressed()) return false;
  const text = [title, ...lines].filter(Boolean).join("\n");
  const payload: Record<string, unknown> = { msg_type: "text", content: { text } };
  const secret = (process.env.BIOGENIUS_FEISHU_WEBHOOK_SECRET || "").trim();
  if (secret) {
    const timestampSec = Math.floor(Date.now() / 1000);
    payload.timestamp = String(timestampSec);
    payload.sign = feishuSign(secret, timestampSec);
  }
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
    });
    if (!res.ok) return false;
    // Feishu answers {"code":0} (new) or {"StatusCode":0} (legacy) on success;
    // anything else is a rejection (bad sign, wrong hook, rate limit).
    const body = (await res.json().catch(() => ({}))) as { code?: number; StatusCode?: number };
    const code = body.code ?? body.StatusCode;
    return code === undefined ? true : code === 0;
  } catch {
    return false;
  }
}

/**
 * Spawn `lark-cli` and return its stdout.
 *
 * Extracted so tests can exercise the channel without launching a real child
 * process; production always uses the default.
 */
export type CliRunner = (bin: string, args: string[]) => Promise<{ stdout: string }>;

const defaultCliRunner: CliRunner = (bin, args) =>
  execFileAsync(bin, args, {
    timeout: NOTIFY_TIMEOUT_MS,
    windowsHide: true,
    env: {
      ...process.env,
      LARKSUITE_CLI_NO_UPDATE_NOTIFIER: "1",
      LARKSUITE_CLI_NO_SKILLS_NOTIFIER: "1",
    },
  });

let cliRunner: CliRunner = defaultCliRunner;

/** Swap the lark-cli runner (tests only); pass null to restore the default. */
export function setCliRunnerForTests(runner: CliRunner | null): void {
  cliRunner = runner ?? defaultCliRunner;
}

/**
 * Send one text message through the machine's authenticated lark-cli app.
 *
 * This is the fallback channel for deployments that never created a group bot:
 * it reuses whatever identity `lark-cli auth` already holds. Never throws — a
 * missing binary, a logged-out app, or a bad recipient all resolve to false.
 *
 * `--as bot` is explicit on purpose. The CLI's default identity here is the
 * signed-in human, so an unpinned call would deliver the notice from the user
 * to the user, landing in a self-chat instead of the app's conversation.
 */
export async function notifyFeishuCli(title: string, lines: string[]): Promise<boolean> {
  const user = larkNotifyUser();
  if (!user || notificationsSuppressed()) return false;
  const text = [title, ...lines].filter(Boolean).join("\n");
  try {
    const { stdout } = await cliRunner(larkCliBin(), [
      "im",
      "+messages-send",
      "--as",
      "bot",
      "--user-id",
      user,
      "--text",
      text,
      "--format",
      "json",
    ]);
    return (JSON.parse(stdout) as { ok?: boolean }).ok === true;
  } catch {
    return false;
  }
}

/** Send one text message over whichever channel is configured. Never throws. */
export async function notifyFeishu(title: string, lines: string[]): Promise<boolean> {
  if (feishuWebhookUrl()) {
    if (await notifyFeishuWebhook(title, lines)) return true;
  }
  return notifyFeishuCli(title, lines);
}

/**
 * Notify that an ops change proposal is waiting for a human.
 *
 * Called fire-and-forget from proposeChange; the change row is the durable
 * record, so the notification is strictly best-effort.
 */
export async function notifyOpsChangeProposed(change: {
  id: string;
  action: string;
  track: string;
  proposedBy: string;
  reason: string;
}): Promise<boolean> {
  return notifyFeishu("【智生云算 · 运维审批】新提案待人工处理", [
    `- 动作：${change.action}`,
    `- 轨道：${change.track}${change.track === "sensitive" ? "（须审批后才执行）" : ""}`,
    `- 提案人：${change.proposedBy}`,
    `- 理由：${change.reason || "（未填写）"}`,
    `- 变更 ID：${change.id}`,
    `- 审批入口：${opsReviewEntry()}`,
  ]);
}
