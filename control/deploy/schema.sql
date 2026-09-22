-- Optional Postgres schema for biogeniusd migrate.
-- The default serve path keeps users, sessions, wallets, and jobs in memory
-- and does not require this database.

CREATE TABLE IF NOT EXISTS control_user (
    id TEXT PRIMARY KEY,
    phone TEXT NOT NULL UNIQUE,
    nickname TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS control_session (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES control_user (id),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS control_wallet (
    user_id TEXT PRIMARY KEY REFERENCES control_user (id),
    available_fen BIGINT NOT NULL,
    frozen_fen BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS control_bill (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES control_user (id),
    job_id TEXT NOT NULL UNIQUE,
    estimate_fen BIGINT NOT NULL,
    frozen_fen BIGINT NOT NULL,
    actual_fen BIGINT NOT NULL DEFAULT 0,
    status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS control_ledger (
    id BIGSERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    bill_id TEXT,
    kind TEXT NOT NULL,
    amount_fen BIGINT NOT NULL,
    available_after_fen BIGINT NOT NULL,
    frozen_after_fen BIGINT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS control_job (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES control_user (id),
    pipeline_id TEXT NOT NULL,
    status TEXT NOT NULL,
    adapter TEXT NOT NULL,
    external_id TEXT NOT NULL,
    cpus INTEGER NOT NULL,
    time_sec INTEGER NOT NULL,
    bill_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
