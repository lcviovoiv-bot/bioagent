\set ON_ERROR_STOP on
GRANT USAGE ON SCHEMA payment_arb TO fixture_writer;
GRANT EXECUTE ON FUNCTION payment_arb.payment_assert_registered_receipt(text,text,text) TO fixture_writer;
GRANT USAGE ON SCHEMA payment_arb TO fixture_importer;
GRANT EXECUTE ON FUNCTION payment_arb.payment_import_history(text,text,text,text,text,text,text,text,text,text,text,text,text,text) TO fixture_importer;
GRANT EXECUTE ON FUNCTION payment_arb.payment_import_existing_v2(text,text,text,text) TO fixture_importer;
GRANT USAGE ON SCHEMA payment_arb TO fixture_reviewer;
GRANT EXECUTE ON FUNCTION payment_arb.payment_resolve_history(text,text,text,text,text,text,text) TO fixture_reviewer;
-- Default barriers reject new receipts.
DO $$ BEGIN
 BEGIN INSERT INTO public.payment_receipts_v2 VALUES('pre','user-a','control:instance:user-a','instance','epoch',100,'CNY','live','wechat','merchant','pre','ledger-pre',now()); RAISE EXCEPTION 'unexpected acceptance';
 EXCEPTION WHEN SQLSTATE 'P2002' THEN IF SQLERRM<>'payment_history_coverage_incomplete' THEN RAISE; END IF; END;
END $$;
-- Runtime temporary tables must not shadow the trusted schema in definer functions.
BEGIN;
SET LOCAL ROLE fixture_writer;
CREATE TEMP TABLE payment_history_barrier(singleton smallint,completed boolean);
INSERT INTO payment_history_barrier VALUES(1,true);
CREATE TEMP TABLE payment_history_coverage(provider text,mode text,merchant_id text,completed boolean);
INSERT INTO payment_history_coverage VALUES('wechat','live','merchant',true);
DO $$ BEGIN
 BEGIN INSERT INTO public.payment_receipts_v2 VALUES('temp-shadow','user-a','control:instance:user-a','instance','epoch',100,'CNY','live','wechat','merchant','temp-shadow','ledger-temp',now()); RAISE EXCEPTION 'unexpected shadow acceptance';
 EXCEPTION WHEN SQLSTATE 'P2002' THEN IF SQLERRM<>'payment_history_coverage_incomplete' THEN RAISE; END IF; END;
END $$;
ROLLBACK;
-- Known transaction with unknown historical currency cannot pass coverage.
BEGIN;
SELECT payment_arb.payment_import_history('unknown-currency','source','orders','row-currency','digest','evidence','wechat','live','merchant','currency-txn','subject','123',NULL,'historical_credited');
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM payment_arb.payment_history_observation WHERE observation_id='unknown-currency' AND currency_raw IS NULL) THEN RAISE EXCEPTION 'currency_filled'; END IF;
 BEGIN UPDATE payment_arb.payment_history_barrier SET completed=true,inventory_digest='inventory',reviewer='reviewer'; RAISE EXCEPTION 'unexpected barrier'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'payment_history_unresolved' THEN RAISE; END IF; END;
END $$;
SET LOCAL ROLE fixture_reviewer;
SELECT payment_arb.payment_resolve_history('resolution-currency','observation','unknown-currency','','transaction_registered_and_blocked','reviewed-evidence','reviewed-digest');
RESET ROLE;
UPDATE payment_arb.payment_history_barrier SET completed=true,inventory_digest='inventory',reviewer='reviewer';
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM payment_arb.payment_history_observation WHERE observation_id='unknown-currency' AND currency_raw IS NULL) OR NOT EXISTS(SELECT 1 FROM payment_arb.payment_provider_registry WHERE provider_transaction_id='currency-txn' AND state='historical_credited') THEN RAISE EXCEPTION 'unsafe_resolution'; END IF; END $$;
ROLLBACK;
-- Importer can use only its narrow function, without direct registry DML.
BEGIN;
SET LOCAL ROLE fixture_importer;
SELECT payment_arb.payment_import_history('privileged-obs','privileged-source','orders','one','digest','evidence','wechat','live','merchant','privileged-txn','subject','20',NULL,'historical_reserved');
RESET ROLE;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM payment_arb.payment_history_observation WHERE observation_id='privileged-obs') OR has_table_privilege('fixture_importer','payment_arb.payment_provider_registry','INSERT') THEN RAISE EXCEPTION 'import_privilege_failed'; END IF; END $$;
ROLLBACK;
-- Two different historical sources for one provider transaction retain both
-- observations and block the registry without mutating any wallet.
BEGIN;
SELECT payment_arb.payment_import_history('multi-a','source-a','orders','row-a','digest-a','evidence-a','wechat','live','merchant','multi-txn','subject-a','100','USD','historical_credited');
SELECT payment_arb.payment_import_history('multi-b','source-b','orders','row-b','digest-b','evidence-b','wecom','live','merchant','multi-txn','subject-b','100',NULL,'historical_reserved');
DO $$ BEGIN
 IF (SELECT count(*) FROM payment_arb.payment_history_observation WHERE observation_id IN ('multi-a','multi-b'))<>2 OR NOT EXISTS(SELECT 1 FROM payment_arb.payment_provider_registry WHERE provider_transaction_id='multi-txn' AND state='blocked') OR NOT EXISTS(SELECT 1 FROM payment_arb.payment_registry_conflict WHERE observation_id='multi-b') OR (SELECT sum(available) FROM public.user_wallets)<>0 THEN RAISE EXCEPTION 'history_collision_failed'; END IF;
