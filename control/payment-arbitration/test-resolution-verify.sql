\set ON_ERROR_STOP on
DO $$ BEGIN
 IF NOT (SELECT completed FROM payment_arb.payment_history_barrier WHERE singleton=1) OR NOT EXISTS(SELECT 1 FROM payment_arb.payment_history_resolution WHERE resolution_id='resolution-race' AND disposition='confirmed_no_provider_credit') OR NOT EXISTS(SELECT 1 FROM payment_arb.payment_history_observation WHERE observation_id='barrier-observation' AND currency_raw IS NULL AND provider_transaction_id IS NULL) THEN RAISE EXCEPTION 'resolution_race_failed'; END IF;
END $$;
