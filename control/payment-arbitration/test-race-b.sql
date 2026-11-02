\set ON_ERROR_STOP on
SET ROLE fixture_writer;
BEGIN;
INSERT INTO public.payment_receipts_v2 VALUES('payment:race-b','user-b','control:instance:user-b','instance','epoch',100,'CNY','live','wechat','merchant','race-txn','ledger-race-b',now());
SELECT pg_sleep(1);
UPDATE public.user_wallets SET available=available+100 WHERE user_id='user-b';
INSERT INTO public.wallet_ledger(id,user_id,amount) VALUES('ledger-race-b','user-b',100);
COMMIT;
