import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  verifyRegistrationReceipt,
  withFrozenRouting,
  type FrozenModelRouting,
  type RegistrationBinding,
} from "../src/lib/agent/runtime/a1-model-registration";
import {
  issueRegistrationReceiptForApproval,
  type IssueInput,
} from "../src/lib/agent/runtime/a1-registration-receipt-issuer";

const SECRET = "test-registration-secret-at-least-32-chars-long";
const RUN_ID = "11111111-1111-4111-8111-111111111111";
const REVISION_ID = "rev_1";
const POLICY_HASH = "a".repeat(64);
const NOW = new Date("2099-01-01T00:00:00.000Z");
const POLICY_VALID_UNTIL_FUTURE = "2099-12-31T00:00:00.000Z";
const POLICY_VALID_UNTIL_EXPIRED = "2020-01-01T00:00:00.000Z";

const binding: IssueInput = {
  runId: RUN_ID, revisionId: REVISION_ID, revision: 1,
  userId: "user_1", projectId: "project_1", inputHash: "b".repeat(64),
};
const threeFieldBinding: RegistrationBinding = { runId: RUN_ID, revisionId: REVISION_ID, policyHash: POLICY_HASH };
const routing: FrozenModelRouting = {
  provider: "deepseek", region: "cn-north", locked: true,
  organizationId: "org_1", credentialScope: "model:chat",
};

const ENV_KEYS = [
  "BIOGENIUS_A1_REGISTRATION_AUTO_ISSUE",
  "BIOGENIUS_A1_MODEL_REGISTRATION_SECRET",
  "BIOGENIUS_A1_REGISTRATION_KEY_ID",
] as const;
type EnvKey = (typeof ENV_KEYS)[number];
type EnvPatch = Partial<Record<EnvKey, string | undefined>>;

