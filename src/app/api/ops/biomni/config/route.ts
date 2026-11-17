import { NextResponse } from "next/server";
import { reauthorizeSuperAdmin, requireSuperAdmin, requireSuperAdminCredential } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isRunAdmissionKey, isRunAdmissionValue } from "@/lib/ops/biomni/run-admission-policy";

export const dynamic = "force-dynamic";
// Governance-surface namespaces (20261117): the read-only /api/admin/* endpoints
// document this route as their write path, so every namespace they read must be
// writable here — otherwise the documented write path would 400 unsupported_namespace.
const ALLOWED_NAMESPACES = new Set([
  "flags",
  "model-routing",
  "skills",
  "capabilities",
  "a1-execution",
  "apps",
  "auto-onboarding",
  "customer-buckets",
  "gpu-machine-limits",
  "iteration-limits",
  "model-overrides",
  "team-profiles",
]);
const PUT_FIELDS = new Set(["namespace", "key", "value", "reason", "requestId", "expectedVersion"]);

class ReauthorizationFailed extends Error {
  constructor() {
    super("forbidden");
    this.name = "ReauthorizationFailed";
  }
}

const SECRET_KEY = /(?:api[-_]?key|secret|password|credential|access[-_]?token|refresh[-_]?token|private[-_]?key)/i;
const SECRET_VALUE = /(?:\bsk-[A-Za-z0-9_-]{20,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bxox[baprs]-[A-Za-z0-9-]{20,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/;

function isSafeConfig(value: unknown): boolean {
  if (typeof value === "string") return value.length <= 4000 && !SECRET_VALUE.test(value);
  if (Array.isArray(value)) return value.length <= 200 && value.every(isSafeConfig);
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    return entries.length <= 200 && entries.every(([key, child]) => !SECRET_KEY.test(key) && isSafeConfig(child));
  }
  return value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value));
}

function invalid(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

export async function GET(req: Request) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;
  const namespace = new URL(req.url).searchParams.get("namespace");
  if (namespace && !ALLOWED_NAMESPACES.has(namespace)) return invalid("unsupported_namespace");
  try {
    const rows = await prisma.platformConfig.findMany({
      where: namespace ? { namespace } : undefined,
      orderBy: [{ namespace: "asc" }, { key: "asc" }],
      select: { namespace: true, key: true, valueJson: true, version: true, updatedByAdminId: true, updatedAt: true },
    });
    await prisma.opsAudit.create({
      data: {
        adminUserId: gate.admin.id,
        action: "biomni.config.read",
        note: `namespace=${namespace ?? "all"}; count=${rows.length}`,
      },
    });
    const configs = rows.map((row) => {
      const value = JSON.parse(row.valueJson) as unknown;
      const safe = isSafeConfig(value);
      return { ...row, value: safe ? value : null, redacted: !safe, valueJson: undefined };
    });
    return NextResponse.json({ configs, admin: gate.admin.username });
  } catch {
    return invalid("config_store_unavailable", 503);
  }
}

