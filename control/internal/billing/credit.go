package billing

import (
	"context"
	"errors"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/funding"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// LedgerEntry is the Next wallet-ledger shape (amountFen / *AfterFen).
type LedgerEntry struct {
	ID                string    `json:"id"`
	UserID            string    `json:"userId"`
	Kind              string    `json:"kind"`
	AmountFen         int64     `json:"amountFen"`
	AvailableAfterFen int64     `json:"availableAfterFen"`
	FrozenAfterFen    int64     `json:"frozenAfterFen"`
	Note              string    `json:"note"`
	CreatedAt         time.Time `json:"createdAt"`
}

// CreditInput adds available fen. IdempotencyKey, when set, posts at most once
// per user (payment order id, notify retry).
type CreditInput struct {
	AmountFen      int64
	Note           string
	IdempotencyKey string
}

// CreditResult is the wallet after a credit. AlreadyCredited is true when the
// idempotency key was already posted and available was not changed again.
type CreditResult struct {
	Wallet          *Wallet
	Ledger          *LedgerEntry
	AlreadyCredited bool
}

// AdjustResult is an ops_adjust ledger row plus the wallet. Frozen is never touched.
type AdjustResult struct {
	Wallet *Wallet      `json:"wallet"`
	Ledger *LedgerEntry `json:"ledger"`
}

// Credit increments available and writes a recharge ledger row.
func Credit(ctx context.Context, pool *pgxpool.Pool, userID string, in CreditInput) (*CreditResult, error) {
	if in.AmountFen <= 0 {
		return nil, ErrInvalidAmount
	}
	note := strings.TrimSpace(in.Note)
	if note == "" {
		note = "recharge"
	}
	if len(note) > 500 {
		return nil, ErrInvalidAmount
	}
	key := strings.TrimSpace(in.IdempotencyKey)
	if len(key) > 200 {
		return nil, ErrInvalidAmount
	}

	tx, err := funding.Begin(ctx, pool, userID)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	if key != "" {
		existing, err := ledgerByIdempotency(ctx, tx, userID, key)
		if err != nil {
			return nil, err
		}
		if existing != nil {
			w, err := walletInTx(ctx, tx, userID)
			if err != nil {
				return nil, err
			}
			return &CreditResult{Wallet: w, Ledger: existing, AlreadyCredited: true}, nil
		}
	}

	res, err := insertCredit(ctx, tx, userID, in.AmountFen, note, key)
	if err != nil {
		var pgErr *pgconn.PgError
		if key != "" && errors.As(err, &pgErr) && pgErr.Code == "23505" {
			_ = tx.Rollback(ctx)
			existing, rerr := ledgerByIdempotency(ctx, pool, userID, key)
			if rerr != nil {
				return nil, rerr
			}
			if existing == nil {
				return nil, err
			}
			w, rerr := GetWallet(ctx, pool, userID)
			if rerr != nil {
				return nil, rerr
			}
			return &CreditResult{Wallet: w, Ledger: existing, AlreadyCredited: true}, nil
		}
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return res, nil
}

func insertCredit(ctx context.Context, tx *funding.Tx, userID string, amount int64, note, key string) (*CreditResult, error) {
	tag, err := tx.Exec(ctx, `
UPDATE user_wallets
SET available = available + $2, updated_at = now()
WHERE user_id = $1`, userID, amount)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, ErrUserNotFound
	}
	w, err := walletInTx(ctx, tx, userID)
	if err != nil {
		return nil, err
	}
	ledID, err := newID()
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	_, err = tx.Exec(ctx, `
INSERT INTO wallet_ledger(id, user_id, kind, amount, balance_available, balance_frozen, ref_id, note, idempotency_key, created_at)
VALUES ($1, $2, 'recharge', $3, $4, $5, NULL, $6, $7, $8)`,
		ledID, userID, amount, w.Available, w.Frozen, note, key, now)
	if err != nil {
		return nil, err
	}
	return &CreditResult{
		Wallet: w,
		Ledger: &LedgerEntry{
			ID:                ledID,
			UserID:            userID,
			Kind:              "recharge",
			AmountFen:         amount,
			AvailableAfterFen: w.Available,
			FrozenAfterFen:    w.Frozen,
			Note:              note,
			CreatedAt:         now,
		},
	}, nil
}

// AdjustAvailable credits or debits available only. Negative amounts require
// available >= |amount| and never touch frozen. Does not write a recharge order.
func AdjustAvailable(ctx context.Context, pool *pgxpool.Pool, userID string, amountFen int64, note string) (*AdjustResult, error) {
	note = strings.TrimSpace(note)
	if amountFen == 0 || note == "" || len(note) > 500 {
		return nil, ErrInvalidAmount
	}

	tx, err := funding.Begin(ctx, pool, userID)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	var tag pgconn.CommandTag
	if amountFen > 0 {
		tag, err = tx.Exec(ctx, `
UPDATE user_wallets
SET available = available + $2, updated_at = now()
WHERE user_id = $1`, userID, amountFen)
	} else {
		need := -amountFen
		tag, err = tx.Exec(ctx, `
UPDATE user_wallets
SET available = available - $2, updated_at = now()
WHERE user_id = $1 AND available >= $2`, userID, need)
	}
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		var avail int64
		err := tx.QueryRow(ctx, `SELECT available FROM user_wallets WHERE user_id = $1`, userID).Scan(&avail)
		if err == pgx.ErrNoRows {
			return nil, ErrUserNotFound
		}
		if err != nil {
			return nil, err
		}
		need := amountFen
		if need < 0 {
			need = -need
		}
		return nil, &BalanceError{NeedFen: need, AvailableFen: avail}
	}

	w, err := walletInTx(ctx, tx, userID)
	if err != nil {
		return nil, err
	}
	ledID, err := newID()
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	_, err = tx.Exec(ctx, `
INSERT INTO wallet_ledger(id, user_id, kind, amount, balance_available, balance_frozen, ref_id, note, created_at)
VALUES ($1, $2, 'ops_adjust', $3, $4, $5, NULL, $6, $7)`,
		ledID, userID, amountFen, w.Available, w.Frozen, note, now)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &AdjustResult{
		Wallet: w,
		Ledger: &LedgerEntry{
			ID:                ledID,
			UserID:            userID,
			Kind:              "ops_adjust",
			AmountFen:         amountFen,
			AvailableAfterFen: w.Available,
			FrozenAfterFen:    w.Frozen,
			Note:              note,
			CreatedAt:         now,
		},
	}, nil
}

