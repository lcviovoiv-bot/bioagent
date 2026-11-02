-- EXPERIMENTAL / NOT A DEPLOYMENT MIGRATION. Apply only to a disposable test DB.
-- #411 payment_authority and users must already exist; no historical backfill.
BEGIN;
CREATE TABLE cny_refund_authority (
  singleton SMALLINT PRIMARY KEY CHECK (singleton=1),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  writer_epoch TEXT NOT NULL DEFAULT ''
);
INSERT INTO cny_refund_authority(singleton) VALUES(1);
CREATE TABLE cny_wallets (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  available_fen BIGINT NOT NULL DEFAULT 0 CHECK (available_fen>=0),
  task_held_fen BIGINT NOT NULL DEFAULT 0 CHECK (task_held_fen>=0),
  refund_held_fen BIGINT NOT NULL DEFAULT 0 CHECK (refund_held_fen>=0)
);
CREATE TABLE cny_wallet_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES cny_wallets(user_id),
  payment_key TEXT NOT NULL,
  refund_key TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('payment_credit','refund_hold')),
  amount_fen BIGINT NOT NULL CHECK (amount_fen>0),
  delta_available_fen BIGINT NOT NULL,
  delta_refund_held_fen BIGINT NOT NULL,
  UNIQUE (id,user_id,payment_key,amount_fen,kind),
  UNIQUE (id,refund_key,user_id,payment_key,amount_fen,kind),
  UNIQUE (refund_key,kind),
  CHECK ((kind='payment_credit' AND refund_key IS NULL AND delta_available_fen=amount_fen AND delta_refund_held_fen=0)
      OR (kind='refund_hold' AND refund_key IS NOT NULL AND delta_available_fen=-amount_fen AND delta_refund_held_fen=amount_fen))
);
CREATE TABLE cny_payment_credits (
  payment_key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES cny_wallets(user_id),
  ledger_instance_id TEXT NOT NULL,
  recipient_subject TEXT NOT NULL,
  amount_fen BIGINT NOT NULL CHECK (amount_fen BETWEEN 100 AND 5000000),
  provider TEXT NOT NULL CHECK (provider IN ('wechat','alipay')),
  merchant_id TEXT NOT NULL,
  provider_transaction_id TEXT NOT NULL,
  credit_ledger_id TEXT NOT NULL UNIQUE,
  credit_ledger_kind TEXT NOT NULL DEFAULT 'payment_credit' CHECK (credit_ledger_kind='payment_credit'),
  UNIQUE (payment_key,user_id),
  FOREIGN KEY (credit_ledger_id,user_id,payment_key,amount_fen,credit_ledger_kind)
    REFERENCES cny_wallet_ledger(id,user_id,payment_key,amount_fen,kind),
  CHECK (recipient_subject=('control:'||ledger_instance_id||':'||user_id))
);
CREATE TABLE cny_refunds (
  refund_key TEXT PRIMARY KEY,
  payment_key TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES cny_wallets(user_id),
  merchant_request_id TEXT NOT NULL UNIQUE,
  provider_refund_id TEXT CHECK (provider_refund_id IS NULL),
  amount_fen BIGINT NOT NULL CHECK (amount_fen>0),
  status TEXT NOT NULL CHECK (status IN ('reserved','dispatch_claimed','unknown')),
  hold_ledger_id TEXT NOT NULL UNIQUE,
  hold_ledger_kind TEXT NOT NULL DEFAULT 'refund_hold' CHECK (hold_ledger_kind='refund_hold'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (refund_key,user_id,payment_key,amount_fen),
  UNIQUE (refund_key,merchant_request_id),
  FOREIGN KEY (payment_key,user_id) REFERENCES cny_payment_credits(payment_key,user_id),
  FOREIGN KEY (hold_ledger_id,refund_key,user_id,payment_key,amount_fen,hold_ledger_kind)
    REFERENCES cny_wallet_ledger(id,refund_key,user_id,payment_key,amount_fen,kind) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE cny_wallet_ledger ADD CONSTRAINT cny_hold_matches_refund
  FOREIGN KEY (refund_key,user_id,payment_key,amount_fen)
  REFERENCES cny_refunds(refund_key,user_id,payment_key,amount_fen) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE cny_refund_dispatch_claims (
  refund_key TEXT PRIMARY KEY,
  merchant_request_id TEXT NOT NULL,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (refund_key,merchant_request_id) REFERENCES cny_refunds(refund_key,merchant_request_id)
);
-- No state transitions are enabled in this candidate. Future implementations
-- require a reviewed replacement migration and provider readiness checks.
CREATE FUNCTION cny_candidate_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'candidate_record_immutable'; END; $$;
CREATE TRIGGER cny_ledger_immutable BEFORE UPDATE OR DELETE ON cny_wallet_ledger FOR EACH ROW EXECUTE FUNCTION cny_candidate_immutable();
CREATE TRIGGER cny_credit_immutable BEFORE UPDATE OR DELETE ON cny_payment_credits FOR EACH ROW EXECUTE FUNCTION cny_candidate_immutable();
CREATE TRIGGER cny_claim_immutable BEFORE UPDATE OR DELETE ON cny_refund_dispatch_claims FOR EACH ROW EXECUTE FUNCTION cny_candidate_immutable();
-- Candidate allows only forward nonterminal transitions. No terminal outcome,
-- provider result or hold-release transition exists in this schema.
CREATE FUNCTION cny_refund_transition_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'candidate_record_immutable'; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.status<>'reserved' THEN RAISE EXCEPTION 'candidate_initial_status'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.refund_key IS DISTINCT FROM OLD.refund_key OR NEW.payment_key IS DISTINCT FROM OLD.payment_key
     OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.merchant_request_id IS DISTINCT FROM OLD.merchant_request_id
     OR NEW.provider_refund_id IS DISTINCT FROM OLD.provider_refund_id OR NEW.amount_fen IS DISTINCT FROM OLD.amount_fen
     OR NEW.hold_ledger_id IS DISTINCT FROM OLD.hold_ledger_id OR NEW.hold_ledger_kind IS DISTINCT FROM OLD.hold_ledger_kind
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN RAISE EXCEPTION 'candidate_record_immutable'; END IF;
  IF OLD.status='reserved' AND NEW.status='dispatch_claimed' AND EXISTS
       (SELECT 1 FROM cny_refund_dispatch_claims c WHERE c.refund_key=OLD.refund_key AND c.merchant_request_id=OLD.merchant_request_id) THEN RETURN NEW; END IF;
  IF OLD.status='dispatch_claimed' AND NEW.status='unknown' THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'candidate_transition_invalid';
END; $$;
CREATE TRIGGER cny_refund_transition BEFORE INSERT OR UPDATE OR DELETE ON cny_refunds FOR EACH ROW EXECUTE FUNCTION cny_refund_transition_guard();
REVOKE ALL ON cny_refund_authority,cny_wallets,cny_wallet_ledger,cny_payment_credits,cny_refunds,cny_refund_dispatch_claims FROM PUBLIC;
COMMIT;
