import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  cookiesFor,
  isAuthRedirect,
  normPath,
  normalizeActions,
  parseCookieJar,
} from "../scripts/parity-runtime/lib/plan.mjs";

/**
 * Coverage-plan guard.
 *
 * The capture plan decides what counts as "measured". Two mistakes there are
 * silent and both inflate or fabricate results:
 *
 *  1. A capture that lands on /login being read as "the page was captured and
 *     the control is absent" — that turns "we were not allowed in" into a
 *     product gap.
 *  2. A planned interaction (a tab, a panel) that never happened being read as
 *     the state it asked for — the controls of one state get scored against
 *     another state's slug.
 *
 * So the redirect rule and the action parser are tested here, plus the plan
 * file's internal consistency: every slug it claims to cover must exist in the
 * capture index, and no slug may be both planned and excluded.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const PLAN = join(ROOT, "scripts", "parity-runtime", "plan.authed.json");
const INDEX = join(ROOT, "_ui_capture", "pages", "index.json");

describe("parity runtime plan: redirects", () => {
  it("treats trailing slashes as the same route", () => {
    assert.equal(normPath("/pricing/"), "/pricing");
    assert.equal(normPath(""), "/");
    assert.equal(normPath("/"), "/");
  });

  it("recognises a login gate as not-the-page", () => {
    assert.equal(isAuthRedirect("/settings", "/login"), true);
    assert.equal(isAuthRedirect("/pipelines", "/login?next=/pipelines", "https://x.test/login?next=/pipelines"), true);
    assert.equal(isAuthRedirect("/settings", "/register"), true);
    assert.equal(isAuthRedirect("/projects/new", "/auth/sign-in"), true);
  });

  it("keeps ordinary redirects labelled as redirects, not as a gate", () => {
    assert.equal(isAuthRedirect("/old", "/pricing"), false);
    assert.equal(isAuthRedirect("/pricing", "/pricing/"), false);
  });
});

describe("parity runtime plan: session cookies", () => {
  const netscape = [
    "# Netscape HTTP Cookie File",
    ".bioagent.cloud\tTRUE\t/\tTRUE\t0\tbioagent.locale\ten",
    "bioagent.cloud\tFALSE\t/\tFALSE\t0\tsession\tabc123",
    "evil.test\tFALSE\t/\tFALSE\t0\tstolen\tnope",
  ].join("\n");

  it("reads a Netscape cookie jar and skips the header", () => {
    const jar = parseCookieJar(netscape);
    assert.equal(jar.length, 3);
    assert.deepEqual(
      jar.map((c) => c.name),
      ["bioagent.locale", "session", "stolen"],
    );
    assert.equal(jar[2].value, "nope");
  });

  it("reads a JSON export", () => {
    const jar = parseCookieJar(JSON.stringify([{ name: "a", value: "1", domain: ".bioagent.cloud" }]));
    assert.equal(jar.length, 1);
    assert.equal(jar[0].path, "/");
  });

  it("returns nothing for garbage instead of throwing", () => {
    assert.deepEqual(parseCookieJar(""), []);
    assert.deepEqual(parseCookieJar("{not json"), []);
    assert.deepEqual(parseCookieJar('{"cookies": 3}'), []);
  });

  it("scopes a domain cookie to that domain and its subdomains only", () => {
    const jar = parseCookieJar(netscape);
    const forCloud = cookiesFor(jar, "https://bioagent.cloud").map((c) => c.name);
    assert.deepEqual(forCloud, ["bioagent.locale", "session"]);
    const forSub = cookiesFor(jar, "https://app.bioagent.cloud").map((c) => c.name);
    // Host-only cookies (bioagent.cloud, no leading dot) must not leak downward.
    assert.deepEqual(forSub, ["bioagent.locale"]);
    assert.deepEqual(cookiesFor(jar, "https://bioagent.cloud.evil.test"), []);
  });
});

describe("parity runtime plan: interactions", () => {
  it("keeps clickable steps and defaults the settle time", () => {
    const steps = normalizeActions({ actions: [{ click: "[role=\"tablist\"] button:last-of-type" }, { clickText: "Next" }] });
    assert.equal(steps.length, 2);
    assert.equal(steps[0].waitMs, 600);
    assert.equal(steps[1].clickText, "Next");
  });

  it("drops steps that would click nothing", () => {
    assert.deepEqual(normalizeActions({ actions: [{}, { waitMs: 900 }, null, "click"] }), []);
    assert.deepEqual(normalizeActions({}), []);
    assert.deepEqual(normalizeActions(null), []);
  });
});

describe("parity runtime plan: the committed plan", () => {
  const plan = JSON.parse(readFileSync(PLAN, "utf8").replace(/^\uFEFF/, ""));
  const index = JSON.parse(readFileSync(INDEX, "utf8").replace(/^\uFEFF/, ""));
  const known = new Set((index.pages || []).map((p: { slug: string }) => p.slug));

  it("only plans slugs the capture index knows", () => {
    const unknown = (plan.pages || []).map((p: { slug: string }) => p.slug).filter((slug: string) => !known.has(slug));
    assert.deepEqual(unknown, [], "a typo here would be recorded as 'session required' forever");
  });

  it("never plans and excludes the same slug", () => {
    const planned = new Set((plan.pages || []).map((p: { slug: string }) => p.slug));
    const overlap = (plan.excluded || []).flatMap((e: { slugs: string[] }) => e.slugs).filter((s: string) => planned.has(s));
    assert.deepEqual(overlap, []);
  });

  it("gives every exclusion a machine id and a human reason", () => {
    for (const entry of plan.excluded || []) {
      assert.ok(entry.id, "exclusion without id");
      assert.ok(entry.label && entry.label.length > 10, "exclusion " + entry.id + " needs a readable label");
      assert.ok(entry.reason && entry.reason.length > 40, "exclusion " + entry.id + " needs a real reason");
      assert.ok(Number.isInteger(entry.controls) && entry.controls > 0, "exclusion " + entry.id + " needs a row count");
    }
  });

  it("keeps the plan runnable without a committed credential", () => {
    // The session is passed with --cookie-jar; a plan that embedded a cookie or
    // a password would put a credential in git.
    const text = readFileSync(PLAN, "utf8");
    assert.equal(/"(session|cookie)"\s*:\s*"[^"]{8,}"/.test(text), false);
    assert.equal(plan.requiresSession, true);
  });

  it("ships the plan file it documents", () => {
    assert.equal(existsSync(PLAN), true);
  });
});
