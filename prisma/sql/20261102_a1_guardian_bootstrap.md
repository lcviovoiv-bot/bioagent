# Guardian bootstrap binding (candidate)

Apply the accompanying SQL only through an explicitly reviewed database migration. Runtime code checks exact table/trigger readiness and never creates or repairs tables automatically.

The first authenticated bootstrap claims the current dispatch and records guardian/storage generations in the same run writer transaction. A duplicate exact generation reconciles without a second start or executable projection. Already-claimed grants without their original binding cannot bootstrap. Storage generations cannot be reused across dispatches. Changes, deletion, and replacement are rejected by triggers.

A projection contains only the frozen approval, execution policy, public identity, caps and lease. It does not expose the service credential or worker lease token. The authenticated guardian independently verifies the actual request against approved plan/budget digests. A bootstrap record is not proof of an external effect, cleanup, model usage or settlement. Effect admission and independent cleanup/usage verification are separate requirements.

This candidate does not migrate production data, activate A1, or provide a restart/takeover path for unknown executions.
