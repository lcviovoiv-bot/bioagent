import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { CookieConsent } from "../src/components/consent/cookie-consent";
import {
  CONSENT_VERSION,
  allowsAnalytics,
  makeConsent,
  parseConsent,
  readConsent,
  serializeConsent,
} from "../src/lib/consent/view";

/**
 * The banner is the only place these four controls exist, and the parity
 * manifest reports a control as missing when its accessible name changes. So the
 * labels are asserted here as literals: renaming "Accept All" to something nicer
 * is a product decision, not a copy-editing one, and this test is where that
 * decision has to be made visible.
 *
 * Reference names come from the captured upstream pricing page:
 * `button | Accept All`, `button | Decline`, `button | Cookie Settings`,
 * `button | Close`.
 */
const REFERENCE_LABELS = ["Accept All", "Decline", "Cookie Settings", "Close"] as const;

test("the banner renders exactly the four reference control names", () => {
  const html = renderToStaticMarkup(<CookieConsent initial={null} locale="en" />);
  for (const label of REFERENCE_LABELS) {
    assert.ok(html.includes(label), `缺少控件名：${label}`);
  }
  // Accept All must be the accessible name of a button, not just body copy.
  assert.match(html, /<button[^>]*>Accept All<\/button>/);
  assert.match(html, /<button[^>]*>Decline<\/button>/);
  assert.match(html, /aria-label="Close"/);
});

test("the Chinese banner does not pretend to be the English one", () => {
  const html = renderToStaticMarkup(<CookieConsent initial={null} locale="zh" />);
  assert.ok(html.includes("接受全部"));
  assert.ok(html.includes("拒绝"));
  assert.ok(!html.includes("Accept All"));
});

test("a visitor who already decided sees nothing", () => {
  const decided = makeConsent("declined", false);
  const html = renderToStaticMarkup(<CookieConsent initial={decided} locale="en" />);
  assert.equal(html, "");
});

test("declining clears the optional category even when the toggle was on", () => {
  const record = makeConsent("declined", true);
  assert.equal(record.analytics, false);
  assert.equal(record.choice, "declined");
  assert.equal(allowsAnalytics(record), false);
});

test("accepting grants every optional category, a custom answer keeps the toggles", () => {
  assert.equal(makeConsent("accepted", false).analytics, true);
  assert.equal(makeConsent("custom", false).analytics, false);
  assert.equal(makeConsent("custom", true).analytics, true);
  assert.equal(allowsAnalytics(makeConsent("custom", false)), false);
});

test("an unreadable, old or self-contradictory record is not consent", () => {
  assert.equal(parseConsent(null), null);
  assert.equal(parseConsent(""), null);
  assert.equal(parseConsent("{"), null);
  assert.equal(parseConsent("[]"), null);
  assert.equal(parseConsent(JSON.stringify({ version: CONSENT_VERSION - 1, choice: "accepted", analytics: true, decidedAt: new Date().toISOString() })), null);
  assert.equal(parseConsent(JSON.stringify({ version: CONSENT_VERSION, choice: "accepted", analytics: true, decidedAt: "not a date" })), null);
  assert.equal(parseConsent(JSON.stringify({ version: CONSENT_VERSION, choice: "declined", analytics: true, decidedAt: new Date().toISOString() })), null);
});

test("a valid record round-trips", () => {
  const record = makeConsent("custom", true, new Date("2026-11-13T00:00:00Z"));
  const parsed = parseConsent(serializeConsent(record));
  assert.deepEqual(parsed, record);
});

test("storage failures read as undecided instead of throwing", () => {
  const throwing = {
    getItem() {
      throw new Error("private mode");
    },
  };
  assert.equal(readConsent(throwing as unknown as Storage), null);
  assert.equal(readConsent(null), null);
});
