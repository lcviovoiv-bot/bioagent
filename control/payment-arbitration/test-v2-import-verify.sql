\set ON_ERROR_STOP on
DO $$ BEGIN
 IF (SELECT count(*) FROM payment_arb.payment_history_observation WHERE source_table='payment_receipts_v2' AND source_record_id='payment:existing-v2')<>1 OR
    (SELECT count(*) FROM payment_arb.payment_provider_registry WHERE registry_id='payment:existing-v2' AND original_ledger_id='ledger-existing-v2' AND state='v2_credited')<>1 OR
    (SELECT count(*) FROM public.wallet_ledger WHERE id='ledger-existing-v2')<>1
 THEN RAISE EXCEPTION 'v2_import_race_failed'; END IF;
END $$;
