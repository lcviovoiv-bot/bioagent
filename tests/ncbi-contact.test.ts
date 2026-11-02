import assert from "node:assert/strict";
import test from "node:test";
import { buildPubmedFetchRequest, buildPubmedSearchRequest, pubmedSearch } from "../src/lib/bio-databases";
import { databaseQueryUrl } from "../src/lib/pipelines/real/runners/database-query";

test("NCBI requests use the shared contact and preserve overrides and parameters", async () => {
  const oldEmail = process.env.NCBI_EMAIL;
  const oldTool = process.env.NCBI_TOOL;
  const oldEnabled = process.env.BIOGENIUS_EXTERNAL_DBS;
  const oldFetch = globalThis.fetch;
  try {
    delete process.env.NCBI_EMAIL;
    delete process.env.NCBI_TOOL;
    for (const url of [buildPubmedSearchRequest({ term: "gene", retmax: 7 }).url, buildPubmedFetchRequest(["12", "34"]).url, databaseQueryUrl("geo", "12"), databaseQueryUrl("clinvar", "34")]) {
      assert.equal(new URL(url).searchParams.get("email"), "bioagent@mail.grokbot.com");
      assert.equal(new URL(url).searchParams.get("tool"), "biogenius");
    }
    process.env.NCBI_EMAIL = "contact+lab@example.org";
    process.env.NCBI_TOOL = "custom-tool";
    const search = new URL(buildPubmedSearchRequest({ term: "gene & cell", retmax: 7, retstart: 3 }).url);
    assert.equal(search.searchParams.get("email"), process.env.NCBI_EMAIL);
    assert.equal(search.searchParams.get("tool"), "custom-tool");
    assert.equal(search.searchParams.get("term"), "gene & cell");
    assert.equal(search.searchParams.get("retmax"), "7");
    assert.equal(search.searchParams.get("retstart"), "3");
    const fetchUrl = new URL(buildPubmedFetchRequest(["12", "34"]).url);
    assert.equal(fetchUrl.searchParams.get("email"), process.env.NCBI_EMAIL);
    assert.equal(fetchUrl.searchParams.get("tool"), "custom-tool");
    assert.equal(fetchUrl.searchParams.get("id"), "12,34");
    for (const [source, db] of [["geo", "gds"], ["clinvar", "clinvar"]]) {
      const url = new URL(databaseQueryUrl(source, "12"));
      assert.equal(url.searchParams.get("email"), process.env.NCBI_EMAIL);
      assert.equal(url.searchParams.get("tool"), "biogenius");
      assert.equal(url.searchParams.get("db"), db);
      assert.equal(url.searchParams.get("id"), "12");
      assert.equal(url.searchParams.get("retmode"), "json");
    }
    assert.equal(databaseQueryUrl("uniprot", "P12345"), "https://rest.uniprot.org/uniprotkb/P12345.json");
    process.env.BIOGENIUS_EXTERNAL_DBS = "1";
    let requested = "";
    globalThis.fetch = (async (input) => {
      requested = String(input);
      return new Response(JSON.stringify({ esearchresult: { count: "1", idlist: ["12"] } }), { status: 200 });
    }) as typeof fetch;
    const result = await pubmedSearch("gene", 7);
    assert.equal(new URL(requested).searchParams.get("email"), process.env.NCBI_EMAIL);
    assert.equal(result.ok, true);
  } finally {
    for (const [key, value] of [["NCBI_EMAIL", oldEmail], ["NCBI_TOOL", oldTool], ["BIOGENIUS_EXTERNAL_DBS", oldEnabled]] as const) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    globalThis.fetch = oldFetch;
  }
});
