import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WindowPanel, amount, buildPageCsv, display, formatMetricValue, isConsoleData } from "../src/components/admin/admin-console";
import type { ConsoleColumn, ConsoleWindow } from "../src/lib/ops/biomni/console-types";

const UTC_RANGE: ConsoleWindow = {
  kind: "utc-day-range",
  days: 7,
  label: "近 7 个 UTC 自然日（含今日）",
  timezone: "UTC",
  definition: "趋势按 Job.createdAt 落在 [UTC 当日 00:00, +1 天) 内计数；卡片为全量累计。",
};

describe("AdminConsole window rendering", () => {
  it("renders the time range, timezone and definition from the returned window", () => {
    const html = renderToStaticMarkup(<WindowPanel window={UTC_RANGE} />);
    assert.ok(html.includes("统计口径"));
    assert.ok(html.includes("时间区间"));
    assert.ok(html.includes("时区"));
    assert.ok(html.includes("口径定义"));
    assert.ok(html.includes("近 7 个 UTC 自然日（含今日）"));
    assert.ok(html.includes("UTC"));
    assert.ok(html.includes("趋势按 Job.createdAt 落在 [UTC 当日 00:00, +1 天) 内计数"));
  });

  it("shows unknown instead of defaulting to a daily window when the response lacks one", () => {
    const html = renderToStaticMarkup(<WindowPanel window={undefined} />);
    assert.ok(html.includes("未知"));
    assert.ok(html.includes("不默认按日窗口展示"));
    assert.equal(html.includes("近 7 个 UTC 自然日"), false, "must not invent a daily window");
  });
});

describe("AdminConsole null semantics", () => {
  it("labels a null daily limit as unset, not an infinite wallet", () => {
    assert.equal(display(null, "money", "dailyLimitFen"), "未设日上限");
    assert.notEqual(display(null, "money", "dailyLimitFen"), "无限钱包");
    assert.equal(display(7500, "money", "dailyLimitFen"), amount(7500));
  });

  it("keeps known-zero money distinct from unavailable-null metrics", () => {
    assert.equal(formatMetricValue(null), "—");
    const zero = formatMetricValue(0, "money");
    assert.notEqual(zero, formatMetricValue(null), "a known zero must not collapse into the null placeholder");
    assert.ok(zero.includes("0.00"));
  });

  it("renders generic null cells as an em dash while zero stays a number", () => {
    assert.equal(display(null, "money"), "—");
    assert.ok(display(0, "money").includes("0.00"));
  });
});

describe("AdminConsole integer fen / yuan display", () => {
  it("formats integer fen as yuan for money cells", () => {
    assert.ok(amount(500).includes("5.00"));
    assert.ok(amount(12345).includes("123.45"));
    assert.ok(display(500, "money").includes("5.00"));
  });

  it("leaves non-money numbers as plain integers", () => {
    assert.equal(display(1200, "number"), "1,200");
  });
});

describe("AdminConsole CSV semantics", () => {
  const columns: ConsoleColumn[] = [
    { key: "organization", label: "组织" },
    { key: "dailyLimitFen", label: "日额度（元）", format: "money" },
    { key: "dailyLimitScope", label: "日额度语义" },
  ];

  it("carries the counting scope and converts money to yuan without leaking unlisted fields", () => {
    const rows = [
      { organization: "Acme", dailyLimitFen: 500, dailyLimitScope: "已设日额度上限", uri: "private://secret/path" },
      { organization: "Beta", dailyLimitFen: null, dailyLimitScope: "未设日额度上限（≠无限钱包）" },
    ];
    const csv = buildPageCsv(columns, rows, UTC_RANGE, { source: "OrganizationEntitlement", generatedAt: "2026-10-23T12:34:56Z", total: 2 });
    assert.ok(csv.startsWith("\uFEFF"));
    assert.ok(csv.includes("统计口径"));
    assert.ok(csv.includes("近 7 个 UTC 自然日（含今日）"));
    assert.ok(csv.includes("UTC"));
    assert.ok(csv.includes("口径定义"));
    assert.ok(csv.includes("数据来源"));
    assert.ok(csv.includes("记录总数"));
    assert.ok(csv.includes('"5.00"'), "500 fen must be exported as 5.00 yuan to match the header");
    assert.ok(csv.includes("未设日额度上限（≠无限钱包）"), "null scope label must survive");
    assert.equal(csv.includes("private://secret/path"), false, "unlisted row keys must not leak into the export");
    assert.equal(csv.includes("0.00"), false, "a null allowance must not become zero in the money column");
  });

  it("neutralizes spreadsheet formulas in exported cells", () => {
    const csv = buildPageCsv([{ key: "name", label: "名称" }], [{ name: '=HYPERLINK("https://invalid")' }], undefined);
    assert.ok(csv.includes(`"'=HYPERLINK(""https://invalid"")"`));
  });
});