// LookupCredit returns the ledger row for a user's idempotency key, or nil.
func LookupCredit(ctx context.Context, pool *pgxpool.Pool, userID, key string) (*LedgerEntry, error) {
	return ledgerByIdempotency(ctx, pool, userID, key)
}

func UserIDByPhone(ctx context.Context, pool *pgxpool.Pool, phone string) (string, error) {
	phone = strings.TrimSpace(phone)
	if phone == "" {
		return "", ErrUserNotFound
	}
	var id string
	err := pool.QueryRow(ctx, `SELECT id FROM users WHERE phone = $1`, phone).Scan(&id)
	if err == pgx.ErrNoRows {
		return "", ErrUserNotFound
	}
	if err != nil {
		return "", err
	}
	return id, nil
}

func ListLedger(ctx context.Context, pool *pgxpool.Pool, userID string, limit int) ([]LedgerEntry, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	rows, err := pool.Query(ctx, `
SELECT id, user_id, kind, amount, balance_available, balance_frozen, note, created_at
FROM wallet_ledger WHERE user_id = $1
ORDER BY created_at DESC
LIMIT $2`, userID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []LedgerEntry{}
	for rows.Next() {
		var e LedgerEntry
		if err := rows.Scan(&e.ID, &e.UserID, &e.Kind, &e.AmountFen, &e.AvailableAfterFen, &e.FrozenAfterFen, &e.Note, &e.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func walletInTx(ctx context.Context, tx Querier, userID string) (*Wallet, error) {
	var w Wallet
	err := tx.QueryRow(ctx, `
SELECT user_id, available, frozen, updated_at FROM user_wallets WHERE user_id = $1`, userID).
		Scan(&w.UserID, &w.Available, &w.Frozen, &w.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return &w, nil
}

func ledgerByIdempotency(ctx context.Context, q Querier, userID, key string) (*LedgerEntry, error) {
	var e LedgerEntry
	err := q.QueryRow(ctx, `
SELECT id, user_id, kind, amount, balance_available, balance_frozen, note, created_at
FROM wallet_ledger WHERE user_id = $1 AND idempotency_key = $2`, userID, key).
		Scan(&e.ID, &e.UserID, &e.Kind, &e.AmountFen, &e.AvailableAfterFen, &e.FrozenAfterFen, &e.Note, &e.CreatedAt)
	if err == pgx.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &e, nil
}
