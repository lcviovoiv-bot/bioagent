import assert from "node:assert/strict";
import { test } from "node:test";
import { runBiomniTool } from "../src/lib/agent/biomni/registry";

// Minimal synthetic UniProtKB JSON fixtures, not live scientific validation.
// Public protocol example: https://rest.uniprot.org/uniprotkb/P00533.json
// The native wrapper accepts protein_id, unlike the upstream prompt/endpoint API.
const entry = () => ({ primaryAccession: "P00533", sequence: { length: 1210 } });
const query = (payload: unknown, status = 200, proteinId = "P00533") => runBiomniTool(
  "query_uniprot", JSON.stringify({ protein_id: proteinId }), {
    fetchImpl: (async () => new Response(JSON.stringify(payload), {
      status, headers: { "Content-Type": "application/json" },
    })) as typeof fetch,
  },
);

test("UniProt preserves a valid entry with absent optional annotations and secondary-accession lookup", async () => {
  const output = await query(entry(), 200, "O00688");
  assert.match(output, /^UniProt P00533\n/);
  assert.match(output, /序列长度：1210 aa/);
  assert.match(output, /蛋白名：—\n基因：—\n物种：—/);
  assert.match(output, /是否已审阅：—/);
});

test("UniProt rejects empty, malformed and HTTP-200 error bodies as protocol failures", async () => {
  for (const payload of [null, [], "empty", {}, { messages: ["Unknown identifier"] },
    { sequence: { length: 1210 } }, { ...entry(), primaryAccession: " " },
    { ...entry(), primaryAccession: {} }, { ...entry(), sequence: null },
    { ...entry(), sequence: [] }, { ...entry(), sequence: { length: "1210" } },
    { ...entry(), sequence: { length: 0 } }, { ...entry(), sequence: { length: -1 } },
    { ...entry(), sequence: { length: 1.5 } },
    { ...entry(), sequence: { length: Number.MAX_SAFE_INTEGER + 1 } },
  ]) {
    const output = await query(payload);
    assert.match(output, /执行失败：UniProt 响应不是有效条目/, JSON.stringify(payload));
    assert.doesNotMatch(output, /序列长度：|蛋白名：|没有匹配/);
  }
});

test("UniProt does not stringify malformed optional scientific annotations", async () => {
  const output = await query({ ...entry(), organism: { scientificName: { name: "not text" } },
    entryType: [], proteinDescription: { recommendedName: { fullName: { value: {} } } },
    genes: [{ geneName: { value: {} } }],
  });
  assert.match(output, /^UniProt P00533/);
  assert.doesNotMatch(output, /\[object Object\]|not text/);
  assert.match(output, /蛋白名：—\n基因：—\n物种：—/);
  assert.match(output, /是否已审阅：—/);
});

test("UniProt preserves not-found, permission and service errors without scientific placeholders", async () => {
  for (const status of [404, 401, 403, 429, 503]) {
    const output = await query({ messages: ["upstream failure"] }, status);
    assert.match(output, new RegExp(`执行失败：HTTP ${status}`));
    assert.doesNotMatch(output, /序列长度：|蛋白名：/);
  }
});

test("UniProt malformed JSON still reports execution failure", async () => {
  const output = await runBiomniTool("query_uniprot", '{"protein_id":"P00533"}', {
    fetchImpl: (async () => new Response("not JSON", { status: 200 })) as typeof fetch,
  });
  assert.match(output, /执行失败/);
  assert.doesNotMatch(output, /序列长度：|蛋白名：/);
});
