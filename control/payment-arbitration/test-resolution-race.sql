\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE fixture_reviewer;
SELECT payment_arb.payment_resolve_history('resolution-race','observation','barrier-observation','','confirmed_no_provider_credit','reviewed-evidence','reviewed-digest');
\! touch /tmp/resolution-locked
SELECT pg_sleep(1);
COMMIT;