function snapshotEnv(): Record<EnvKey, string | undefined> {
  const snap = {} as Record<EnvKey, string | undefined>;
  for (const k of ENV_KEYS) snap[k] = process.env[k];
  return snap;
}
function restoreEnv(snap: Record<EnvKey, string | undefined>): void {
  for (const k of ENV_KEYS) {
    const v = snap[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}
async function withEnv<T>(patch: EnvPatch, fn: () => Promise<T>): Promise<T> {
  const snap = snapshotEnv();
  for (const k of ENV_KEYS) {
    if (k in patch) {
      const v = patch[k];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  try { return await fn(); } finally { restoreEnv(snap); }
}
async function withBaseEnv<T>(overrides: EnvPatch, fn: () => Promise<T>): Promise<T> {
  return withEnv({
    BIOGENIUS_A1_REGISTRATION_AUTO_ISSUE: "1",
    BIOGENIUS_A1_MODEL_REGISTRATION_SECRET: SECRET,
    BIOGENIUS_A1_REGISTRATION_KEY_ID: "kid-2026",
    ...overrides,
  }, fn);
}

// Belt and braces: restore the original environment even if a test throws
// before its own finally runs.
const originalEnv = snapshotEnv();
after(() => restoreEnv(originalEnv));

type Row = {
  receiptId: string;
  runId: string;
  revisionId: string;
  policyHash: string;
  model: string;
  configVersion: number;
  receiptToken: string;
  payloadJson: string;
  issuedAt: Date;
  validUntil: Date;
  status: string;
  createdAt?: Date;
  updatedAt?: Date;
};

function approvalRow(validUntil: string) {
  return {
    policyHash: POLICY_HASH,
    configVersion: 3,
    policyJson: JSON.stringify({ policy: { model: "deepseek-chat", validUntil } }),
  };
}

/** Pure in-memory fake tx: records create calls, simulates the receiptId PK. */
function makeFakeTx(validUntil = POLICY_VALID_UNTIL_FUTURE, seed: Row[] = []) {
  const approval = approvalRow(validUntil);
  const rows: Row[] = [...seed];
  const creates: Array<{ data: Row }> = [];
  const tx = {
    agentModelApproval: {
      async findUnique(_args: unknown) { return approval; },
    },
    agentModelRegistrationReceipt: {
      async findFirst(args: unknown) {
        const where = (args as { where?: { runId?: string; revisionId?: string; policyHash?: string } })?.where ?? {};
        return rows.find(r => r.runId === where.runId && r.revisionId === where.revisionId && r.policyHash === where.policyHash) ?? null;
      },
      async create(args: unknown) {
        const data = (args as { data: Row }).data;
        if (rows.some(r => r.receiptId === data.receiptId)) {
          const err = new Error("Unique constraint failed") as Error & { code?: string };
          err.code = "P2002";
          throw err;
        }
        const row: Row = { ...data, createdAt: new Date(), updatedAt: new Date() };
        rows.push(row);
        creates.push({ data });
        return row;
      },
    },
  };
  return { tx, rows, creates };
}

test("开关关闭 → 返回 null 且零 create", async () => {
  await withBaseEnv({ BIOGENIUS_A1_REGISTRATION_AUTO_ISSUE: "0" }, async () => {
    const { tx, creates } = makeFakeTx();
    const result = await issueRegistrationReceiptForApproval(tx, binding, null);
    assert.equal(result, null);
    assert.equal(creates.length, 0);
  });
});

test("secret 缺失或过短 → fail-closed 返回 null 且零 create", async () => {
  for (const secretValue of [undefined, "short"]) {
    await withBaseEnv({ BIOGENIUS_A1_MODEL_REGISTRATION_SECRET: secretValue }, async () => {
      const { tx, creates } = makeFakeTx();
      const result = await issueRegistrationReceiptForApproval(tx, binding, null);
      assert.equal(result, null);
      assert.equal(creates.length, 0);
    });
  }
});

test("同一 (runId,revisionId,policyHash) 连续两次 → 只 1 行且 token/payloadJson 逐字节相同", async () => {
  await withBaseEnv({}, async () => {
    const { tx, rows, creates } = makeFakeTx();
    const r1 = await issueRegistrationReceiptForApproval(tx, binding, null, { now: NOW });
    const r2 = await issueRegistrationReceiptForApproval(tx, binding, null, { now: NOW });
    assert.equal(creates.length, 1);
    assert.equal(rows.length, 1);
    assert.deepEqual(r1, r2);
    const stored = rows[0];
    // Determinism: a clean replay yields byte-identical token and payloadJson.
    const replay = makeFakeTx();
    await issueRegistrationReceiptForApproval(replay.tx, binding, null, { now: NOW });
    assert.equal(replay.rows[0].receiptToken, stored.receiptToken);
    assert.equal(replay.rows[0].payloadJson, stored.payloadJson);
  });
});

test("v1：写入的 token 能被三字段 binding 验过", async () => {
  await withBaseEnv({}, async () => {
    const { tx, rows } = makeFakeTx();
    await issueRegistrationReceiptForApproval(tx, binding, null, { now: NOW });
    const payload = verifyRegistrationReceipt(rows[0].receiptToken, threeFieldBinding, SECRET);
    assert.equal(payload.schemaVersion, 1);
    assert.equal(payload.receiptId, rows[0].receiptId);
  });
});

test("v2：token 需 withFrozenRouting 验过，三字段 binding 抛 binding_incomplete", async () => {
  await withBaseEnv({}, async () => {
    const { tx, rows } = makeFakeTx();
    await issueRegistrationReceiptForApproval(tx, binding, routing, { now: NOW });
    const token = rows[0].receiptToken;
    const payload = verifyRegistrationReceipt(token, withFrozenRouting(threeFieldBinding, routing), SECRET);
    assert.equal(payload.schemaVersion, 2);
    assert.throws(
      () => verifyRegistrationReceipt(token, threeFieldBinding, SECRET),
      (err: unknown) => err instanceof Error && err.message === "a1_model_registration_binding_incomplete",
    );
  });
});

test("已存在行但 receiptToken 被篡改 → 抛错", async () => {
  await withBaseEnv({}, async () => {
    const { tx, rows } = makeFakeTx();
    await issueRegistrationReceiptForApproval(tx, binding, null, { now: NOW });
    const [body] = rows[0].receiptToken.split(".");
    rows[0].receiptToken = `${body}.${Buffer.alloc(32, 7).toString("base64url")}`;
    await assert.rejects(() => issueRegistrationReceiptForApproval(tx, binding, null, { now: NOW }));
  });
});

test("policy.validUntil 已过期 → 抛错且零 create", async () => {
  await withBaseEnv({}, async () => {
    const { tx, creates } = makeFakeTx(POLICY_VALID_UNTIL_EXPIRED);
    await assert.rejects(() => issueRegistrationReceiptForApproval(tx, binding, null, { now: NOW }));
    assert.equal(creates.length, 0);
  });
});

test("并发 P2002 → 回读复核赢家行作为 no-op", async () => {
  await withBaseEnv({}, async () => {
    const winner = makeFakeTx();
    const issued = await issueRegistrationReceiptForApproval(winner.tx, binding, null, { now: NOW });
    const winnerRow = winner.rows[0];
    let reads = 0;
    const p2002Tx = {
      agentModelApproval: { async findUnique() { return approvalRow(POLICY_VALID_UNTIL_FUTURE); } },
      agentModelRegistrationReceipt: {
        async findFirst() { reads += 1; return reads === 1 ? null : winnerRow; },
        async create() {
          const err = new Error("Unique constraint failed") as Error & { code?: string };
          err.code = "P2002";
          throw err;
        },
      },
    };
    const result = await issueRegistrationReceiptForApproval(p2002Tx, binding, null, { now: NOW });
    assert.deepEqual(result, { receiptId: issued!.receiptId, schemaVersion: 1 });
  });
});
