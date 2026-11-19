import { randomBytes } from "crypto";
import { execSync } from "child_process";
import { existsSync, mkdirSync, writeFileSync } from "fs";
import { isAbsolute, join, relative, resolve } from "path";
import { prisma } from "@/lib/db";
import { hashSessionToken } from "@/lib/auth";
import { InsufficientBalanceError, opsAdjustAvailable } from "@/lib/billing/wallet";
import { adjustWalletByPhone } from "@/lib/control/billing";
import { walletAuthority } from "@/lib/control/wallet-authority";
import { fenFromCredits } from "@/lib/money";
import { LESSONS_ROOT, lessonFileForJob, parseLessonMeta } from "@/lib/ops/lessons";

export const OPS_CLI_APPROVAL_TTL_SEC = 60 * 30;

export const SENSITIVE_ACTIONS = new Set(["wallet.adjust", "invoice.fulfill", "code.propose"]);

/** L5: file writes are gated to text sources the repo actually contains. */
const CODE_PROPOSE_EXTENSIONS = new Set([".ts", ".tsx", ".md", ".json", ".py", ".sh", ".ps1", ".prisma"]);
const CODE_PROPOSE_MAX_FILES = 10;
const CODE_PROPOSE_MAX_BYTES = 200_000;

export type ChangePublic = {
  id: string;
  status: string;
  track: string;
  action: string;
  resourceType: string;
  resourceId: string;
  reason: string;
  proposedById: string;
  approvalExpiresAt: string | null;
  appliedAt: string | null;
  createdAt: string;
  updatedAt: string;
  result?: unknown;
};

