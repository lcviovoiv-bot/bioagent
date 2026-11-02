\set ON_ERROR_STOP on
BEGIN;
SELECT payment_arb.payment_import_history('barrier-observation','old-instance','orders','unknown-row','digest','evidence','wechat','live','merchant',NULL,'subject','100',NULL,'historical_reserved');
\! touch /tmp/import-locked
SELECT pg_sleep(1);
COMMIT;
