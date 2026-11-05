import { assertScopedAccess, assertGrantValid, assertRevokeValid, canGrant, satisfies } from "./src/lib/organizations/rbac-contract";

console.log("canGrant(hacker, member) =>", canGrant("hacker" as any, "member"));
console.log("satisfies(hacker, member) =>", satisfies("hacker" as any, "member"));
const r1 = assertScopedAccess({ actor: { userId: "u1", orgId: "org-a", role: "hacker" as any }, resource: { kind: "file", orgId: "org-b", id: "f1" } });
console.log("跨组织 hacker 访问 => ok:", r1.ok);
const r2 = assertGrantValid({ granterUserId: "u1", granterRole: "hacker" as any, targetUserId: "u2", targetRole: "member", orgId: "org-a" });
console.log("hacker 授权 member => ok:", r2.ok);
const r3 = assertRevokeValid({ revokerUserId: "u1", revokerRole: "hacker" as any, targetUserId: "u2", revokedRole: "member", orgId: "org-a", reason: "x" });
console.log("hacker 撤销 member => ok:", r3.ok);