describe("AdminConsole response shape guard", () => {
  const valid = {
    section: "users", title: "Users", description: "", availability: "available", source: "db", generatedAt: "2026-10-23T12:00:00Z",
    window: UTC_RANGE, columns: [{ key: "id", label: "ID" }], rows: [], total: 0, take: 25, skip: 0, metrics: [],
  };

  it("accepts a well-formed console body", () => {
    assert.equal(isConsoleData(valid), true);
  });

  it("rejects error envelopes, malformed windows and non-list bodies", () => {
    assert.equal(isConsoleData({ error: "admin_console_unavailable" }), false, "error envelope must not render as a list");
    assert.equal(isConsoleData(null), false);
    assert.equal(isConsoleData("not-an-object"), false);
    assert.equal(isConsoleData({ ...valid, window: { kind: "weekly", label: "", definition: "" } }), false, "unknown window kind must fail closed");
    assert.equal(isConsoleData({ ...valid, window: { kind: "utc-day-range", label: 42, definition: "" } }), false, "non-string window label must fail closed");
    assert.equal(isConsoleData({ ...valid, columns: {}, rows: [], metrics: [] }), false, "non-array columns must fail closed");
    assert.equal(isConsoleData({ ...valid, availability: "bogus" }), false, "unknown availability must fail closed");
    assert.equal(isConsoleData({ ...valid, window: undefined }), true, "an absent window is tolerated and rendered as unknown");
  });

  it("rejects null/primitive/bad-key elements inside columns, rows and metrics", () => {
    // Columns: null / primitive / missing key / bad format must fail closed.
    assert.equal(isConsoleData({ ...valid, columns: [null] }), false, "null column element must fail closed");
    assert.equal(isConsoleData({ ...valid, columns: ["id"] }), false, "primitive column element must fail closed");
    assert.equal(isConsoleData({ ...valid, columns: [{ label: "ID" }] }), false, "column without a key must fail closed");
    assert.equal(isConsoleData({ ...valid, columns: [{ key: "", label: "ID" }] }), false, "empty column key must fail closed");
    assert.equal(isConsoleData({ ...valid, columns: [{ key: "id", label: "ID", format: "bogus" }] }), false, "unknown column format must fail closed");
    // Rows: each element must be an object (renderer does row[column.key]).
    assert.equal(isConsoleData({ ...valid, rows: [null] }), false, "null row element must fail closed");
    assert.equal(isConsoleData({ ...valid, rows: ["not-a-row"] }), false, "primitive row element must fail closed");
    // Metrics: null / primitive / bad value / bad format must fail closed.
    assert.equal(isConsoleData({ ...valid, metrics: [null] }), false, "null metric element must fail closed");
    assert.equal(isConsoleData({ ...valid, metrics: [42] }), false, "primitive metric element must fail closed");
    assert.equal(isConsoleData({ ...valid, metrics: [{ label: "jobs", value: "many" }] }), false, "non-numeric metric value must fail closed");
    assert.equal(isConsoleData({ ...valid, metrics: [{ label: "jobs", value: 3, format: "text" }] }), false, "unknown metric format must fail closed");
    // A metric with a null value remains legal (unknown vs known-zero).
    assert.equal(isConsoleData({ ...valid, metrics: [{ label: "jobs", value: null }] }), true, "null metric value must stay legal");
  });

  it("rejects non-finite and malformed total/take/skip counters", () => {
    assert.equal(isConsoleData({ ...valid, total: {} }), false, "object total must fail closed");
    assert.equal(isConsoleData({ ...valid, total: "3" }), false, "string total must fail closed");
    assert.equal(isConsoleData({ ...valid, total: NaN }), false, "NaN total must fail closed");
    assert.equal(isConsoleData({ ...valid, total: Infinity }), false, "infinite total must fail closed");
    assert.equal(isConsoleData({ ...valid, total: -1 }), false, "negative total must fail closed");
    assert.equal(isConsoleData({ ...valid, total: 2.5 }), false, "fractional total must fail closed");
    assert.equal(isConsoleData({ ...valid, take: -1 }), false, "negative take must fail closed");
    assert.equal(isConsoleData({ ...valid, skip: NaN }), false, "NaN skip must fail closed");
  });

  it("rejects malformed text fields the renderer prints verbatim", () => {
    assert.equal(isConsoleData({ ...valid, notice: {} }), false, "object notice must fail closed (React child)");
    assert.equal(isConsoleData({ ...valid, notice: ["x"] }), false, "array notice must fail closed");
    assert.equal(isConsoleData({ ...valid, notice: "fine" }), true, "string notice stays legal");
    assert.equal(isConsoleData({ ...valid, notice: undefined }), true, "absent notice stays legal");
    assert.equal(isConsoleData({ ...valid, source: 42 }), false, "non-string source must fail closed");
    assert.equal(isConsoleData({ ...valid, generatedAt: {} }), false, "non-string generatedAt must fail closed");
    assert.equal(isConsoleData({ ...valid, description: null }), false, "non-string description must fail closed");
  });

  it("rejects malformed trend series entries and non-finite metric values", () => {
    assert.equal(isConsoleData({ ...valid, series: [null] }), false, "null series entry must fail closed");
    assert.equal(isConsoleData({ ...valid, series: [{ label: "a", value: "x" }] }), false, "non-numeric series value must fail closed");
    assert.equal(isConsoleData({ ...valid, series: [{ label: "a", value: Infinity }] }), false, "infinite series value must fail closed");
    assert.equal(isConsoleData({ ...valid, series: [{ label: 3, value: 1 }] }), false, "non-string series label must fail closed");
    assert.equal(isConsoleData({ ...valid, series: [{ label: "a", value: 1 }] }), true, "well-formed series stays legal");
    assert.equal(isConsoleData({ ...valid, series: {} }), false, "non-array series must fail closed");
    assert.equal(isConsoleData({ ...valid, metrics: [{ label: "jobs", value: NaN }] }), false, "NaN metric value must fail closed");
    assert.equal(isConsoleData({ ...valid, metrics: [{ label: "jobs", value: Infinity }] }), false, "infinite metric value must fail closed");
  });
});
