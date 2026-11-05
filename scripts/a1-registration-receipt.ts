/**
 * Operator-only tooling for the A1 model-registration gate.
 *
 * The worker refuses every dispatch whose signed broker receipt cannot be
 * proven live, and exposes one outward code
 * (`a1_model_registration_unconfirmed`). This tool is the missing half: it
 * mints a bound receipt for an operator, verifies one against a binding, and
 * audits the deployment's registration environment without starting a run.
 *
 * The signing secret is ONLY read from BIOGENIUS_A1_MODEL_REGISTRATION_SECRET.
 * It is never accepted as an argv value, never logged and never written to a
 * file. Anyone who can run `mint` can authorise dispatch, so this belongs on
 * the operator's machine / broker, not in the web process or CI logs.
 *
 *   npm run a1:receipt -- mint --run-id R --revision-id V --policy-hash H \
 *     --model deepseek-chat --config-version 1 --receipt-id X --ttl-minutes 60
 *   npm run a1:receipt -- check --run-id R --revision-id V --policy-hash H --token T
 *   npm run a1:registration:doctor -- --run-id R --revision-id V --policy-hash H
 */
import { readFileSync } from "node:fs";
import {
  assertRegistrationNotRevoked,
  parseFrozenModelRouting,
  readApprovedRegistrationRouting,
  readRegistrationEvidence,
  readRegistrationRevocation,
  registrationSecret,
  signRegistrationReceipt,
  verifyRegistrationReceipt,
  type FrozenModelRouting,
  type RegistrationBinding,
  type RegistrationReceiptPayload,
} from "../src/lib/agent/runtime/a1-model-registration";

const IDENTITY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const POLICY_HASH = /^[a-f0-9]{64}$/;
const MIN_SECRET_LENGTH = 32;

export type CliOptions = Record<string, string | true>;

export function parseCliArgs(argv: string[]): { command: string; options: CliOptions } {
  const [first, ...rest] = argv;
  const command = first && !first.startsWith("--") ? first : "mint";
  const args = first && !first.startsWith("--") ? rest : argv;
  const options: CliOptions = {};
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith("--")) throw new Error(`unexpected_argument:${token}`);
    const key = token.slice(2);
    const next = args[i + 1];
    if (next === undefined || next.startsWith("--")) {
      options[key] = true;
    } else {
      options[key] = next;
      i += 1;
    }
  }
  return { command, options };
}

function required(options: CliOptions, key: string): string {
  const value = options[key];
  if (typeof value !== "string" || value.length === 0) throw new Error(`missing_argument:${key}`);
  return value;
}

function optionalInt(options: CliOptions, key: string, fallback: number): number {
  const raw = options[key];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`invalid_argument:${key}`);
  return value;
}

/** Read --routing-json (inline JSON or @path) and validate it strictly. */
export function readRouting(options: CliOptions): FrozenModelRouting | null {
  const raw = options["routing-json"];
  if (raw === undefined) return null;
  if (typeof raw !== "string") throw new Error("invalid_argument:routing-json");
  const json = raw.startsWith("@") ? readFileSync(raw.slice(1), "utf8") : raw;
  const routing = parseFrozenModelRouting(json);
  if (!routing) throw new Error("invalid_routing_config");
  return routing;
}

export function buildReceiptPayload(options: CliOptions, now = new Date()): RegistrationReceiptPayload {
  const schema = options.schema === undefined ? "1" : String(options.schema);
  const ttlMinutes = optionalInt(options, "ttl-minutes", 60);
  const common = {
    runId: required(options, "run-id"),
    revisionId: required(options, "revision-id"),
    policyHash: required(options, "policy-hash"),
    model: required(options, "model"),
    configVersion: optionalInt(options, "config-version", 1),
    issuedAt: now.toISOString(),
    validUntil: new Date(now.getTime() + ttlMinutes * 60_000).toISOString(),
    receiptId: required(options, "receipt-id"),
  };
  if (!POLICY_HASH.test(common.policyHash)) throw new Error("invalid_argument:policy-hash");
  if (!IDENTITY.test(common.model)) throw new Error("invalid_argument:model");
  if (common.receiptId.length > 128 || /[^\x20-\x7e]/.test(common.receiptId)) throw new Error("invalid_argument:receipt-id");
  if (schema === "1") {
    if (options["routing-json"] !== undefined) throw new Error("routing_not_allowed_for_schema_1");
    return { schemaVersion: 1, ...common };
  }
  if (schema !== "2") throw new Error("invalid_argument:schema");
  const routing = readRouting(options);
  if (!routing) throw new Error("missing_routing_config_for_schema_2");
  const keyId = required(options, "key-id");
  if (!IDENTITY.test(keyId) || keyId.length > 64) throw new Error("invalid_argument:key-id");
  return { schemaVersion: 2, ...common, keyId, ...routing };
}

