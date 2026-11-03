import { test } from "node:test";
import assert from "node:assert/strict";
import { ADMIN_SECTIONS, REFERENCE_ADMIN_SECTION, adminPageCsv, findAdminSection } from "../src/lib/ops/biomni/admin-navigation";
import { BIOAGENT_ADMIN_CATALOG } from "../src/lib/ops/biomni/catalog";

test("admin navigation preserves 28 catalog routes plus reference and Atlas entries", () => {
  assert.equal(BIOAGENT_ADMIN_CATALOG.length, 28);
  assert.equal(ADMIN_SECTIONS.length, 30);
  assert.equal(new Set(ADMIN_SECTIONS.map((entry) => entry.href)).size, 30);
  assert.equal(new Set(ADMIN_SECTIONS.map((entry) => entry.id)).size, 30);
  for (const entry of BIOAGENT_ADMIN_CATALOG) {
    assert.equal(findAdminSection(entry.id)?.href, `/admin/${entry.id}`);
    assert.notEqual(entry.id, REFERENCE_ADMIN_SECTION.id);
  }
  assert.equal(ADMIN_SECTIONS.filter((entry) => entry.id === REFERENCE_ADMIN_SECTION.id).length, 1);
  assert.equal(findAdminSection("resources")?.href, "/admin/resources");
  assert.equal(findAdminSection("atlas-inventory")?.href, "/admin/atlas-inventory");
  assert.equal(findAdminSection("dashboard/legacy")?.href, "/admin/dashboard/legacy");
  assert.equal(findAdminSection("resources")?.href, "/admin/resources");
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
