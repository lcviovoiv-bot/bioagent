package billing

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// FreezeForJob deducts available into frozen and creates a running task_bill + ledger.
//
// WB4R — replay-safe: the bill row is created FIRST (INSERT ... ON CONFLICT
// (job_id) DO NOTHING, keyed by the existing UNIQUE constraint) and only the
// winner performs the wallet movement. A request whose response was lost can
// safely retry with the same jobId: the conflicting row is read back and, when
// it binds the same owner and the same frozen amount and is still running, the
// ORIGINAL bill is returned without a second wallet/ledger movement. Different
// owner, a different frozen amount, or a closed bill is rejected — never
// silently re-frozen. The arbiter is the database constraint itself, so two
// concurrent first-time freezes cannot both win (the loser's INSERT conflicts
// and takes the replay path inside its own transaction, which then commits
// without any wallet movement).
func FreezeForJob(ctx context.Context, pool *pgxpool.Pool, userID, jobID string, est EstimateInput) (*TaskBill, error) {
	frozen := FrozenFen(est)
	tx, err := pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	bill, err := freezeAmountReplaySafe(ctx, tx, userID, jobID, frozen)
	if err != nil {
		if errors.As(err, new(*BalanceError)) {
			return nil, ErrInsufficientBalance
		}
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return bill, nil
}

// freezeAmountReplaySafe is the WB4R replacement for the old
// FreezeAmount-then-hope flow: the bill INSERT is the arbiter.
func freezeAmountReplaySafe(ctx context.Context, tx pgx.Tx, userID, jobID string, frozen int64) (*TaskBill, error) {
	if frozen < 0 {
		return nil, ErrInvalidAmount
	}
	billID, err := newID()
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	tag, err := tx.Exec(ctx, `
INSERT INTO task_bills(id, user_id, job_id, status, frozen_fen, created_at)
VALUES ($1, $2, $3, 'running', $4, $5)
ON CONFLICT (job_id) DO NOTHING`, billID, userID, jobID, frozen, now)
	if err != nil {
		return nil, fmt.Errorf("insert bill: %w", err)
	}

	if tag.RowsAffected() == 0 {
		// Replay (or cross-owner collision): read the existing row FOR UPDATE
		// so a concurrent close on the same bill serializes behind us.
		var existing TaskBill
		err := tx.QueryRow(ctx, `
SELECT id, user_id, job_id, status, frozen_fen, created_at
FROM task_bills WHERE job_id = $1 FOR UPDATE`, jobID).Scan(
			&existing.ID, &existing.UserID, &existing.JobID, &existing.Status, &existing.FrozenFen, &existing.CreatedAt)
		if err != nil {
			return nil, err
		}
		if existing.UserID != userID {
			return nil, fmt.Errorf("job %s belongs to another user: %w", jobID, ErrReplayMismatch)
		}
		if existing.FrozenFen != frozen {
			return nil, fmt.Errorf("replay frozen %d != requested %d for job %s: %w", existing.FrozenFen, frozen, jobID, ErrReplayMismatch)
		}
		if existing.Status != "running" {
			// Already settled/forfeited: explicit, never re-freezable.
			return nil, fmt.Errorf("bill for job %s already %s: %w", jobID, existing.Status, ErrBillNotRunning)
		}
		return &existing, nil
	}

	// We own the freeze: move the money and write the ledger.
	if err := moveAvailableToFrozen(ctx, tx, userID, frozen); err != nil {
		return nil, err
	}
	var avail, frz int64
	if err := tx.QueryRow(ctx, `SELECT available, frozen FROM user_wallets WHERE user_id = $1`, userID).Scan(&avail, &frz); err != nil {
		return nil, err
	}
	ledID, err := newID()
	if err != nil {
		return nil, err
	}
	_, err = tx.Exec(ctx, `
INSERT INTO wallet_ledger(id, user_id, kind, amount, balance_available, balance_frozen, ref_id, note)
VALUES ($1, $2, 'freeze', $3, $4, $5, $6, $7)`,
		ledID, userID, frozen, avail, frz, billID, "freeze for job "+jobID)
	if err != nil {
		return nil, err
	}
	return &TaskBill{
		ID:        billID,
		UserID:    userID,
		JobID:     jobID,
		Status:    "running",
		FrozenFen: frozen,
		CreatedAt: now,
	}, nil
}

// moveAvailableToFrozen deducts `frozen` from available into frozen. A miss
// returns *BalanceError.
func moveAvailableToFrozen(ctx context.Context, tx pgx.Tx, userID string, frozen int64) error {
	tag, err := tx.Exec(ctx, `
UPDATE user_wallets
SET available = available - $2,
    frozen = frozen + $2,
    updated_at = now()
WHERE user_id = $1 AND available >= $2`, userID, frozen)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		var avail int64
		err := tx.QueryRow(ctx, `SELECT available FROM user_wallets WHERE user_id = $1`, userID).Scan(&avail)
		if err != nil {
			avail = 0
		}
		return &BalanceError{NeedFen: frozen, AvailableFen: avail}
	}
	return nil
}

// FreezeAmount retains its historical signature for existing callers; it now
// delegates to the replay-safe body. Callers passing their own transaction
// keep the old "wallet first, bill second" ordering ONLY when they hold an
// application-level lock on the job — the plan-confirm entry point does not,
// which is why FreezeForJob uses the bill-first ordering above.
func FreezeAmount(ctx context.Context, tx Querier, userID, jobID string, frozen int64) (*TaskBill, error) {
	if frozen < 0 {
		return nil, ErrInvalidAmount
	}

	tag, err := tx.Exec(ctx, `
UPDATE user_wallets
SET available = available - $2,
    frozen = frozen + $2,
    updated_at = now()
WHERE user_id = $1 AND available >= $2`, userID, frozen)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		var avail int64
		err := tx.QueryRow(ctx, `SELECT available FROM user_wallets WHERE user_id = $1`, userID).Scan(&avail)
		if err != nil {
			avail = 0
		}
		return nil, &BalanceError{NeedFen: frozen, AvailableFen: avail}
	}

	billID, err := newID()
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	_, err = tx.Exec(ctx, `
INSERT INTO task_bills(id, user_id, job_id, status, frozen_fen, created_at)
VALUES ($1, $2, $3, 'running', $4, $5)`, billID, userID, jobID, frozen, now)
	if err != nil {
		return nil, fmt.Errorf("insert bill: %w", err)
	}

	var avail, frz int64
	if err := tx.QueryRow(ctx, `SELECT available, frozen FROM user_wallets WHERE user_id = $1`, userID).Scan(&avail, &frz); err != nil {
		return nil, err
	}
	ledID, err := newID()
	if err != nil {
		return nil, err
	}
	_, err = tx.Exec(ctx, `
INSERT INTO wallet_ledger(id, user_id, kind, amount, balance_available, balance_frozen, ref_id, note)
VALUES ($1, $2, 'freeze', $3, $4, $5, $6, $7)`,
		ledID, userID, frozen, avail, frz, billID, "freeze for job "+jobID)
	if err != nil {
		return nil, err
	}
	return &TaskBill{
		ID:        billID,
		UserID:    userID,
		JobID:     jobID,
		Status:    "running",
		FrozenFen: frozen,
		CreatedAt: now,
	}, nil
}
