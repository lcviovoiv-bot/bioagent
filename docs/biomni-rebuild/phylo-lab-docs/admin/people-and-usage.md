# Manage people and usage

> Manage organization roles, track team usage, and enforce transactional last-admin safety

- Update member roles, departments, and activation state from **Organization Settings**.
- **Last-admin guard**: the backend enforces in a serializable transaction that the last active admin cannot be removed or demoted.
- Every membership action is recorded in the organization audit log.
