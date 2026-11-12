import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import {
  answerAppQuery,
  appPublicBase,
  attachAppBridge,
  matchAppSnapshot,
  normalizeAppSql,
  UNCAPTURED_QUERY_ERROR,
  type AppQuerySnapshot,
} from "../src/components/workbench/biomni/atlas/app-bridge";

/**
 * The app data bridge must be an exact-query lookup. The old implementation
 * matched dashboard queries by shape (`sql.includes("jsonb_build_object('targets'")`)
 * and profile queries by symbol containment, so every disease dashboard received
 * the one captured dashboard snapshot and any profile could be served a snapshot
 * that merely mentioned its symbol. These tests pin the exact-match contract.
 */

const SNAPSHOT_FILES = {
  atlas: new URL("../public/bioagent-apps/atlas/app-query-data.json", import.meta.url),
  mjff: new URL("../public/bioagent-apps/mjff/app-query-data.json", import.meta.url),
} as const;

function loadRecorded(app: keyof typeof SNAPSHOT_FILES): AppQuerySnapshot[] {
  return JSON.parse(readFileSync(SNAPSHOT_FILES[app], "utf8")) as AppQuerySnapshot[];
}

/** The JSON document the bundle parses out of a recorded one-row response. */
function recordedDocument(entry: AppQuerySnapshot): Record<string, unknown> {
  const data = entry.data as { columns: string[]; rows: Array<Record<string, string>> };
  return JSON.parse(data.rows[0][data.columns[0]]) as Record<string, unknown>;
}

/** A whitespace/case variant of the same SQL: what a rebuild of the bundle may send. */
function sameQueryDifferentFormatting(sql: string): string {
  return `\n\t${sql.toUpperCase().replace(/\s+/g, "   ")}\n\t`;
}

test("normalizeAppSql collapses whitespace and unifies case, nothing else", () => {
  assert.equal(normalizeAppSql("  SELECT\n\t1   FROM t  ;\n"), "select 1 from t ;");
  assert.equal(normalizeAppSql("select 1\nFROM t  ;"), normalizeAppSql("SELECT 1 FROM t ;"));
  // Quoted literals stay significant: normalizing must not erase a disease/target.
  assert.notEqual(normalizeAppSql("where code = 'ad'"), normalizeAppSql("where code = 'pd'"));
});

test("two different dashboard queries can no longer receive the same snapshot payload", () => {
  const rows: AppQuerySnapshot[] = [
    { sql: "with selected as (select * from diseases where code = 'ad') select json_build_object('dashboard', 'ad');", data: { disease: "ad" } },
    { sql: "with selected as (select * from diseases where code = 'pd') select json_build_object('dashboard', 'pd');", data: { disease: "pd" } },
  ];

  const ad = matchAppSnapshot(rows, sameQueryDifferentFormatting(rows[0].sql));
  const pd = matchAppSnapshot(rows, sameQueryDifferentFormatting(rows[1].sql));
  assert.deepEqual(ad?.data, { disease: "ad" });
  assert.deepEqual(pd?.data, { disease: "pd" });
  // Each query got its own payload, not the first dashboard-shaped snapshot.
  assert.notDeepEqual(ad?.data, pd?.data);
  // An unrecorded disease is a miss: the old shape match would have served `ad`.
  assert.equal(matchAppSnapshot(rows, rows[1].sql.replace("'pd'", "'ftd'")), undefined);
  assert.equal(matchAppSnapshot(rows, ""), undefined);
});

