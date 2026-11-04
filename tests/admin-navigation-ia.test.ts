import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ADMIN_HOME,
  ADMIN_NAV_GROUPS,
  ADMIN_NAV_ITEMS,
  ADMIN_SUPERSEDED,
  findAdminNavItem,
  searchAdminNav,
} from "../src/lib/admin/navigation";
import { ADMIN_SECTIONS } from "../src/lib/ops/biomni/admin-navigation";

/**
 * 这两个测试钉住“只有一个后台”的信息架构。
 *
 * 重建前同一个能力在 /admin 和 /ops 各有一个入口（用户/客户、队列/任务、
 * 账本/流水、统计/会话），运营需要在两套外壳之间跳转。这里保证：
 *   - 导航只有一份，路由全部在 /admin 下；
 *   - 每个运营模块只出现一次；
 *   - 被替代的旧 section 仍可通过路由访问，但不会回到导航里。
 */

test("unified admin nav is single-entry and admin-scoped", () => {
  assert.ok(ADMIN_NAV_GROUPS.length >= 5);
  assert.equal(ADMIN_NAV_GROUPS.flatMap((group) => group.items).length, ADMIN_NAV_ITEMS.length);

  const hrefs = ADMIN_NAV_ITEMS.map((item) => item.href);
  const ids = ADMIN_NAV_ITEMS.map((item) => item.id);
  assert.equal(new Set(hrefs).size, hrefs.length, "duplicate href in admin nav");
  assert.equal(new Set(ids).size, ids.length, "duplicate id in admin nav");
  for (const item of ADMIN_NAV_ITEMS) {
    assert.ok(item.href.startsWith("/admin/"), `${item.id} must live under /admin`);
    assert.ok(item.label.length > 0);
    assert.ok(item.description.length > 0);
    assert.ok(ADMIN_NAV_GROUPS.some((group) => group.id === item.group && group.items.includes(item)));
  }
  assert.equal(ADMIN_HOME, "/admin/dashboard");

  // 运营模块各一个入口，不再出现在第二套后台里。
  for (const id of ["customers", "conversations", "jobs", "invoices", "ledgers", "feedback", "reviews"]) {
    assert.equal(ADMIN_NAV_ITEMS.filter((item) => item.id === id).length, 1, `${id} must appear exactly once`);
  }

  // 被更完整页面取代的旧入口不进导航。
  for (const id of Object.keys(ADMIN_SUPERSEDED)) {
    assert.equal(ADMIN_NAV_ITEMS.some((item) => item.id === id), false, `${id} is superseded`);
  }
});

test("every connected console section is in the nav or explicitly superseded", () => {
  const navIds = new Set(ADMIN_NAV_ITEMS.map((item) => item.id));
  for (const section of ADMIN_SECTIONS) {
    const present = navIds.has(section.id) || section.id in ADMIN_SUPERSEDED;
    assert.ok(present, `ADMIN_SECTIONS entry ${section.id} is unreachable from the unified nav`);
  }
});

test("navigation lookup and search follow the unified model", () => {
  assert.equal(findAdminNavItem("/admin")?.id, "dashboard");
  assert.equal(findAdminNavItem("/admin/customers/abc")?.id, "customers");
  assert.equal(findAdminNavItem("/admin/conversations/abc")?.id, "conversations");
  assert.equal(findAdminNavItem("/admin/not-a-section"), undefined);

  assert.equal(searchAdminNav("发票")[0]?.id, "invoices");
  assert.equal(searchAdminNav("credits")[0]?.id, "ledgers");
  assert.equal(searchAdminNav("客户管理")[0]?.id, "customers");
  assert.deepEqual(searchAdminNav("no-such-module"), []);
});
