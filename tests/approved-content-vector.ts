import { writeFileSync } from "node:fs";
import { approvedContentJson, approvedContentDigest } from "../src/lib/agent/runtime/a1-approved-content";
const h = "0123456789abcdef".repeat(4);
const manifest = { schema: 1, runId: "run-vector", revisionId: "rev-vector", revision: 2, userId: "user-vector", projectId: "project-vector", inputHash: h, planDigest: h, budgetDigest: h, modelPolicyDigest: h, executionPolicyDigest: h, imageDigest: `sha256:${h}`, inputs: [{ fileId: "file-vector", sizeBytes: 9007199254740991, sha256: h }], outputs: ["result.csv", "figure.png"] };
writeFileSync("tests/approved-content-vector.json", JSON.stringify({ manifest, canonical: approvedContentJson(manifest), digest: approvedContentDigest(manifest) }, null, 2));
