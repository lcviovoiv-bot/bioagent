package db

import (
	"context"
	"crypto/rand"
	"encoding/hex"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Migration never enables payment credit. Activation requires an independently
// provisioned writer epoch and reconciliation; restoring this table is not a fence.
func migratePaymentV2(ctx context.Context, pool *pgxpool.Pool) error {
	var random [16]byte
	if _, err := rand.Read(random[:]); err != nil {
		return err
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	_, err = tx.Exec(ctx, `
CREATE TABLE IF NOT EXISTS payment_authority (
  singleton SMALLINT PRIMARY KEY CHECK (singleton=1),
  instance_id TEXT NOT NULL UNIQUE,
  active_writer_epoch TEXT NOT NULL DEFAULT '',
  credits_enabled BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS payment_receipts_v2 (
  payment_key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  recipient_subject TEXT NOT NULL,
  ledger_instance_id TEXT NOT NULL,
  writer_epoch TEXT NOT NULL,
  amount_fen BIGINT NOT NULL CHECK (amount_fen BETWEEN 100 AND 5000000),
  currency TEXT NOT NULL CHECK (currency='CNY'),
  mode TEXT NOT NULL CHECK (mode='live'),
  provider TEXT NOT NULL CHECK (provider IN ('wechat','alipay','unionpay')),
  merchant_id TEXT NOT NULL,
  provider_transaction_id TEXT NOT NULL,
  ledger_id TEXT NOT NULL UNIQUE REFERENCES wallet_ledger(id) DEFERRABLE INITIALLY DEFERRED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider,mode,merchant_id,provider_transaction_id)
);`)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO payment_authority(singleton,instance_id) VALUES(1,$1) ON CONFLICT(singleton) DO NOTHING`, hex.EncodeToString(random[:]))
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO schema_migrations(version) VALUES('20261102_payment_receipts_v2') ON CONFLICT DO NOTHING`)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}