END $$;
SET LOCAL ROLE fixture_reviewer;
SELECT payment_arb.payment_resolve_history('multi-resolution','registry_conflict','multi-b','history:multi-a','transaction_registered_and_blocked','reviewed-evidence','reviewed-digest');
SELECT payment_arb.payment_resolve_history('multi-observation-resolution','observation','multi-b','','transaction_registered_and_blocked','reviewed-evidence','reviewed-digest');
RESET ROLE;
UPDATE payment_arb.payment_history_barrier SET completed=true,inventory_digest='inventory',reviewer='reviewer';
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM payment_arb.payment_provider_registry WHERE registry_id='history:multi-a' AND state='blocked') THEN RAISE EXCEPTION 'registry_unblocked'; END IF; END $$;
ROLLBACK;
-- A previously committed v2 receipt is imported from its original ledger,
-- then may be retried without a second credit or fabricated ledger.
BEGIN;
ALTER TABLE public.payment_receipts_v2 DISABLE TRIGGER payment_global_receipt_guard;
INSERT INTO public.wallet_ledger(id,user_id,amount) VALUES('old-ledger','user-a',300);
INSERT INTO public.payment_receipts_v2 VALUES('payment:old','user-a','control:instance:user-a','instance','epoch',300,'CNY','live','wechat','merchant','old-txn','old-ledger',now());
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE public.payment_receipts_v2 ENABLE TRIGGER payment_global_receipt_guard;
SELECT payment_arb.payment_import_existing_v2('payment:old','old-obs','digest','evidence');
SELECT payment_arb.payment_import_existing_v2('payment:old','old-obs-repeat','digest','evidence');
UPDATE payment_arb.payment_history_barrier SET completed=true,inventory_digest='inventory',reviewer='reviewer';
INSERT INTO payment_arb.payment_history_coverage VALUES('wechat','live','merchant',true,'scope','reviewer');
INSERT INTO public.payment_receipts_v2 VALUES('payment:old','user-a','control:instance:user-a','instance','epoch',300,'CNY','live','wechat','merchant','old-txn','new-ignored-ledger',now()) ON CONFLICT DO NOTHING;
SET LOCAL ROLE fixture_writer;
SELECT payment_arb.payment_assert_registered_receipt('payment:old','instance','control:instance:user-a');
RESET ROLE;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM payment_arb.payment_provider_registry WHERE registry_id='payment:old' AND original_ledger_id='old-ledger' AND state='v2_credited') OR (SELECT count(*) FROM public.wallet_ledger WHERE id='old-ledger')<>1 THEN RAISE EXCEPTION 'v2_history_import_failed'; END IF; END $$;
UPDATE payment_arb.payment_provider_registry SET state='blocked' WHERE registry_id='payment:old';
DO $$ BEGIN
 BEGIN PERFORM payment_arb.payment_assert_registered_receipt('payment:old','instance','control:instance:user-a'); RAISE EXCEPTION 'unexpected blocked lookup';
 EXCEPTION WHEN SQLSTATE 'P2001' THEN IF SQLERRM<>'payment_lookup_registry_conflict' THEN RAISE; END IF; END;
END $$;
ROLLBACK;
-- Existing raw USD history stays USD; source conflict is durably recorded and blocked.
BEGIN;
SELECT payment_arb.payment_import_history('obs1','source','orders','row1','digest1','evidence1','wecom','live','merchant','historic','subject','12.34','USD','historical_credited');
SELECT payment_arb.payment_import_history('obs1-repeat','source','orders','row1','digest1','evidence1','wecom','live','merchant','historic','subject','12.34','USD','historical_credited');
SELECT payment_arb.payment_import_history('obs2','source','orders','row1','digest2','evidence2','wecom','live','merchant','historic','subject','12.35','USD','historical_credited');
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM payment_arb.payment_provider_registry WHERE provider='wechat' AND state='blocked' AND amount_raw='12.34' AND currency_raw='USD') THEN RAISE EXCEPTION 'history_lost'; END IF;
 IF NOT EXISTS(SELECT 1 FROM payment_arb.payment_history_source_conflict WHERE conflict_id='obs2' AND incoming_snapshot->>'amount_raw'='12.35') THEN RAISE EXCEPTION 'conflict_lost'; END IF;
 BEGIN UPDATE payment_arb.payment_history_barrier SET completed=true,inventory_digest='inventory',reviewer='reviewer'; RAISE EXCEPTION 'unexpected barrier'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'payment_history_unresolved' THEN RAISE; END IF; END;
