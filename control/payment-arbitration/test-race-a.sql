\set ON_ERROR_STOP on
SET ROLE fixture_writer;
BEGIN;
INSERT INTO public.payment_receipts_v2 VALUES('payment:race-a','user-a','control:instance:user-a','instance','epoch',100,'CNY','live','wechat','merchant','race-txn','ledger-race-a',now());
SELECT pg_sleep(1);
UPDATE public.user_wallets SET available=available+100 WHERE user_id='user-a';
INSERT INTO public.wallet_ledger(id,user_id,amount) VALUES('ledger-race-a','user-a',100);
COMMIT;
