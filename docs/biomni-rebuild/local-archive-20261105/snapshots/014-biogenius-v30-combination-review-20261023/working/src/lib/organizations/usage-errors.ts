// Shared policy error for the organization usage/reservation modules.
// Extracted (WB-03R2) so reservation-schema.ts can fail closed without a
// circular import back into usage.ts.
export class OrganizationPolicyError extends Error {
  constructor(public code: string) { super(code); }
}
