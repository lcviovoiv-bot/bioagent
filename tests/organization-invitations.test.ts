import assert from "node:assert/strict";
import test from "node:test";
import {
  InvitationError,
  hashInvitationToken,
  maskPhone,
  parseInvitationCreate,
  parseInvitationStatus,
  parseInvitationToken,
} from "../src/lib/organizations/invitations";
import {
  ORGANIZATION_AUDIT_ACTIONS,
  sanitizeAuditDetail,
  writeOrganizationAuditEvent,
  type OrganizationAuditEventInput,
} from "../src/lib/organizations/scoped-audit";

function invitationError(fn: () => unknown) {
  assert.throws(fn, (error: unknown) => error instanceof InvitationError);
}

test("accepts 11-digit phones in common formatting and defaults the role", () => {
  assert.deepEqual(parseInvitationCreate({ inviteePhone: "13800000000" }), {
    inviteePhone: "13800000000",
    role: "member",
  });
  assert.deepEqual(parseInvitationCreate({ inviteePhone: "138-0000-0000", role: "owner" }), {
    inviteePhone: "13800000000",
    role: "owner",
  });
});

test("rejects invalid phones, unknown fields, and non-role values", () => {
  for (const bad of [
    {},
    { inviteePhone: "12345" },
    { inviteePhone: "23800000000" },
    { inviteePhone: 13800000000 },
    { inviteePhone: "13800000000", role: "admin" },
    { inviteePhone: "13800000000", email: "a@b.c" },
  ]) {
    invitationError(() => parseInvitationCreate(bad));
  }
});

test("accepts base64url tokens and rejects malformed or over-specified bodies", () => {
  const token = "a".repeat(43);
  assert.equal(parseInvitationToken({ token }), token);
  for (const bad of [{}, { token: "short" }, { token: `${"a".repeat(43)}!` }, { token, extra: 1 }, { token: 5 }]) {
    invitationError(() => parseInvitationToken(bad));
  }
});

test("defaults to pending and rejects unknown status filters", () => {
  assert.equal(parseInvitationStatus(null), "pending");
  assert.equal(parseInvitationStatus("all"), "all");
  assert.equal(parseInvitationStatus("accepted"), "accepted");
  invitationError(() => parseInvitationStatus("deleted"));
});

test("masks the middle of an 11-digit phone and hides anything else", () => {
  assert.equal(maskPhone("13800001234"), "138****1234");
  assert.equal(maskPhone("123"), "****");
});

test("hashes tokens deterministically without storing the plaintext", () => {
  const hash = hashInvitationToken("token-value");
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(hash, hashInvitationToken("token-value"));
  assert.notEqual(hash, hashInvitationToken("token-value2"));
});

test("audit whitelist covers invitation actions and keeps only invitation fields", () => {
  for (const action of [
    "organization.invitations.read",
    "organization.invitations.create",
    "organization.invitations.revoke",
    "organization.invitations.accept",
  ]) {
    assert.ok((ORGANIZATION_AUDIT_ACTIONS as readonly string[]).includes(action), action);
  }
  assert.deepEqual(
    sanitizeAuditDetail({ invitationId: "inv_abc", inviteRole: "owner", inviteePhone: "13800000000" }),
    { invitationId: "inv_abc", inviteRole: "owner" },
  );
});

test("rejects an invitation success event that omits the invitation identity", async () => {
  const event: OrganizationAuditEventInput = {
    organizationId: "org-1",
    eventKey: "event-1",
    actor: { kind: "user", id: "user-1", role: "org-admin" },
    action: "organization.invitations.create",
    resourceType: "organization",
    resourceId: "org-1",
    outcome: "success",
    requestId: "request-1",
    detail: {},
  };
  // Validation runs before any storage access, so an empty client is enough.
  const result = await writeOrganizationAuditEvent({} as never, event);
  assert.deepEqual(result, { ok: false, reason: "organization_audit_invalid_input" });
});