export async function PUT(req: Request) {
  const gate = await requireSuperAdminCredential(req);
  if (gate instanceof NextResponse) return gate;
  const credential = gate.credential;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return invalid("invalid_json");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return invalid("invalid_body");
  const input = body as Record<string, unknown>;
  // Rollback is not implemented. Reject operation/target metadata instead of
  // letting an unknown field participate in an idempotent publish replay.
  if (Object.keys(input).some((field) => !PUT_FIELDS.has(field))) return invalid("unsupported_operation");
  const { namespace, key, value, reason, requestId, expectedVersion } = input;
  if (typeof namespace !== "string" || !ALLOWED_NAMESPACES.has(namespace)) return invalid("unsupported_namespace");
  if (typeof key !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,119}$/.test(key)) return invalid("invalid_key");
  if (typeof reason !== "string" || reason.trim().length < 8 || reason.length > 500) return invalid("reason_required");
  if (typeof requestId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,119}$/.test(requestId)) return invalid("request_id_required");
  if (!Number.isSafeInteger(expectedVersion) || (expectedVersion as number) < 0) return invalid("expected_version_required");
  // Reserved policy contract only: runtime admission is not wired by this route.
  if (isRunAdmissionKey(namespace, key) && !isRunAdmissionValue(value)) return invalid("invalid_admission_policy");
  if (!isSafeConfig(value)) return invalid("config_contains_secret_or_exceeds_limits");
  let afterJson: string;
  try {
    afterJson = JSON.stringify(value);
  } catch {
    return invalid("invalid_value");
  }
  if (afterJson.length > 16_000) return invalid("config_too_large", 413);

  try {
    const result = await prisma.$transaction(async (tx) => {
      // The gate ran before body parsing. Re-read the exact selected session
      // under the write transaction; never fall back to another valid cookie.
      if (!(await reauthorizeSuperAdmin(tx, credential))) return { forbidden: true as const };

      const priorRequest = await tx.platformConfigChange.findUnique({ where: { requestId } });
      if (priorRequest) {
        if (priorRequest.namespace !== namespace || priorRequest.key !== key || priorRequest.afterJson !== afterJson || priorRequest.adminUserId !== credential.adminId || priorRequest.reason !== reason.trim() || priorRequest.version !== (expectedVersion as number) + 1) {
          return { conflict: true as const };
        }
        // Final check closes the gate-to-transaction and transaction-start gaps.
        if (!(await reauthorizeSuperAdmin(tx, credential))) throw new ReauthorizationFailed();
        await tx.opsAudit.create({ data: { adminUserId: credential.adminId, action: "biomni.config.replay", note: requestId } });
        const current = await tx.platformConfig.findUnique({ where: { namespace_key: { namespace, key } } });
        return { replay: true as const, version: priorRequest.version, currentVersion: current?.version ?? priorRequest.version };
      }

      const current = await tx.platformConfig.findUnique({ where: { namespace_key: { namespace, key } } });
      if ((current?.version ?? 0) !== expectedVersion) return { conflict: true as const };
      const version = (current?.version ?? 0) + 1;
      const beforeJson = current?.valueJson ?? "null";
      if (current) {
        const updated = await tx.platformConfig.updateMany({
          where: { namespace, key, version: current.version },
          data: { valueJson: afterJson, version, updatedByAdminId: credential.adminId },
        });
        if (updated.count !== 1) return { conflict: true as const };
      } else {
        await tx.platformConfig.create({ data: { namespace, key, valueJson: afterJson, version, updatedByAdminId: credential.adminId } });
      }
      await tx.platformConfigChange.create({
        data: { namespace, key, requestId, version, beforeJson, afterJson, reason: reason.trim(), adminUserId: credential.adminId },
      });
      // Authorization linearizes at this final check under the transaction.
      // Revocation/expiry after it is not retroactive, matching T35 semantics.
      if (!(await reauthorizeSuperAdmin(tx, credential))) throw new ReauthorizationFailed();
      await tx.opsAudit.create({ data: { adminUserId: credential.adminId, action: "biomni.config.publish", note: requestId } });
      return { replay: false as const, version };
    });
    if ("forbidden" in result) return invalid("forbidden", 403);
    if ("conflict" in result) return invalid("idempotency_key_conflict", 409);
    return NextResponse.json({ namespace, key, version: result.version, replayed: result.replay }, { status: result.replay ? 200 : 201 });
  } catch (error) {
    if (error instanceof ReauthorizationFailed || (error instanceof Error && error.name === "ReauthorizationFailed")) {
      return invalid("forbidden", 403);
    }
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    // Only a known unique/CAS race may recover a durable winner. Re-run the
    // exact selected-session check in the recovery transaction; a revoked
    // session must not receive the old catch-path 200.
    if (code === "P2002" || code === "P2034") {
      const recovery = await prisma.$transaction(async (tx) => {
        if (!(await reauthorizeSuperAdmin(tx, credential))) return { forbidden: true as const };
        return { prior: await tx.platformConfigChange.findUnique({ where: { requestId } }) };
      }).catch(() => null);
      if (recovery?.forbidden) return invalid("forbidden", 403);
      const priorRequest = recovery?.prior ?? null;
      if (priorRequest) {
        if (priorRequest.namespace === namespace && priorRequest.key === key && priorRequest.afterJson === afterJson && priorRequest.adminUserId === credential.adminId && priorRequest.reason === reason.trim() && priorRequest.version === (expectedVersion as number) + 1) {
          return NextResponse.json({ namespace, key, version: priorRequest.version, replayed: true }, { status: 200 });
        }
        return invalid("idempotency_key_conflict", 409);
      }
    }
    return invalid(code === "P2002" || code === "P2034" ? "concurrent_config_update_retry" : "config_publish_failed", 409);
  }
}
