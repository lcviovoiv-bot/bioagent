\set ON_ERROR_STOP on
DO $$ BEGIN
 IF (SELECT count(*) FROM public.payment_receipts_v2 WHERE provider_transaction_id='same-txn')<>1 OR
    (SELECT count(*) FROM public.wallet_ledger WHERE id LIKE 'ledger-same-%')<>1 OR
    (SELECT sum(available) FROM public.user_wallets)<>200 OR
    (SELECT count(*) FROM payment_arb.payment_provider_registry WHERE provider_transaction_id='same-txn')<>1
 THEN RAISE EXCEPTION 'payment_same_key_atomicity_failed'; END IF;
END $$;
UPDATE payment_arb.payment_history_barrier SET completed=false;
