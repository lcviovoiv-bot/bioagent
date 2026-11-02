\set ON_ERROR_STOP on
BEGIN;
SELECT payment_arb.payment_import_existing_v2('payment:existing-v2','existing-a','same-digest','same-evidence');
SELECT pg_sleep(1);
COMMIT;
