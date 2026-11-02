\set ON_ERROR_STOP on
SET ROLE fixture_writer;
BEGIN;
WITH inserted AS (
 INSERT INTO public.payment_receipts_v2 VALUES('payment:same','user-a','control:instance:user-a','instance','epoch',100,'CNY','live','wechat','merchant','same-txn','ledger-same-a',now()) ON CONFLICT DO NOTHING RETURNING 1
) SELECT count(*) AS did_insert FROM inserted \gset
\if :did_insert
 SELECT pg_sleep(1);
 UPDATE public.user_wallets SET available=available+100 WHERE user_id='user-a';
 INSERT INTO public.wallet_ledger(id,user_id,amount) VALUES('ledger-same-a','user-a',100);
\endif
COMMIT;
