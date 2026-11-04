package db

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/demopolicy"
)

// Canonical demo account. Must match Prisma seed (src/lib/auth.ts + prisma/seed.ts):
// phone 13800138000, password demo1234, available 20000 fen (200 积分).
const (
	DemoPhone        = "13800138000"
	DemoPassword     = "demo1234"
	DemoAvailableFen = 20000
	DemoDisplayName  = "林研"
)

func Connect(ctx context.Context, url string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, err
	}
	cfg.MaxConns = 8
	cfg.MinConns = 1
	cfg.MaxConnLifetime = time.Minute
	return pgxpool.NewWithConfig(ctx, cfg)
}

func Migrate(ctx context.Context, pool *pgxpool.Pool) error {
	_, err := pool.Exec(ctx, `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO schema_migrations(version) VALUES ('20260922_p0_init')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS catalog_sku (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  maturity TEXT NOT NULL DEFAULT 'stub',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`)
	if err != nil {
		return fmt.Errorf("p0 migrate: %w", err)
	}
	if err := migrateP1AuthWallet(ctx, pool); err != nil {
		return err
	}
	if err := migrateP2Jobs(ctx, pool); err != nil {
		return err
	}
	if err := migrateP5PlanConfirm(ctx, pool); err != nil {
		return err
	}
	if err := migrateP6BillingCredit(ctx, pool); err != nil {
		return err
	}
	if err := migrateP7DemoAlign(ctx, pool); err != nil {
		return err
	}
	return migratePaymentV2(ctx, pool)
}