test("a profile query is never served another target's captured profile", () => {
  const rows: AppQuerySnapshot[] = [
    { sql: "select * from target_profiles p join targets t on t.id = p.target_id where upper(t.gene_symbol) = upper('PSEN1');", data: { target: "PSEN1" } },
    { sql: "select * from target_profiles p join targets t on t.id = p.target_id where upper(t.gene_symbol) = upper('APP');", data: { target: "APP" } },
  ];

  assert.deepEqual(matchAppSnapshot(rows, rows[0].sql)?.data, { target: "PSEN1" });
  assert.deepEqual(matchAppSnapshot(rows, rows[1].sql)?.data, { target: "APP" });
  // Symbol containment must not serve PSEN1's payload to a SNCA query.
  assert.equal(matchAppSnapshot(rows, rows[0].sql.replaceAll("PSEN1", "SNCA")), undefined);
  // ...nor to a query that only mentions the symbol outside the profile filter.
  assert.equal(matchAppSnapshot(rows, "select * from target_profiles -- PSEN1\nselect * from targets where gene_symbol = 'SNCA';"), undefined);
});

test("captured Atlas/MJFF queries keep matching their recorded snapshots after normalization", () => {
  const atlas = loadRecorded("atlas");
  const mjff = loadRecorded("mjff");
  assert.equal(atlas.length, 3);
  assert.equal(mjff.length, 2);

  for (const [rows, label] of [[atlas, "atlas"], [mjff, "mjff"]] as const) {
    for (const [index, row] of rows.entries()) {
      const hit = matchAppSnapshot(rows, sameQueryDifferentFormatting(row.sql));
      assert.equal(hit, row, `${label} recorded[${index}] must match its own snapshot`);
    }
  }

  // The three Atlas snapshots stay distinct: dashboard vs PSEN1 vs APP.
  const dashboard = matchAppSnapshot(atlas, atlas[0].sql);
  const psen1 = matchAppSnapshot(atlas, atlas[1].sql);
  const app = matchAppSnapshot(atlas, atlas[2].sql);
  assert.notDeepEqual(dashboard?.data, psen1?.data);
  assert.notDeepEqual(psen1?.data, app?.data);
  assert.equal(recordedDocument(psen1 as AppQuerySnapshot).target && (recordedDocument(psen1 as AppQuerySnapshot).target as { gene_symbol: string }).gene_symbol, "PSEN1");
  assert.equal(recordedDocument(app as AppQuerySnapshot).target && (recordedDocument(app as AppQuerySnapshot).target as { gene_symbol: string }).gene_symbol, "APP");
});

test("recorded snapshots are not served to queries for another disease or target", () => {
  const atlas = loadRecorded("atlas");
  const mjff = loadRecorded("mjff");

  // Atlas dashboard: 'ad' is the only captured disease (recorded query text is documented).
  assert.match(atlas[0].sql, /lower\('ad'\)/);
  assert.equal(matchAppSnapshot(atlas, atlas[0].sql.replaceAll("'ad'", "'pd'")), undefined);
  assert.equal(matchAppSnapshot(atlas, atlas[0].sql.replaceAll("lower('ad')", "lower('ftd')")), undefined);

  // Atlas profile: PSEN1/APP captured, SNCA not.
  assert.match(atlas[1].sql, /upper\('PSEN1'\)/);
  assert.equal(matchAppSnapshot(atlas, atlas[1].sql.replaceAll("PSEN1", "SNCA")), undefined);

  // MJFF profile: TMEM175 captured, OGA (another listed target) not.
  assert.match(mjff[1].sql, /'TMEM175'/);
  assert.equal(matchAppSnapshot(mjff, mjff[1].sql.replaceAll("TMEM175", "OGA")), undefined);
});

test("an uncaptured query keeps the documented error state and no fabricated data", () => {
  const rows = loadRecorded("atlas");

  const captured = answerAppQuery(rows, rows[1].sql);
  assert.equal(captured.ok, true);
  if (captured.ok) assert.deepEqual(captured.data, rows[1].data);

  const uncaptured = answerAppQuery(rows, rows[1].sql.replaceAll("PSEN1", "SNCA"));
  assert.deepEqual(uncaptured, { ok: false, error: UNCAPTURED_QUERY_ERROR });
  assert.equal(UNCAPTURED_QUERY_ERROR, "query snapshot not captured");
  assert.equal(Object.hasOwn(uncaptured, "data"), false, "a miss must not carry any payload");
});