END $$;
SET LOCAL ROLE fixture_reviewer;
SELECT payment_arb.payment_resolve_history('source-resolution','source_conflict','obs2','','transaction_registered_and_blocked','reviewed-evidence','reviewed-digest');
RESET ROLE;
UPDATE payment_arb.payment_history_barrier SET completed=true,inventory_digest='inventory',reviewer='reviewer';
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM payment_arb.payment_provider_registry WHERE provider_transaction_id='historic' AND state='blocked' AND currency_raw='USD') THEN RAISE EXCEPTION 'source_resolution_unsafe'; END IF; END $$;
ROLLBACK;
-- Unknown currency remains null and unknown transaction cannot pass inventory.
BEGIN;
SELECT payment_arb.payment_import_history('unknown','source','orders','row2','digest','evidence','wechat','live','merchant',NULL,'subject','123',NULL,'historical_reserved');
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM payment_arb.payment_history_observation WHERE observation_id='unknown' AND currency_raw IS NULL AND amount_raw='123') THEN RAISE EXCEPTION 'history_rewritten'; END IF;
 BEGIN UPDATE payment_arb.payment_history_barrier SET completed=true,inventory_digest='inventory',reviewer='reviewer'; RAISE EXCEPTION 'unexpected barrier'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'payment_history_unresolved' THEN RAISE; END IF; END;
END $$;
SET LOCAL ROLE fixture_reviewer;
DO $$ BEGIN
 BEGIN PERFORM payment_arb.payment_resolve_history('bad-resolution','observation','unknown','','transaction_registered_and_blocked','reviewed-evidence','reviewed-digest'); RAISE EXCEPTION 'unexpected unregistered resolution';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'history_resolution_unregistered' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
ROLLBACK;
-- Historical transaction blocks new v2 credit even after valid scope completion.
BEGIN;
SELECT payment_arb.payment_import_history('obs3','source','orders','row3','digest','evidence','wechat','live','merchant','historic','subject','100','USD','historical_credited');
UPDATE payment_arb.payment_history_barrier SET completed=true,inventory_digest='inventory',reviewer='reviewer';
INSERT INTO payment_arb.payment_history_coverage VALUES('wechat','live','merchant',true,'scope','reviewer');
DO $$ BEGIN
 BEGIN INSERT INTO public.payment_receipts_v2 VALUES('payment:new','user-a','control:instance:user-a','instance','epoch',100,'CNY','live','wechat','merchant','historic','ledger-new',now()); RAISE EXCEPTION 'unexpected historical credit';
 EXCEPTION WHEN SQLSTATE 'P2001' THEN IF SQLERRM<>'payment_global_claim_conflict' THEN RAISE; END IF; END;
END $$;
ROLLBACK;
-- Registry and a wallet update roll back together on later transaction failure.
BEGIN;
UPDATE payment_arb.payment_history_barrier SET completed=true,inventory_digest='inventory',reviewer='reviewer';
INSERT INTO payment_arb.payment_history_coverage VALUES('wechat','live','merchant',true,'scope','reviewer');
SAVEPOINT before_payment;
INSERT INTO public.payment_receipts_v2 VALUES('payment:rollback','user-a','control:instance:user-a','instance','epoch',100,'CNY','live','wechat','merchant','rollback','ledger-rollback',now());
UPDATE public.user_wallets SET available=available+100 WHERE user_id='user-a';
ROLLBACK TO SAVEPOINT before_payment;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM payment_arb.payment_provider_registry WHERE registry_id='payment:rollback') OR (SELECT available FROM public.user_wallets WHERE user_id='user-a')<>0 THEN RAISE EXCEPTION 'atomicity_failed'; END IF; END $$;
ROLLBACK;
-- A scoped writer cannot alter registry or bypass its default privileges.
DO $$ BEGIN
 IF has_table_privilege('fixture_writer','payment_arb.payment_provider_registry','INSERT') OR has_table_privilege('fixture_writer','payment_arb.payment_history_coverage','UPDATE') THEN RAISE EXCEPTION 'writer_registry_exposed'; END IF;
 IF has_function_privilege('fixture_writer','payment_arb.payment_import_history(text,text,text,text,text,text,text,text,text,text,text,text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'import_exposed'; END IF;
 IF has_function_privilege('fixture_importer','payment_arb.payment_resolve_history(text,text,text,text,text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'reviewer_privilege_exposed'; END IF;
END $$;
-- Prepare synthetic scope for the separate concurrency test.
UPDATE payment_arb.payment_history_barrier SET completed=true,inventory_digest='inventory',reviewer='reviewer';
INSERT INTO payment_arb.payment_history_coverage VALUES('wechat','live','merchant',true,'scope','reviewer');
