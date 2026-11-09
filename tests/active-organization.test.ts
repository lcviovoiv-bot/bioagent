import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTIVE_ORGANIZATION_COOKIE,
  ACTIVE_ORGANIZATION_MAX_AGE_SECONDS,
  activeOrganizationCookieOptions,
  chooseActiveOrganization,
  normalizeOrganizationId,
  type OrganizationChoice,
} from "../src/lib/organizations/active-organization";

const ORGS: OrganizationChoice[] = [
  { id: "org_alpha", name: "Alpha Lab", role: "org-admin" },
  { id: "org_beta", name: "Beta Lab", role: "member" },
];

test("cookie names and lifetime are stable", () => {
  assert.equal(ACTIVE_ORGANIZATION_COOKIE, "bioagent_active_organization");
  assert.equal(ACTIVE_ORGANIZATION_MAX_AGE_SECONDS, 60 * 60 * 24 * 30);
});

test("only simple ids are accepted from the cookie", () => {
  assert.equal(normalizeOrganizationId("org_alpha"), "org_alpha");
  assert.equal(normalizeOrganizationId("  org_alpha  "), "org_alpha");
  assert.equal(normalizeOrganizationId("org alpha"), null);
  assert.equal(normalizeOrganizationId("org/alpha"), null);
  assert.equal(normalizeOrganizationId("a".repeat(65)), null);
  assert.equal(normalizeOrganizationId(""), null);
  assert.equal(normalizeOrganizationId(undefined), null);
  assert.equal(normalizeOrganizationId(42), null);
});

test("a valid cookie selects that organization", () => {
  assert.deepEqual(chooseActiveOrganization(ORGS, "org_beta"), ORGS[1]);
});

test("a stale or foreign cookie falls back to the first organization", () => {
  assert.deepEqual(chooseActiveOrganization(ORGS, "org_deleted"), ORGS[0]);
  assert.deepEqual(chooseActiveOrganization(ORGS, "not an id"), ORGS[0]);
  assert.deepEqual(chooseActiveOrganization(ORGS, undefined), ORGS[0]);
});

test("a user with no organizations gets null", () => {
  assert.equal(chooseActiveOrganization([], "org_alpha"), null);
});

test("cookie options are httpOnly and environment-aware", () => {
  const prod = activeOrganizationCookieOptions({ NODE_ENV: "production" });
  assert.equal(prod.httpOnly, true);
  assert.equal(prod.sameSite, "lax");
  assert.equal(prod.path, "/");
  assert.equal(prod.secure, true);
  assert.equal(prod.maxAge, ACTIVE_ORGANIZATION_MAX_AGE_SECONDS);

  const dev = activeOrganizationCookieOptions({ NODE_ENV: "development" });
  assert.equal(dev.secure, false);
});