export function bindingFrom(options: CliOptions): RegistrationBinding {
  const base: RegistrationBinding = {
    runId: required(options, "run-id"),
    revisionId: required(options, "revision-id"),
    policyHash: required(options, "policy-hash"),
  };
  if (!POLICY_HASH.test(base.policyHash)) throw new Error("invalid_argument:policy-hash");
  const routing = readRouting(options);
  return routing ? { ...base, ...routing } : base;
}

function secretFromEnv(): string {
  const secret = registrationSecret();
  if (!secret) throw new Error(`secret_missing_or_weak:need_${MIN_SECRET_LENGTH}_chars_in_BIOGENIUS_A1_MODEL_REGISTRATION_SECRET`);
  return secret;
}

function mint(options: CliOptions): number {
  const secret = secretFromEnv();
  const payload = buildReceiptPayload(options);
  const token = signRegistrationReceipt(payload, secret);
  process.stdout.write(`${token}\n`);
  process.stderr.write(
    `[a1-registration] minted schema-${payload.schemaVersion} receipt ${payload.receiptId} ` +
    `for run ${payload.runId}, valid until ${payload.validUntil}. ` +
    "Set BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT to this token in the worker env.\n",
  );
  return 0;
}

function check(options: CliOptions): number {
  const secret = secretFromEnv();
  const token = typeof options.token === "string" ? options.token : process.env.BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT ?? "";
  if (!token) throw new Error("missing_argument:token");
  const payload = verifyRegistrationReceipt(token, bindingFrom(options), secret);
  process.stdout.write(
    `OK schema=${payload.schemaVersion} run=${payload.runId} revision=${payload.revisionId} ` +
    `receipt=${payload.receiptId} validUntil=${payload.validUntil}\n`,
  );
  return 0;
}

async function doctor(options: CliOptions): Promise<number> {
  const problems: string[] = [];
  const line = (ok: boolean, label: string, detail = "") => {
    process.stdout.write(`${ok ? "[ OK ]" : "[FAIL]"} ${label}${detail ? ` — ${detail}` : ""}\n`);
    if (!ok) problems.push(label);
  };
  const secret = registrationSecret();
  line(secret !== null, "signing secret", secret ? `${secret.length} chars` : `set BIOGENIUS_A1_MODEL_REGISTRATION_SECRET (>= ${MIN_SECRET_LENGTH} chars)`);
  const revocation = readRegistrationRevocation();
  line(revocation !== null, "revocation source", revocation
    ? `static ids=${revocation.revokedReceiptIds.size}${revocation.revocationUrl ? ", broker configured" : ""}`
    : "set a non-empty BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS or a https REVOCATION_URL");
  const evidence = readRegistrationEvidence();
  // Two receipt sources exist. With auto-issue on, the authority is the per-run
  // row written inside the approval transaction, so a missing env receipt is
  // the expected state and must not be reported as a defect.
  const autoIssue = process.env.BIOGENIUS_A1_REGISTRATION_AUTO_ISSUE === "1";
  if (autoIssue) {
    // Informational only: the two hard requirements above already gate this mode.
    process.stdout.write(
      "[ .. ] receipt source — per-run issuance at approval (AgentModelRegistrationReceipt); env receipt not required\n",
    );
  } else {
    line(evidence !== null, "registration evidence", evidence
      ? "receipt + secret + revocation present"
      : "set BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT (or check the two items above)");
  }
  if (!autoIssue && secret && evidence && options["run-id"]) {
    try {
      const payload = verifyRegistrationReceipt(evidence.receipt, bindingFrom(options), secret);
      line(true, "receipt binding", `schema ${payload.schemaVersion}, valid until ${payload.validUntil}`);
      if (options.probe === true) {
        try {
          await assertRegistrationNotRevoked(payload, evidence);
          line(true, "live revocation check", "broker answered revoked:false");
        } catch (error) {
          line(false, "live revocation check", error instanceof Error ? error.message : "unavailable");
        }
      } else {
        process.stdout.write("[ .. ] live revocation check skipped (pass --probe to contact the broker)\n");
      }
    } catch (error) {
      line(false, "receipt binding", error instanceof Error ? error.message : "invalid");
    }
  } else if (autoIssue) {
    process.stdout.write(
      "[ .. ] receipt binding skipped — receipts are minted per run; use `inspect --run-id` to check a real one\n",
    );
  } else {
    process.stdout.write("[ .. ] receipt binding skipped (pass --run-id --revision-id --policy-hash)\n");
  }
  if (problems.length) {
    process.stderr.write(`[a1-registration] ${problems.length} problem(s): ${problems.join(", ")}. ` +
      "The worker will report a1_model_registration_unconfirmed until these pass.\n");
    return 1;
  }
  process.stdout.write(autoIssue
    ? "[a1-registration] issuance is enabled; every approval mints one bound receipt.\n"
    : "[a1-registration] environment looks complete for this binding.\n");
  return 0;
}