test("appPublicBase maps each AppId to its own static asset root", () => {
  assert.equal(appPublicBase("target-atlas"), "/bioagent-apps/atlas");
  assert.equal(appPublicBase("mjff"), "/bioagent-apps/mjff");
});

test("the message bridge replies to an unrecorded app.query with that same error", async () => {
  const rows = loadRecorded("mjff");
  const { cleanup, replies, dispatchFromFrame, tearDown } = await openBridgeHarness("mjff", rows);

  try {
    dispatchFromFrame({
      type: "phylo-app-request",
      requestId: "req-uncaptured",
      operation: "app.query",
      payload: { sql: rows[1].sql.replaceAll("TMEM175", "OGA") },
    });
    await waitFor(() => replies.length > 0);

    assert.equal(replies.length, 1);
    const reply = replies[0] as { type: string; requestId: string; ok: boolean; data?: unknown; error?: string; targetOrigin?: string };
    assert.equal(reply.type, "phylo-app-response");
    assert.equal(reply.requestId, "req-uncaptured");
    assert.equal(reply.ok, false);
    assert.equal(reply.error, "query snapshot not captured");
    assert.equal(reply.data, undefined);
    // Same-origin app path → concrete parent origin, not "*".
    assert.equal(reply.targetOrigin, "http://localhost");
  } finally {
    cleanup();
    tearDown();
  }
});

