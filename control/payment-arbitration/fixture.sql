CREATE TABLE public.users (id text PRIMARY KEY);
CREATE TABLE public.user_wallets (user_id text PRIMARY KEY REFERENCES public.users(id),available bigint NOT NULL);
CREATE TABLE public.wallet_ledger (id text PRIMARY KEY,user_id text NOT NULL,amount bigint NOT NULL,kind text NOT NULL DEFAULT 'recharge');
CREATE TABLE public.payment_authority (singleton smallint PRIMARY KEY CHECK(singleton=1),instance_id text NOT NULL,active_writer_epoch text NOT NULL,credits_enabled boolean NOT NULL);
INSERT INTO public.payment_authority VALUES(1,'instance','epoch',true);
CREATE TABLE public.payment_receipts_v2 (
 payment_key text PRIMARY KEY,user_id text NOT NULL REFERENCES public.users(id),recipient_subject text NOT NULL,
 ledger_instance_id text NOT NULL,writer_epoch text NOT NULL,amount_fen bigint NOT NULL CHECK(amount_fen BETWEEN 100 AND 5000000),
 currency text NOT NULL CHECK(currency='CNY'),mode text NOT NULL CHECK(mode='live'),provider text NOT NULL,
 merchant_id text NOT NULL,provider_transaction_id text NOT NULL,ledger_id text NOT NULL UNIQUE REFERENCES public.wallet_ledger(id) DEFERRABLE INITIALLY DEFERRED,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(provider,mode,merchant_id,provider_transaction_id));
INSERT INTO public.users VALUES('user-a'),('user-b');
INSERT INTO public.user_wallets VALUES('user-a',0),('user-b',0);
CREATE ROLE fixture_writer NOLOGIN;
CREATE ROLE fixture_importer NOLOGIN;
CREATE ROLE fixture_reviewer NOLOGIN;
CREATE ROLE fixture_legacy NOLOGIN;
GRANT USAGE ON SCHEMA public TO fixture_writer;
GRANT SELECT,INSERT ON public.payment_receipts_v2 TO fixture_writer;
GRANT SELECT,UPDATE ON public.user_wallets TO fixture_writer;
GRANT SELECT,INSERT ON public.wallet_ledger TO fixture_writer;
GRANT SELECT ON public.payment_authority TO fixture_writer;
GRANT UPDATE(singleton) ON public.payment_authority TO fixture_writer;