/**
 * Read-only, desensitised attribution for one failing run. Prints enumerated
 * state only: never a receipt token, payloadJson, secret or environment value.
 * This is step 1 of the recovery plan — it cannot by itself prove the root
 * cause, it separates "no receipt was ever issued" from "receipt failed check".
 */
async function inspect(options: CliOptions): Promise<number> {
  const runId = required(options, "run-id");
  const { prisma } = await import("../src/lib/db");
  try {
    const [run, approval, evidence, receipts, refusals] = await Promise.all([
      prisma.agentRun.findUnique({ where: { id: runId }, select: { status: true, errorCode: true, attempt: true, startedAt: true, billingSettledAt: true, approvedPlanRevisionId: true } }),
      prisma.agentModelApproval.findUnique({ where: { runId }, select: { revisionId: true, policyHash: true, configVersion: true, createdAt: true } }),
      prisma.agentRunEvent.findFirst({ where: { runId, type: "approval_evidence" }, orderBy: { seq: "desc" }, select: { seq: true, payloadJson: true } }),
      prisma.agentModelRegistrationReceipt.findMany({ where: { runId }, orderBy: { createdAt: "desc" }, select: { receiptId: true, revisionId: true, policyHash: true, configVersion: true, status: true, issuedAt: true, validUntil: true, consumedAt: true, reservedUntil: true, revokedAt: true, createdAt: true } }),
      prisma.agentRunEvent.findMany({ where: { runId, type: "a1_registration_refused" }, orderBy: { seq: "desc" }, take: 5, select: { seq: true, payloadJson: true } }),
    ]);
    const out = (label: string, value: unknown) => process.stdout.write(`${label}: ${JSON.stringify(value)}\n`);
    out("deployment_sha_env", process.env.GITHUB_SHA ?? process.env.BIOGENIUS_DEPLOY_SHA ?? "unknown_confirm_from_process_metadata");
    out("run", run ?? "missing");
    out("approval", approval ?? "missing");
    let routingPresent = false;
    let routingValid = false;
    if (evidence) {
      try {
        const raw = JSON.parse(evidence.payloadJson) as Record<string, unknown>;
        routingPresent = raw.registrationRouting !== undefined;
        routingValid = readApprovedRegistrationRouting(evidence.payloadJson) !== null;
      } catch { /* malformed approval evidence: report below */ }
    }
    out("approval_evidence", evidence ? { seq: evidence.seq, routingPresent, routingValid } : "missing");
    out("receipt_rows", receipts);
    out("refusals", refusals.map((event) => {
      try { return { seq: event.seq, reason: (JSON.parse(event.payloadJson) as { reason?: unknown }).reason ?? "unknown" }; }
      catch { return { seq: event.seq, reason: "malformed" }; }
    }));
    const verdict = receipts.length === 0
      ? "NO_RECEIPT_ISSUED: fix the issuance chain (approve-side auto-issue or operator mint + insert)"
      : approval && receipts.some((r) => r.revisionId === approval.revisionId && r.policyHash === approval.policyHash)
        ? "RECEIPT_PRESENT: check signature key id, revocation result, lease and close fence"
        : "RECEIPT_BOUND_TO_A_DIFFERENT_REVISION_OR_POLICY: do not reuse; re-approve";
    process.stdout.write(`verdict: ${verdict}\n`);
    process.stdout.write("note: local registration state alone is never refund evidence; keep unsettled runs isolated.\n");
    return 0;
  } finally {
    await prisma.$disconnect();
  }
}

export async function main(argv: string[]): Promise<number> {
  const { command, options } = parseCliArgs(argv);
  if (options.help === true || command === "help") {
    process.stdout.write(
      "usage: a1-registration-receipt <mint|check|doctor> [options]\n" +
      "  mint   --run-id --revision-id --policy-hash --model --config-version --receipt-id\n" +
      "         [--schema 1|2] [--ttl-minutes 60] [--routing-json JSON|@file] [--key-id]\n" +
      "  check  --run-id --revision-id --policy-hash [--token] [--routing-json JSON|@file]\n" +
      "  doctor [--run-id --revision-id --policy-hash] [--routing-json JSON|@file] [--probe]\n" +
      "  inspect --run-id <id>   read-only, desensitised DB attribution for one run\n" +
      "Secret always comes from BIOGENIUS_A1_MODEL_REGISTRATION_SECRET, never argv.\n",
    );
    return 0;
  }
  if (command === "mint") return mint(options);
  if (command === "check") return check(options);
  if (command === "doctor") return doctor(options);
  if (command === "inspect") return inspect(options);
  throw new Error(`unknown_command:${command}`);
}

const directRun = (process.argv[1] ?? "").replace(/\\/g, "/").endsWith("/scripts/a1-registration-receipt.ts");
if (directRun && process.env.BIOGENIUS_A1_RECEIPT_TOOL_NO_RUN !== "1") {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (error: unknown) => {
      process.stderr.write(`[a1-registration] ${error instanceof Error ? error.message : "unknown_error"}\n`);
      process.exitCode = 1;
    },
  );
}