export function publicChange(
  row: {
    id: string;
    status: string;
    track: string;
    action: string;
    resourceType: string;
    resourceId: string;
    reason: string;
    proposedById: string;
    approvalExpiresAt: Date | null;
    appliedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    resultJson?: string;
  },
  opts?: { includeResult?: boolean },
): ChangePublic {
  const out: ChangePublic = {
    id: row.id,
    status: row.status,
    track: row.track,
    action: row.action,
    resourceType: row.resourceType,
    resourceId: row.resourceId,
    reason: row.reason,
    proposedById: row.proposedById,
    approvalExpiresAt: row.approvalExpiresAt?.toISOString() ?? null,
    appliedAt: row.appliedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
  if (opts?.includeResult && row.resultJson) {
    try {
      out.result = JSON.parse(row.resultJson);
    } catch {
      out.result = {};
    }
  }
  return out;
}

function newApprovalToken(): string {
  return randomBytes(32).toString("hex");
}

export function inferTrack(action: string, explicitSensitive?: boolean): "propose" | "sensitive" {
  if (explicitSensitive || SENSITIVE_ACTIONS.has(action)) return "sensitive";
  return "propose";
}

export async function proposeChange(input: {
  proposedById: string;
  action: string;
  payload: Record<string, unknown>;
  reason?: string;
  sensitive?: boolean;
}) {
  const action = input.action.trim();
  if (!action) throw new Error("action_required");

  const track = inferTrack(action, input.sensitive);
  const reason = (input.reason || "").trim();
  if (track === "sensitive" && !reason) {
    throw new Error("sensitive_reason_required");
  }

  const resourceType =
    typeof input.payload.resourceType === "string"
      ? input.payload.resourceType
      : action.includes(".")
        ? action.split(".")[0]
        : "";
  const resourceId =
    typeof input.payload.userId === "string"
      ? input.payload.userId
      : typeof input.payload.invoiceRequestId === "string"
        ? input.payload.invoiceRequestId
        : typeof input.payload.resourceId === "string"
          ? input.payload.resourceId
          : "";

  const row = await prisma.opsChangeRequest.create({
    data: {
      status: "pending",
      track,
      action,
      resourceType,
      resourceId,
      payloadJson: JSON.stringify(input.payload ?? {}),
      reason,
      proposedById: input.proposedById,
    },
  });

  await prisma.opsAudit.create({
    data: {
      adminUserId: input.proposedById,
      action: "ai_ops_propose",
      targetUserId: resourceId.startsWith("user") || resourceType === "wallet" ? resourceId : "",
      note: `${action} · ${row.id}${reason ? ` · ${reason}` : ""}`,
    },
  });

  // Push outlet (L4/L5): a proposal nobody hears about never gets curated.
  // Fire-and-forget — the queue row above is the durable record; a missing or
  // broken webhook must never fail the proposal itself.
  void (async () => {
    try {
      const proposer = await prisma.adminUser.findUnique({
        where: { id: input.proposedById },
        select: { username: true },
      });
      const { notifyOpsChangeProposed } = await import("@/lib/ops/notify-feishu");
      await notifyOpsChangeProposed({
        id: row.id,
        action,
        track,
        proposedBy: proposer?.username || input.proposedById,
        reason,
      });
    } catch {
      /* notification is best-effort */
    }
  })();

  return row;
}

export async function decideChange(input: {
  changeRequestId: string;
  reviewerId: string;
  decision: "approve" | "reject";
  note?: string;
}) {
  const row = await prisma.opsChangeRequest.findUnique({ where: { id: input.changeRequestId } });
  if (!row) throw new Error("not_found");
  if (row.status !== "pending") throw new Error("not_pending");

  if (input.decision === "reject") {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.opsApproval.create({
        data: {
          changeRequestId: row.id,
          reviewerId: input.reviewerId,
          decision: "reject",
          note: (input.note || "").trim(),
        },
      });
      return tx.opsChangeRequest.update({
        where: { id: row.id },
        data: { status: "rejected" },
      });
    });
    await prisma.opsAudit.create({
      data: {
        adminUserId: input.reviewerId,
        action: "ai_ops_reject",
        note: `${row.action} · ${row.id}`,
      },
    });
    return { change: updated, approvalToken: null as string | null };
  }

  const approvalToken = newApprovalToken();
  const approvalExpiresAt = new Date(Date.now() + OPS_CLI_APPROVAL_TTL_SEC * 1000);
  const updated = await prisma.$transaction(async (tx) => {
    await tx.opsApproval.create({
      data: {
        changeRequestId: row.id,
        reviewerId: input.reviewerId,
        decision: "approve",
        note: (input.note || "").trim(),
      },
    });
    return tx.opsChangeRequest.update({
      where: { id: row.id },
      data: {
        status: "approved",
        approvalTokenHash: hashSessionToken(approvalToken),
        approvalExpiresAt,
      },
    });
  });
  await prisma.opsAudit.create({
    data: {
      adminUserId: input.reviewerId,
      action: "ai_ops_approve",
      note: `${row.action} · ${row.id}`,
    },
  });
  return { change: updated, approvalToken };
}

