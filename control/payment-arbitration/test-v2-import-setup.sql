\set ON_ERROR_STOP on
BEGIN;
ALTER TABLE public.payment_receipts_v2 DISABLE TRIGGER payment_global_receipt_guard;
INSERT INTO public.wallet_ledger(id,user_id,amount) VALUES('ledger-existing-v2','user-a',400);
INSERT INTO public.payment_receipts_v2 VALUES('payment:existing-v2','user-a','control:instance:user-a','instance','epoch',400,'CNY','live','wechat','merchant','existing-v2','ledger-existing-v2',now());
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE public.payment_receipts_v2 ENABLE TRIGGER payment_global_receipt_guard;
COMMIT;
