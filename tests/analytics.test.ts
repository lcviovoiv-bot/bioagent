import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readAnalyticsConfig,
  recordAnalyticsEvent,
  sanitizeAnalyticsProps,
} from "../src/lib/runtime/analytics";

test("analytics follows the captured Biomni config (on) by default", () => {
  assert.deepEqual(readAnalyticsConfig({}), { enabled: true, rawTokenUsage: false });
  assert.equal(readAnalyticsConfig({ PRODUCT_ANALYTICS: "off" }).enabled, false);
  assert.equal(readAnalyticsConfig({ PRODUCT_ANALYTICS: "maybe" }).enabled, true);
});

test("the Biomni flag names switch the bus on, plain names win", () => {
  assert.equal(readAnalyticsConfig({ NEXT_PUBLIC_ENABLE_PRODUCT_ANALYTICS: "true" }).enabled, true);
  assert.equal(readAnalyticsConfig({ PRODUCT_ANALYTICS: "on" }).enabled, true);
  assert.equal(
    readAnalyticsConfig({ NEXT_PUBLIC_ENABLE_PRODUCT_ANALYTICS: "false", PRODUCT_ANALYTICS: "1" }).enabled,
    true,
  );
  assert.equal(readAnalyticsConfig({ DEV_RAW_TOKEN_USAGE: "yes" }).rawTokenUsage, true);
});

test("nothing is recorded when the bus is explicitly off", () => {
  // The default now follows upstream (on); an explicit falsy flag still silences it.
  assert.equal(recordAnalyticsEvent({ name: "x" }, { PRODUCT_ANALYTICS: "0" }), false);
  assert.equal(recordAnalyticsEvent({ name: "x" }, { NEXT_PUBLIC_ENABLE_PRODUCT_ANALYTICS: "false" }), false);
});

test("a recorded event is one JSON line with sanitized props", () => {
  const lines: string[] = [];
  const original = console.info;
  console.info = (line: string) => void lines.push(String(line));
  try {
    const ok = recordAnalyticsEvent(
      {
        name: "maintenance.write_blocked",
        props: {
          route: "uploads.init",
          apiToken: "should-not-appear",
          cookie: "session=abc",
          count: 2,
          nested: { a: 1 } as unknown as string,
          long: "x".repeat(300),
        },
      },
      { PRODUCT_ANALYTICS: "true" },
    );
    assert.equal(ok, true);
  } finally {
    console.info = original;
  }
  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0]);
  assert.equal(parsed.kind, "analytics");
  assert.equal(parsed.name, "maintenance.write_blocked");
  assert.equal(parsed.props.route, "uploads.init");
  assert.equal(parsed.props.count, 2);
  assert.equal("apiToken" in parsed.props, false);
  assert.equal("cookie" in parsed.props, false);
  assert.equal("nested" in parsed.props, false);
  assert.ok(parsed.props.long.length <= 201);
  assert.ok(typeof parsed.at === "string" && !Number.isNaN(Date.parse(parsed.at)));
});

test("events with a bad name are dropped", () => {
  assert.equal(recordAnalyticsEvent({ name: "has space" }, { PRODUCT_ANALYTICS: "1" }), false);
  assert.equal(recordAnalyticsEvent({ name: "" }, { PRODUCT_ANALYTICS: "1" }), false);
});

test("prop sanitizing keeps scalars, drops sensitive keys and caps size", () => {
  const props = sanitizeAnalyticsProps({
    ok: true,
    n: 3,
    nan: Number.NaN,
    blank: "   ",
    private_key: "x",
    Authorization: "Bearer y",
    "": "empty-key",
  });
  assert.deepEqual(props, { ok: true, n: 3 });
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${i}`, i]));
  assert.ok(Object.keys(sanitizeAnalyticsProps(many)).length <= 20);
});