async function executeAction(
  action: string,
  payload: Record<string, unknown>,
  adminUserId: string,
): Promise<Record<string, unknown>> {
  if (action === "noop.ping") {
    return { ok: true, ping: true };
  }

  if (action === "lesson.review") {
    // Informational request: the lesson file is already sedimented (L1); the
    // queue entry exists so a human curates/promotes it (L4). Nothing to exec.
    return { ok: true, informational: true };
  }

  // L4: publish curated knowledge into the lesson store after approval.
  if (action === "lesson.publish") {
    const jobId = typeof payload.jobId === "string" ? payload.jobId : "";
    const content = typeof payload.content === "string" ? payload.content : "";
    if (!jobId || !content.trim()) throw new Error("lesson_payload_invalid");
    if (!/^[\w-]+$/.test(jobId)) throw new Error("lesson_jobid_invalid");
    const file = lessonFileForJob(LESSONS_ROOT, jobId);
    if (!resolve(file).startsWith(resolve(LESSONS_ROOT))) throw new Error("lesson_path_escaped");
    mkdirSync(LESSONS_ROOT, { recursive: true });
    writeFileSync(file, content, "utf8");
    // Curated lessons enter retrieval immediately (best-effort — the file above
    // is the durable record; the vector index can be rebuilt any time).
    if (process.env.BIOMNI_RAG !== "0") {
      void (async () => {
        try {
          const meta = parseLessonMeta(content);
          const { createVectorStore } = await import("@/lib/rag/store");
          const { upsertLessonSource } = await import("@/lib/rag/corpus");
          await upsertLessonSource(createVectorStore(), {
            jobId,
            pipelineId: meta?.pipelineId || "",
            signature: meta?.signature || "",
            source: meta?.source || "llm",
            createdAt: meta?.createdAt || new Date().toISOString(),
            title: content.match(/^# (.+)$/m)?.[1] || jobId,
            markdown: content.replace(/<!-- biomni-lesson \{.*?\} -->\n?/, ""),
          });
        } catch {
          /* index refresh is best-effort */
        }
      })();
    }
    await prisma.opsAudit.create({
      data: { adminUserId, action: "ai_ops_apply:lesson.publish", targetJobId: jobId, note: jobId },
    });
    return { file, bytes: content.length };
  }

  // L5: system-proposed code change — branch, gate (tsc), commit, push; a
  // human merges the PR. Never touches main directly, never skips the gate.
  if (action === "code.propose") {
    const files = Array.isArray(payload.files) ? payload.files : [];
    if (files.length === 0 || files.length > CODE_PROPOSE_MAX_FILES) throw new Error("files_invalid");
    const clean: { path: string; content: string }[] = [];
    for (const f of files) {
      const p = typeof (f as { path?: unknown }).path === "string" ? (f as { path: string }).path : "";
      const c = typeof (f as { content?: unknown }).content === "string" ? (f as { content: string }).content : "";
      if (!p || !c) throw new Error("files_invalid");
      // path.resolve follows the host OS, so on Linux "C:/x", "a\\..\\..\\b" and
      // UNC paths look like harmless relative names. They are traversal on the
      // Windows checkouts that receive the PR, so reject them on every platform.
      if (/^[a-zA-Z]:/.test(p) || p.includes("\\") || p.includes("\0")) throw new Error("files_invalid");
      const norm = relative(process.cwd(), resolve(process.cwd(), p));
      if (!norm || norm.startsWith("..") || isAbsolute(norm)) throw new Error("files_invalid");
      if (!CODE_PROPOSE_EXTENSIONS.has(norm.slice(norm.lastIndexOf(".")))) throw new Error("files_invalid");
      if (Buffer.byteLength(c, "utf8") > CODE_PROPOSE_MAX_BYTES) throw new Error("files_invalid");
      clean.push({ path: norm, content: c });
    }
    const commitMessage = typeof payload.commitMessage === "string" ? payload.commitMessage.trim() : "";
    if (!commitMessage) throw new Error("commit_message_required");

    const git = (args: string, opts?: { input?: string }) =>
      execSync(`git ${args}`, {
        cwd: process.cwd(),
        encoding: "utf8",
        input: opts?.input,
        timeout: 120_000,
      }).trim();

    if (git("status --porcelain") !== "") throw new Error("repo_dirty");
    const base = git("rev-parse --abbrev-ref HEAD");
    const branch = typeof payload.branch === "string" && /^[\w./-]+$/.test(payload.branch)
      ? payload.branch
      : `self-improve/${Date.now()}`;
    git(`checkout -b ${JSON.stringify(branch)}`);
    try {
      for (const f of clean) {
        mkdirSync(join(f.path, ".."), { recursive: true });
        writeFileSync(f.path, f.content, "utf8");
      }
      let gateTail = "";
      try {
        execSync("npx tsc --noEmit", { cwd: process.cwd(), encoding: "utf8", timeout: 600_000, stdio: "pipe" });
      } catch (e) {
        gateTail = String((e as { stdout?: Buffer; stderr?: Buffer }).stderr || (e as { stdout?: Buffer }).stdout || e).slice(-2000);
        throw Object.assign(new Error("code_gate_failed"), { gateTail });
      }
      for (const f of clean) git(`add ${JSON.stringify(f.path)}`);
      git("commit", { input: commitMessage });
    } catch (e) {
      // Fail closed: restore the base branch and drop the proposal branch.
      git(`checkout ${JSON.stringify(base)}`);
      try {
        git(`branch -D ${JSON.stringify(branch)}`);
      } catch {
        /* first proposal left nothing to clean */
      }
      await prisma.opsAudit.create({
        data: { adminUserId, action: "ai_ops_apply:code.propose.gate_failed", note: branch },
      });
      throw e;
    }
    git(`checkout ${JSON.stringify(base)}`);
    let pushed = false;
    let compareUrl = "";
    try {
      // Always push to origin. The previous version fell back to a hard-coded SSH URL
      // for the archived research repository whenever origin was not SSH, so on an
      // HTTPS checkout an AI-proposed commit would land in that other repository and
      // the returned compare URL would point at it too. There is no correct fallback
      // here: if origin is absent the `remote get-url` call throws, `pushed` stays
      // false, and the caller sees that in opsAudit.
      const originUrl = git("remote get-url origin");
      git(`push origin ${JSON.stringify(branch)}:${JSON.stringify(branch)}`);
      pushed = true;
      const repoPath = originUrl
        .replace(/^git@github\.com:/, "")
        .replace(/^ssh:\/\/git@github\.com\//, "")
        .replace(/^https?:\/\/github\.com\//, "")
        .replace(/\/+$/, "")
        .replace(/\.git$/, "");
      if (/^[\w.-]+\/[\w.-]+$/.test(repoPath)) {
        compareUrl = `https://github.com/${repoPath}/compare/main...${branch}`;
      }
    } catch {
      pushed = false;
    }
    await prisma.opsAudit.create({
      data: { adminUserId, action: "ai_ops_apply:code.propose", note: `${branch} pushed=${pushed}` },
    });
    return { branch, pushed, compareUrl, files: clean.map((f) => f.path) };
  }

  if (action === "wallet.adjust") {
    const userId = typeof payload.userId === "string" ? payload.userId : "";
    if (!userId) throw new Error("userId_required");
    let amountFen: number | null = null;
    if (typeof payload.amountFen === "number" && Number.isFinite(payload.amountFen)) {
      amountFen = Math.trunc(payload.amountFen);
    } else if (typeof payload.credits === "number" && Number.isFinite(payload.credits)) {
      amountFen = fenFromCredits(payload.credits);
    }
    if (amountFen === null || amountFen === 0) throw new Error("amount_required");
    const note = typeof payload.note === "string" ? payload.note.trim() : "";
    if (!note) throw new Error("note_required");

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, phone: true } });
    if (!user) throw new Error("user_not_found");

    if (walletAuthority() === "control") {
      const { wallet, ledger } = await adjustWalletByPhone({
        phone: user.phone,
        amountFen,
        note: `AI-ops 审批执行：${note}`,
      });
      await prisma.opsAudit.create({
        data: {
          adminUserId,
          action: "ai_ops_apply:wallet.adjust",
          targetUserId: userId,
          note: `${amountFen} fen · ${note}`,
        },
      });
      return { wallet, ledgerId: ledger.id };
    }

    const { wallet, ledger } = await opsAdjustAvailable({
      userId,
      amountFen,
      note: `AI-ops 审批执行：${note}`,
    });
    await prisma.opsAudit.create({
      data: {
        adminUserId,
        action: "ai_ops_apply:wallet.adjust",
        targetUserId: userId,
        note: `${amountFen} fen · ${note}`,
      },
    });
    return { wallet, ledgerId: ledger.id };
  }

  if (action === "invoice.fulfill") {
    const invoiceRequestId =
      typeof payload.invoiceRequestId === "string" ? payload.invoiceRequestId : "";
    const decision = payload.decision === "reject" ? "reject" : payload.decision === "issue" ? "issue" : "";
    if (!invoiceRequestId || !decision) throw new Error("invoice_payload_invalid");

    const inv = await prisma.invoiceRequest.findUnique({ where: { id: invoiceRequestId } });
    if (!inv) throw new Error("invoice_not_found");
    if (inv.status !== "pending") throw new Error("invoice_not_pending");

    const adminNote = typeof payload.adminNote === "string" ? payload.adminNote.trim() : "";
    const invoiceNumber = typeof payload.invoiceNumber === "string" ? payload.invoiceNumber.trim() : "";
    const invoiceUrl = typeof payload.invoiceUrl === "string" ? payload.invoiceUrl.trim() : "";

    const updated = await prisma.invoiceRequest.update({
      where: { id: invoiceRequestId },
      data:
        decision === "issue"
          ? {
              status: "issued",
              invoiceNumber,
              invoiceUrl,
              adminNote,
              issuedAt: new Date(),
            }
          : {
              status: "rejected",
              adminNote: adminNote || "rejected via ai-ops",
            },
    });
    await prisma.opsAudit.create({
      data: {
        adminUserId,
        action: `ai_ops_apply:invoice.${decision}`,
        targetUserId: inv.userId,
        note: invoiceRequestId,
      },
    });
    return { invoiceRequest: { id: updated.id, status: updated.status } };
  }

  throw new Error("unsupported_action");
}

