package billing

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/funding"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Querier is the subset of pgxpool.Pool and pgx.Tx used by wallet writes.
type Querier interface {
	Exec(ctx context.Context, sql string, arguments ...any) (pgconn.CommandTag, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

type Wallet struct {
	UserID    string    `json:"userId"`
	Available int64     `json:"availableFen"`
	Frozen    int64     `json:"frozenFen"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type TaskBill struct {
	ID        string     `json:"id"`
	UserID    string     `json:"userId"`
	JobID     string     `json:"jobId"`
	Status    string     `json:"status"`
	FrozenFen int64      `json:"frozenFen"`
	ActualFen *int64     `json:"actualFen,omitempty"`
	Note      string     `json:"note"`
	CreatedAt time.Time  `json:"createdAt"`
	SettledAt *time.Time `json:"settledAt,omitempty"`
}

func newID() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func GetWallet(ctx context.Context, pool *pgxpool.Pool, userID string) (*Wallet, error) {
	var w Wallet
	err := pool.QueryRow(ctx, `
SELECT user_id, available, frozen, updated_at
FROM user_wallets WHERE user_id = $1`, userID).Scan(&w.UserID, &w.Available, &w.Frozen, &w.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return &w, nil
}

// FreezeForJob deducts available into frozen and creates a running task_bill + ledger.
//
// WB4R — replay-safe: the bill row is created FIRST (INSERT ... ON CONFLICT
// (job_id) DO NOTHING, keyed by the existing UNIQUE constraint) and only the
// winner performs the wallet movement. A request whose response was lost can
// safely retry with the same jobId: the conflicting row is read back and, when
// it binds the same owner, frozen amount, and normalized estimate request and
// is still running, the ORIGINAL bill is returned without a second
// wallet/ledger movement. Different owner, request, amount, or a closed bill
// is rejected — never silently re-frozen. The arbiter is the database
// constraint itself, so two concurrent first-time freezes cannot both win
// (the loser's INSERT conflicts and takes the replay path inside its own
// transaction, which then commits without any wallet movement).
func FreezeForJob(ctx context.Context, pool *pgxpool.Pool, userID, jobID string, est EstimateInput) (*TaskBill, error) {
	frozen := FrozenFen(est)
	requestNote, err := freezeRequestNote(est)
	if err != nil {
		return nil, ErrInvalidAmount
	}
	tx, err := funding.Begin(ctx, pool, userID)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	bill, err := freezeAmountReplaySafe(ctx, tx, userID, jobID, frozen, requestNote)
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
func freezeAmountReplaySafe(ctx context.Context, tx *funding.Tx, userID, jobID string, frozen int64, requestNote string) (*TaskBill, error) {
	if frozen < 0 {
		return nil, ErrInvalidAmount
	}
	billID, err := newID()
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	tag, err := tx.Exec(ctx, `
INSERT INTO task_bills(id, user_id, job_id, status, frozen_fen, note, created_at)
VALUES ($1, $2, $3, 'running', $4, $5, $6)
ON CONFLICT (job_id) DO NOTHING`, billID, userID, jobID, frozen, requestNote, now)
	if err != nil {
		return nil, fmt.Errorf("insert bill: %w", err)
	}

	if tag.RowsAffected() == 0 {
		// Replay (or cross-owner collision): read the existing row FOR UPDATE
		// so a concurrent close on the same bill serializes behind us.
		var existing TaskBill
		err := tx.QueryRow(ctx, `
SELECT id, user_id, job_id, status, frozen_fen, note, created_at
FROM task_bills WHERE job_id = $1 FOR UPDATE`, jobID).Scan(
			&existing.ID, &existing.UserID, &existing.JobID, &existing.Status, &existing.FrozenFen, &existing.Note, &existing.CreatedAt)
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
		if existing.Note == "" || existing.Note != requestNote {
			return nil, fmt.Errorf("freeze request changed for job %s: %w", jobID, ErrReplayMismatch)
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
		Note:      requestNote,
		CreatedAt: now,
	}, nil
}

// freezeRequestNote is a versioned, deterministic binding to the exact
// normalized freeze input. Keeping it in task_bills.note avoids a schema
// migration; closed rows are rejected before this marker is interpreted.
func freezeRequestNote(est EstimateInput) (string, error) {
	encoded, err := json.Marshal(est)
	if err != nil {
		return "", err
	}
	digest := sha256.Sum256(encoded)
	return "freeze-request:v1:" + hex.EncodeToString(digest[:]), nil
}

// moveAvailableToFrozen deducts `frozen` from available into frozen. A miss
// returns *BalanceError.
func moveAvailableToFrozen(ctx context.Context, tx *funding.Tx, userID string, frozen int64) error {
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

// FreezeAmount moves `frozen` fen from available to frozen inside an existing
// transaction. Its ConfirmPlan caller serializes retries through the
// plan_confirms row lock; insufficient balance must leave no bill behind.
func FreezeAmount(ctx context.Context, tx Querier, userID, jobID string, frozen int64) (*TaskBill, error) {
	guarded, ok := tx.(*funding.Tx)
	if !ok || guarded.Require(userID) != nil {
		return nil, funding.ErrNotReady
	}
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

// SettleBillByJob charges the bill keyed by job id. Used when Next owns the job
// row and only the Go wallet freeze exists. Same math as SettleBill.
func SettleBillByJob(ctx context.Context, pool *pgxpool.Pool, jobID string, actualFen int64) (*TaskBill, error) {
	return finalizeBillByJob(ctx, pool, jobID, actualFen, "settled")
}

// ForfeitBillByJob releases a Go freeze by job id. Never zeros available.
func ForfeitBillByJob(ctx context.Context, pool *pgxpool.Pool, jobID string, actualFen int64) (*TaskBill, error) {
	return finalizeBillByJob(ctx, pool, jobID, actualFen, "forfeit")
}

func finalizeBillByJob(ctx context.Context, pool *pgxpool.Pool, jobID string, actualFen int64, targetStatus string) (*TaskBill, error) {
	if jobID == "" {
		return nil, ErrBillNotFound
	}
	var userID string
	err := pool.QueryRow(ctx, `SELECT user_id FROM task_bills WHERE job_id = $1`, jobID).Scan(&userID)
	if err == pgx.ErrNoRows {
		return nil, ErrBillNotFound
	}
	if err != nil {
		return nil, err
	}
	return finalizeBill(ctx, pool, userID, jobID, actualFen, targetStatus)
}

// SettleBill charges min(actual, frozen), refunding the unused remainder.
// Replaying an already-settled bill is idempotent.
func SettleBill(ctx context.Context, pool *pgxpool.Pool, userID, jobID string, actualFen int64) (*TaskBill, error) {
	return finalizeBill(ctx, pool, userID, jobID, actualFen, "settled")
}

// ForfeitBill uses the same charge/refund math; never zeros available.
// Replaying a forfeit or a previous settlement is idempotent.
func ForfeitBill(ctx context.Context, pool *pgxpool.Pool, userID, jobID string, actualFen int64) (*TaskBill, error) {
	return finalizeBill(ctx, pool, userID, jobID, actualFen, "forfeit")
}

func finalizeBill(ctx context.Context, pool *pgxpool.Pool, userID, jobID string, actualFen int64, targetStatus string) (*TaskBill, error) {
	if actualFen < 0 {
		return nil, ErrInvalidAmount
	}
	tx, err := funding.Begin(ctx, pool, userID)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	var bill TaskBill
	var actualNull *int64
	var settledAt *time.Time
	err = tx.QueryRow(ctx, `
SELECT id, user_id, job_id, status, frozen_fen, actual_fen, note, created_at, settled_at
FROM task_bills WHERE job_id = $1 AND user_id = $2 FOR UPDATE`, jobID, userID).Scan(
		&bill.ID, &bill.UserID, &bill.JobID, &bill.Status, &bill.FrozenFen,
		&actualNull, &bill.Note, &bill.CreatedAt, &settledAt,
	)
	if err == pgx.ErrNoRows {
		return nil, ErrBillNotFound
	}
	if err != nil {
		return nil, err
	}
	bill.ActualFen = actualNull
	bill.SettledAt = settledAt

	// Idempotency.
	if targetStatus == "settled" && bill.Status == "settled" {
		return &bill, nil
	}
	if targetStatus == "forfeit" && (bill.Status == "forfeit" || bill.Status == "settled") {
		return &bill, nil
	}
	if bill.Status != "running" {
		return nil, ErrBillNotRunning
	}

	charge := actualFen
	if charge > bill.FrozenFen {
		charge = bill.FrozenFen
	}
	refund := bill.FrozenFen - charge

	note := bill.Note
	if strings.HasPrefix(note, "freeze-request:v1:") {
		note = ""
	}
	if actualFen > bill.FrozenFen {
		note = "精准结算（仅冻结核，溢出不扣可用）"
	}

	// available += refund; frozen = max(0, frozen - bill.frozenFen).
	// NEVER set available to zero as a forfeit penalty.
	tag, err := tx.Exec(ctx, `
UPDATE user_wallets
SET available = available + $2,
    frozen = GREATEST(0, frozen - $3),
    updated_at = now()
WHERE user_id = $1`, userID, refund, bill.FrozenFen)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, fmt.Errorf("wallet missing for user %s", userID)
	}

	now := time.Now().UTC()
	_, err = tx.Exec(ctx, `
UPDATE task_bills
SET status = $2, actual_fen = $3, note = $4, settled_at = $5
WHERE id = $1`, bill.ID, targetStatus, charge, note, now)
	if err != nil {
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
	kind := "settle"
	if targetStatus == "forfeit" {
		kind = "forfeit"
	}
	_, err = tx.Exec(ctx, `
INSERT INTO wallet_ledger(id, user_id, kind, amount, balance_available, balance_frozen, ref_id, note)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
		ledID, userID, kind, charge, avail, frz, bill.ID, note)
	if err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	bill.Status = targetStatus
	bill.ActualFen = &charge
	bill.Note = note
	bill.SettledAt = &now
	return &bill, nil
}

// Recharge increments available and writes a ledger row. Same as Credit with
// note "recharge" and no idempotency key.
func Recharge(ctx context.Context, pool *pgxpool.Pool, userID string, amountFen int64) (*Wallet, error) {
	res, err := Credit(ctx, pool, userID, CreditInput{AmountFen: amountFen, Note: "recharge"})
	if err != nil {
		return nil, err
	}
	return res.Wallet, nil
}

func GetBillByJobID(ctx context.Context, pool *pgxpool.Pool, userID, jobID string) (*TaskBill, error) {
	return QueryBill(ctx, pool, userID, jobID)
}

func QueryBill(ctx context.Context, q Querier, userID, jobID string) (*TaskBill, error) {
	var bill TaskBill
	var actualNull *int64
	var settledAt *time.Time
	err := q.QueryRow(ctx, `
SELECT id, user_id, job_id, status, frozen_fen, actual_fen, note, created_at, settled_at
FROM task_bills WHERE job_id = $1 AND user_id = $2`, jobID, userID).Scan(
		&bill.ID, &bill.UserID, &bill.JobID, &bill.Status, &bill.FrozenFen,
		&actualNull, &bill.Note, &bill.CreatedAt, &settledAt,
	)
	if err == pgx.ErrNoRows {
		return nil, ErrBillNotFound
	}
	if err != nil {
		return nil, err
	}
	bill.ActualFen = actualNull
	bill.SettledAt = settledAt
	return &bill, nil
}