func migrateP1AuthWallet(ctx context.Context, pool *pgxpool.Pool) error {
	var exists bool
	err := pool.QueryRow(ctx,
		`SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version = $1)`,
		"20260922_p1_auth_wallet",
	).Scan(&exists)
	if err != nil {
		return err
	}
	if exists {
		return nil
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	_, err = tx.Exec(ctx, `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_wallets (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  available BIGINT NOT NULL DEFAULT 0 CHECK (available >= 0),
  frozen BIGINT NOT NULL DEFAULT 0 CHECK (frozen >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wallet_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,
  amount BIGINT NOT NULL,
  balance_available BIGINT NOT NULL,
  balance_frozen BIGINT NOT NULL,
  ref_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS task_bills (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  job_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  frozen_fen BIGINT NOT NULL,
  actual_fen BIGINT,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  settled_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_wallet_ledger_user_id ON wallet_ledger(user_id);
CREATE INDEX IF NOT EXISTS idx_task_bills_user_id ON task_bills(user_id);
`)
	if err != nil {
		return fmt.Errorf("p1 schema: %w", err)
	}

	// Seed demo user + wallet if phone not present.
	if err := seedDemoUser(ctx, tx); err != nil {
		return err
	}

	_, err = tx.Exec(ctx, `INSERT INTO schema_migrations(version) VALUES ($1)`, "20260922_p1_auth_wallet")
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func migrateP2Jobs(ctx context.Context, pool *pgxpool.Pool) error {
	// Serialize concurrent migrators (go test -p packages).
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	if _, err := conn.Exec(ctx, `SELECT pg_advisory_lock(2026092202)`); err != nil {
		return err
	}
	defer func() { _, _ = conn.Exec(context.Background(), `SELECT pg_advisory_unlock(2026092202)`) }()

	var exists bool
	err = conn.QueryRow(ctx,
		`SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version = $1)`,
		"20260922_p2_jobs",
	).Scan(&exists)
	if err != nil {
		return err
	}
	if exists {
		return nil
	}

	tx, err := conn.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	_, err = tx.Exec(ctx, `
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  pipeline_id TEXT NOT NULL,
  adapter TEXT NOT NULL DEFAULT 'mock',
  status TEXT NOT NULL DEFAULT 'queued',
  external_id TEXT NOT NULL DEFAULT '',
  cpus INT NOT NULL DEFAULT 1,
  mem_mb INT NOT NULL DEFAULT 1024,
  time_sec INT NOT NULL DEFAULT 3600,
  pipeline_price_fen INT NOT NULL DEFAULT 0,
  token_estimate_fen INT NOT NULL DEFAULT 0,
  bill_id TEXT,
  error TEXT NOT NULL DEFAULT '',
  log_tail TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_user_status_idx ON jobs(user_id, status);
`)
	if err != nil {
		return fmt.Errorf("p2 schema: %w", err)
	}

	_, err = tx.Exec(ctx, `INSERT INTO schema_migrations(version) VALUES ($1)`, "20260922_p2_jobs")
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func migrateP5PlanConfirm(ctx context.Context, pool *pgxpool.Pool) error {
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	if _, err := conn.Exec(ctx, `SELECT pg_advisory_lock(2026092205)`); err != nil {
		return err
	}
	defer func() { _, _ = conn.Exec(context.Background(), `SELECT pg_advisory_unlock(2026092205)`) }()

	var exists bool
	err = conn.QueryRow(ctx,
		`SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version = $1)`,
		"20260922_p5_plan_confirm",
	).Scan(&exists)
	if err != nil {
		return err
	}
	if exists {
		return nil
	}

	tx, err := conn.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	_, err = tx.Exec(ctx, `
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS plan_id TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS jobs_user_plan_idx ON jobs(user_id, plan_id);

CREATE TABLE IF NOT EXISTS plan_confirms (
  user_id TEXT NOT NULL REFERENCES users(id),
  plan_id TEXT NOT NULL,
  job_id TEXT,
  bill_id TEXT,
  status TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, plan_id)
);
`)
	if err != nil {
		return fmt.Errorf("p5 schema: %w", err)
	}
	_, err = tx.Exec(ctx, `INSERT INTO schema_migrations(version) VALUES ($1)`, "20260922_p5_plan_confirm")
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func migrateP6BillingCredit(ctx context.Context, pool *pgxpool.Pool) error {
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	if _, err := conn.Exec(ctx, `SELECT pg_advisory_lock(2026092206)`); err != nil {
		return err
	}
	defer func() { _, _ = conn.Exec(context.Background(), `SELECT pg_advisory_unlock(2026092206)`) }()

	var exists bool
	err = conn.QueryRow(ctx,
		`SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version = $1)`,
		"20260922_p6_billing_credit",
	).Scan(&exists)
	if err != nil {
		return err
	}
	if exists {
		return nil
	}

	tx, err := conn.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	_, err = tx.Exec(ctx, `
ALTER TABLE wallet_ledger ADD COLUMN IF NOT EXISTS idempotency_key TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS wallet_ledger_user_idem_uidx
  ON wallet_ledger(user_id, idempotency_key)
  WHERE idempotency_key <> '';
`)
	if err != nil {
		return fmt.Errorf("p6 schema: %w", err)
	}
	_, err = tx.Exec(ctx, `INSERT INTO schema_migrations(version) VALUES ($1)`, "20260922_p6_billing_credit")
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// Databases that already applied p1 still have the old 13800000000 / 100000 seed.
// Add the canonical demo user without changing an existing wallet balance.
func migrateP7DemoAlign(ctx context.Context, pool *pgxpool.Pool) error {
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	if _, err := conn.Exec(ctx, `SELECT pg_advisory_lock(2026092207)`); err != nil {
		return err
	}
	defer func() { _, _ = conn.Exec(context.Background(), `SELECT pg_advisory_unlock(2026092207)`) }()

	var exists bool
	err = conn.QueryRow(ctx,
		`SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version = $1)`,
		"20260922_p7_demo_align",
	).Scan(&exists)
	if err != nil {
		return err
	}
	if exists {
		return nil
	}

	tx, err := conn.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if err := seedDemoUser(ctx, tx); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO schema_migrations(version) VALUES ($1)`, "20260922_p7_demo_align"); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func seedDemoUser(ctx context.Context, tx pgx.Tx) error {
	var demoExists bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE phone = $1)`, DemoPhone).Scan(&demoExists); err != nil {
		return err
	}
	if demoExists {
		return nil
	}
	userID, err := randomHex(16)
	if err != nil {
		return err
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(DemoPassword), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
INSERT INTO users(id, phone, password_hash, display_name)
VALUES ($1, $2, $3, $4)`, userID, DemoPhone, string(hash), DemoDisplayName); err != nil {
		return fmt.Errorf("seed user: %w", err)
	}
	// Explicit migration may precede the separately installed isolation schema.
	// Once installed, even operator seed writes obey the account fence.
	var installed bool
	if err := tx.QueryRow(ctx, "SELECT to_regclass('bioagent_funding.scopes') IS NOT NULL").Scan(&installed); err != nil {
		return err
	}
	if installed {
		var state string
		if err := tx.QueryRow(ctx, "SELECT bioagent_funding.ensure_scope($1)", userID).Scan(&state); err != nil {
			return err
		}
		if state != "accepting" {
			return fmt.Errorf("funding account fenced")
		}
	}
	if _, err := tx.Exec(ctx, `
INSERT INTO user_wallets(user_id, available, frozen)
VALUES ($1, $2, 0)`, userID, DemoAvailableFen); err != nil {
		return fmt.Errorf("seed wallet: %w", err)
	}
	return nil
}

func randomHex(nBytes int) (string, error) {
	b := make([]byte, nBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}
// SeedDemo inserts only the canonical demo account. The caller (bgctl /
// biogeniusd seed-demo) already gates on demopolicy; this guard keeps a direct
// call from seeding a production database.
func SeedDemo(ctx context.Context, pool *pgxpool.Pool) error {
	if !demopolicy.Allowed() {
		return fmt.Errorf("demo_seed_requires_development_opt_in")
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if err := seedDemoUser(ctx, tx); err != nil {
		return err
	}
	return tx.Commit(ctx)
}