export async function applyChange(input: {
  changeRequestId: string;
  approvalToken: string;
  actorId: string;
}) {
  const row = await prisma.opsChangeRequest.findUnique({ where: { id: input.changeRequestId } });
  if (!row) throw new Error("not_found");
  if (row.status === "applied") throw new Error("already_applied");
  if (row.status !== "approved") throw new Error("not_approved");
  if (!row.approvalTokenHash || !row.approvalExpiresAt) throw new Error("missing_approval_token");
  if (row.approvalExpiresAt.getTime() <= Date.now()) {
    await prisma.opsChangeRequest.update({
      where: { id: row.id },
      data: { status: "expired" },
    });
    throw new Error("approval_expired");
  }
  if (hashSessionToken(input.approvalToken) !== row.approvalTokenHash) {
    throw new Error("invalid_approval_token");
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(row.payloadJson || "{}") as Record<string, unknown>;
  } catch {
    payload = {};
  }

  let result: Record<string, unknown>;
  try {
    result = await executeAction(row.action, payload, input.actorId);
  } catch (e) {
    if (e instanceof InsufficientBalanceError) {
      throw e;
    }
    throw e;
  }

  const updated = await prisma.opsChangeRequest.update({
    where: { id: row.id },
    data: {
      status: "applied",
      appliedAt: new Date(),
      resultJson: JSON.stringify(result),
      approvalTokenHash: null,
      approvalExpiresAt: null,
    },
  });

  return { change: updated, result };
}

export function errorStatus(code: string): number {
  switch (code) {
    case "not_found":
    case "user_not_found":
    case "invoice_not_found":
      return 404;
    case "not_pending":
    case "not_approved":
    case "already_applied":
    case "approval_expired":
    case "invoice_not_pending":
      return 409;
    case "invalid_approval_token":
      return 403;
    case "sensitive_reason_required":
    case "action_required":
    case "userId_required":
    case "amount_required":
    case "note_required":
    case "invoice_payload_invalid":
    case "lesson_payload_invalid":
    case "lesson_jobid_invalid":
    case "lesson_path_escaped":
    case "files_invalid":
    case "commit_message_required":
    case "repo_dirty":
    case "code_gate_failed":
    case "unsupported_action":
      return 400;
    default:
      return 400;
  }
}