test("two registered bridges only the matching iframe source gets the reply; wrong source is ignored", async () => {
  const atlasRows = loadRecorded("atlas");
  const mjffRows = loadRecorded("mjff");
  const atlas = await openBridgeHarness("target-atlas", atlasRows);
  // Share the same parent window so both listeners sit on one message channel
  // (the production bug: every phylo-app-request reached every AppId listener).
  const mjff = await openBridgeHarness("mjff", mjffRows, atlas.dom);

  try {
    // Message from the Atlas iframe must be answered only by the Atlas bridge.
    atlas.dispatchFromFrame({
      type: "phylo-app-request",
      requestId: "req-atlas-only",
      operation: "app.query",
      payload: { sql: atlasRows[0].sql },
    });
    await waitFor(() => atlas.replies.length > 0);
    assert.equal(atlas.replies.length, 1);
    assert.equal(mjff.replies.length, 0, "MJFF must not answer Atlas iframe traffic");
    const atlasReply = atlas.replies[0] as { requestId: string; ok: boolean; data?: unknown };
    assert.equal(atlasReply.requestId, "req-atlas-only");
    assert.equal(atlasReply.ok, true);
    assert.deepEqual(atlasReply.data, atlasRows[0].data);

    // Message from the MJFF iframe must be answered only by the MJFF bridge.
    mjff.dispatchFromFrame({
      type: "phylo-app-request",
      requestId: "req-mjff-only",
      operation: "app.query",
      payload: { sql: mjffRows[0].sql },
    });
    await waitFor(() => mjff.replies.length > 0);
    assert.equal(mjff.replies.length, 1);
    assert.equal(atlas.replies.length, 1, "Atlas must not answer MJFF iframe traffic");
    const mjffReply = mjff.replies[0] as { requestId: string; ok: boolean; data?: unknown };
    assert.equal(mjffReply.requestId, "req-mjff-only");
    assert.equal(mjffReply.ok, true);
    assert.deepEqual(mjffReply.data, mjffRows[0].data);

    // A source that matches neither iframe is ignored by both bridges.
    const beforeAtlas = atlas.replies.length;
    const beforeMjff = mjff.replies.length;
    atlas.dispatchFromSource(atlas.dom.window, {
      type: "phylo-app-request",
      requestId: "req-wrong-source",
      operation: "app.query",
      payload: { sql: atlasRows[0].sql },
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(atlas.replies.length, beforeAtlas, "wrong source must not produce an Atlas reply");
    assert.equal(mjff.replies.length, beforeMjff, "wrong source must not produce an MJFF reply");
  } finally {
    atlas.cleanup();
    mjff.cleanup();
    atlas.tearDown();
    // mjff reused atlas.dom — only tear down once.
  }
});

test("app.getFileUrl uses the requesting app's base path, not a hardcoded Atlas fonts path", async () => {
  const mjff = await openBridgeHarness("mjff", loadRecorded("mjff"));
  try {
    mjff.dispatchFromFrame({
      type: "phylo-app-request",
      requestId: "req-font",
      operation: "app.getFileUrl",
      payload: { path: "/fonts/inter-400.woff2" },
    });
    await waitFor(() => mjff.replies.length > 0);
    const reply = mjff.replies[0] as { ok: boolean; data?: string };
    assert.equal(reply.ok, true);
    assert.equal(reply.data, "/bioagent-apps/mjff/fonts/inter-400.woff2");
    assert.equal(String(reply.data).includes("/bioagent-apps/atlas/"), false);
  } finally {
    mjff.cleanup();
    mjff.tearDown();
  }
});

type BridgeHarness = {
  dom: JSDOM;
  replies: Array<unknown & { targetOrigin?: string }>;
  cleanup: () => void;
  tearDown: () => void;
  dispatchFromFrame: (data: unknown) => void;
  dispatchFromSource: (source: MessageEventSource, data: unknown) => void;
};

/**
 * Mount a parent window + iframe, bind attachAppBridge to that iframe, and
 * capture postMessage replies (including targetOrigin) from the frame window.
 */
async function openBridgeHarness(
  appId: "target-atlas" | "mjff",
  rows: AppQuerySnapshot[],
  sharedDom?: JSDOM,
): Promise<BridgeHarness> {
  const dom =
    sharedDom ??
    new JSDOM("<!doctype html><html><body></body></html>", {
      url: "http://localhost/workbench/apps/target-atlas",
      pretendToBeVisual: true,
    });
  const globals = globalThis as unknown as Record<string, unknown>;
  const previousWindow = globals.window;
  const previousFetch = globalThis.fetch;
  const ownsGlobals = !sharedDom;

  if (ownsGlobals) {
    globals.window = dom.window;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(appPublicBase(appId))) {
        return { ok: true, json: async () => rows };
      }
      return { ok: true, json: async () => rows };
    }) as unknown as typeof fetch;
  } else {
    const prior = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes(appPublicBase(appId))) {
        return { ok: true, json: async () => rows };
      }
      return prior(input, init);
    }) as unknown as typeof fetch;
  }

  const iframe = dom.window.document.createElement("iframe");
  dom.window.document.body.appendChild(iframe);
  // jsdom may leave contentWindow unset until we assign a same-origin src.
  iframe.src = `http://localhost${appPublicBase(appId)}/index.html`;
  const frameWindow = iframe.contentWindow;
  assert.ok(frameWindow, "jsdom iframe must expose contentWindow for source filtering");

  const replies: Array<unknown & { targetOrigin?: string }> = [];
  Object.defineProperty(frameWindow, "postMessage", {
    value: (message: unknown, targetOrigin?: string) => {
      replies.push(Object.assign({}, message as object, { targetOrigin }));
    },
    configurable: true,
  });

  const cleanup = attachAppBridge(appId, {}, iframe);

  const dispatchFromSource = (source: MessageEventSource, data: unknown) => {
    const event = new dom.window.MessageEvent("message", { data });
    Object.defineProperty(event, "source", { value: source });
    dom.window.dispatchEvent(event);
  };

  return {
    dom,
    replies,
    cleanup,
    tearDown: () => {
      if (!ownsGlobals) return;
      globals.window = previousWindow;
      globalThis.fetch = previousFetch;
      dom.window.close();
    },
    dispatchFromFrame: (data: unknown) => dispatchFromSource(frameWindow as MessageEventSource, data),
    dispatchFromSource,
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("timed out waiting for the bridge reply");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
