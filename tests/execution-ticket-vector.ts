import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { signExecutionTicket, type ExecutionTicket } from "../src/lib/agent/runtime/a1-execution-ticket";
// Synthetic one-time fixture key. Only its public key is persisted.
const key = generateKeyPairSync("ec", { namedCurve: "prime256v1", privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const payload: ExecutionTicket = { version: 2, action: "execute", issuer: "bioagent-control", audience: "a1-worker", kid: "fixture-key", jti: "fixture-ticket", dispatchId: "fixture-dispatch", runId: "fixture-run", revisionId: "fixture-rev", userId: "fixture-user", projectId: "fixture-project", approvedContentDigest: "a".repeat(64), issuedAt: 1000, notBefore: 1000, expiresAt: 2000 };
writeFileSync("tests/execution-ticket-vector.json", JSON.stringify({ publicKey: key.publicKey, token: signExecutionTicket(payload, key.privateKey), expected: payload, nowMs: 1500 }, null, 2));
