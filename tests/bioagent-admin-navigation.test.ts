import { test } from "node:test";
import assert from "node:assert/strict";
import { ADMIN_SECTIONS, adminPageCsv, findAdminSection } from "../src/lib/ops/biomni/admin-navigation";

test("admin navigation preserves all 28 unique reference route identities", () => {
  assert.equal(ADMIN_SECTIONS.length, 28);
  assert.equal(new Set(ADMIN_SECTIONS.map((entry) => entry.href)).size, 28);
  assert.equal(findAdminSection("dashboard/legacy")?.href, "/admin/dashboard/legacy");
  assert.equal(findAdminSection("../users"), undefined);
});

test("admin page export escapes CSV fields and neutralizes spreadsheet formulas", () => {
  const columns = [{ key: "value", label: "值" }];
  const result = adminPageCsv(columns, [{ value: '=HYPERLINK("https://invalid")' }, { value: "\t+1" }, { value: "a,b\nc" }, { value: null }]);
  assert.ok(result.startsWith('\uFEFF"值"\r\n'));
  assert.ok(result.includes('"\'=HYPERLINK(""https://invalid"")"'));
  assert.ok(result.includes('"\'\t+1"'));
  assert.ok(result.includes('"a,b\nc"'));
  assert.ok(result.endsWith('""'));
});
