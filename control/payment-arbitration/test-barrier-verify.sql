\set ON_ERROR_STOP on
DO $$ BEGIN
 IF (SELECT completed FROM payment_arb.payment_history_barrier WHERE singleton=1) OR NOT EXISTS(SELECT 1 FROM payment_arb.payment_history_observation WHERE observation_id='barrier-observation' AND provider_transaction_id IS NULL) THEN RAISE EXCEPTION 'barrier_race_failed'; END IF;
END $$;
