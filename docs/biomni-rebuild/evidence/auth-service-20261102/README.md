# Auth service boundary candidate — 2026-11-02

Base main: dcb3d65949c0f382ced0c4782e251076d39a4155.

Implemented: migrations no longer seed demo users; explicit development-only dual opt-in seed; both historical demo phones blocked by default including restored sessions; reserved signup/reset blocked. Go register/reset require trusted service credential before DB, Next adds it only after OTP checks, missing Next configuration does not consume OTP. Pairing/rollback notes in control README.

Verified locally: 13/13 Next proxy tests using an owned real SQLite database and synthetic localhost Go transport; 1/1 independent header test; two pure Go HTTP service-gate tests; demo policy tests; scoped ESLint. Reviewer auth_service_review found Headers/Record mismatch and signup fixture headers, both fixed; final read-only review found no issue preventing a draft. Review did not execute tests.

Initial proxy run failed before cases because Windows Prisma engine could not initialize a missing SQLite file. Independent minimal/full-schema probes proved P1003; creating an empty owned DB fixed it. Second run exposed captured/relative DB URL mismatch. Absolute owned DSN and imports after DB setup fixed this. All three original logs are preserved; final log is auth-proxy-tests-isolated.log. No weakened assertions.

NOT accepted: real Go/PostgreSQL migration, restored-session and reset/session-revocation integration; full typecheck/build; production OTP/merchant/provider/A1. Tianhe demo-only attempts 7282061 and 7282288 ended NODE_FAIL before any test events; their PG cleanup remains unknown. This combined candidate has not run on real PostgreSQL. No production migration or switch.

Follow-up: exact head 01610de38c5edb0a995da960a9799696c54d1964 passed GitHub biomni-integration run 41379899882, including its full `tsc --noEmit` step. This supersedes the typecheck gap above, but not the production build or Go/PostgreSQL gaps. The original workflow did not execute the two new auth suites; they are now explicitly added. The identical CI command passed locally with 14 tests, zero failures/skips (`auth-ci-command.log`), still using real owned SQLite and synthetic localhost Go transport. The updated head must obtain its own CI result.
