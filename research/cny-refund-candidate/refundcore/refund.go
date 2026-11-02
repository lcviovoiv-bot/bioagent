// Package refundcore is a sealed, offline CNY refund reservation candidate.
// It has no HTTP, provider client, scheduler, production migration hook or
// public activation mechanism. Do not deploy it as a payment implementation.
package refundcore

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"math/big"
	"regexp"
)

var (
	ErrDisabled            = errors.New("refund_candidate_disabled")
	ErrProviderUnavailable = errors.New("refund_provider_contract_unavailable")
	ErrInvalid             = errors.New("refund_invalid")
	ErrConflict            = errors.New("refund_conflict")
	ErrInsufficient        = errors.New("refund_insufficient")
	ErrInvariant           = errors.New("refund_invariant")
)
var identifier = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,180}$`)
var subjectPart = regexp.MustCompile(`^[A-Za-z0-9._-]{1,180}$`)

type Request struct {
	RefundKey, PaymentKey, UserID, RecipientSubject, MerchantRequestID string
	AmountFen                                                          int64
}
type Reservation struct {
	RefundKey, PaymentKey, UserID, MerchantRequestID, Status string
	AmountFen                                                int64
}
type scanner interface{ Scan(...any) error }
type result interface{ RowsAffected() (int64, error) }
type transaction interface {
	QueryRowContext(context.Context, string, ...any) scanner
	ExecContext(context.Context, string, ...any) (result, error)
	Commit() error
	Rollback() error
}
type store interface {
	begin(context.Context) (transaction, error)
}
type sqlStore struct{ db *sql.DB }
type sqlTransaction struct{ tx *sql.Tx }

func (s sqlStore) begin(ctx context.Context) (transaction, error) {
	tx, e := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if e != nil {
		return nil, e
	}
	return sqlTransaction{tx}, nil
}
func (s sqlTransaction) QueryRowContext(ctx context.Context, q string, args ...any) scanner {
	return s.tx.QueryRowContext(ctx, q, args...)
}
func (s sqlTransaction) ExecContext(ctx context.Context, q string, args ...any) (result, error) {
	return s.tx.ExecContext(ctx, q, args...)
}
func (s sqlTransaction) Commit() error   { return s.tx.Commit() }
func (s sqlTransaction) Rollback() error { return s.tx.Rollback() }

// Core is always disabled when constructed by production callers. There is no
// exported setter; tests exercise internals with a fake store. Enabling requires
// a future reviewed change, provider readiness, shared old/new payment identity
// arbitration, DB privileges, immutable schema and a real PostgreSQL audit.
type Core struct {
	store   store
	enabled bool
	epoch   string
}

func NewDisabled(db *sql.DB) *Core { return &Core{store: sqlStore{db: db}} }
func (c *Core) Reserve(ctx context.Context, in Request) (Reservation, error) {
	if c == nil || !c.enabled || c.store == nil || !subjectPart.MatchString(c.epoch) {
		return Reservation{}, ErrDisabled
	}
	return c.reserve(ctx, in)
}

// Dispatch is intentionally unavailable until the actual provider product's
// identity scope, idempotency, evidence and readiness have been reviewed.
func (c *Core) ClaimDispatch(context.Context, string) error       { return ErrProviderUnavailable }
func (c *Core) ApplyProviderResult(context.Context, string) error { return ErrProviderUnavailable }

const lockPaymentAuthority = `SELECT instance_id FROM payment_authority WHERE singleton=1 FOR SHARE`
const lockRefundAuthority = `SELECT enabled,writer_epoch FROM cny_refund_authority WHERE singleton=1 FOR SHARE`
const lockPayment = `SELECT user_id,ledger_instance_id,recipient_subject,amount_fen FROM cny_payment_credits WHERE payment_key=$1 FOR UPDATE`
const lockRefund = `SELECT refund_key,payment_key,user_id,merchant_request_id,status,amount_fen FROM cny_refunds WHERE refund_key=$1 FOR UPDATE`
const sumRefunds = `SELECT COALESCE(SUM(amount_fen::numeric),0)::text FROM cny_refunds WHERE payment_key=$1 AND status IN ('reserved','dispatch_claimed','unknown','processing','succeeded')`
const insertRefund = `INSERT INTO cny_refunds(refund_key,payment_key,user_id,merchant_request_id,amount_fen,status,hold_ledger_id) VALUES($1,$2,$3,$4,$5,'reserved',$6) ON CONFLICT DO NOTHING`

// Refund INSERT's wallet FK may already hold KEY SHARE. NO KEY UPDATE is
// sufficient for non-key balance changes and avoids lock-upgrade deadlocks
// between different payments for the same wallet.
const lockWallet = `SELECT available_fen,refund_held_fen FROM cny_wallets WHERE user_id=$1 FOR NO KEY UPDATE`
const updateWallet = `UPDATE cny_wallets SET available_fen=available_fen-$2,refund_held_fen=refund_held_fen+$2 WHERE user_id=$1 AND available_fen >= $2 AND refund_held_fen <= 9223372036854775807-$2`
// Cast before negation: PostgreSQL cannot resolve unary minus on an unknown
// parameter (including a quoted value sent using the simple protocol).
const insertHold = `INSERT INTO cny_wallet_ledger(id,user_id,payment_key,refund_key,kind,amount_fen,delta_available_fen,delta_refund_held_fen) VALUES($1,$2,$3,$4,'refund_hold',$5,-($5::bigint),$5)`
const insertClaim = `INSERT INTO cny_refund_dispatch_claims(refund_key,merchant_request_id) VALUES($1,$2)`
const updateClaimed = `UPDATE cny_refunds SET status='dispatch_claimed' WHERE refund_key=$1 AND status='reserved'`
const updateUnknown = `UPDATE cny_refunds SET status='unknown' WHERE refund_key=$1 AND status='dispatch_claimed'`

func (c *Core) reserve(ctx context.Context, in Request) (Reservation, error) {
	if !identifier.MatchString(in.RefundKey) || !identifier.MatchString(in.PaymentKey) || !subjectPart.MatchString(in.UserID) || !identifier.MatchString(in.MerchantRequestID) || in.AmountFen <= 0 || in.AmountFen > 5000000 {
		return Reservation{}, ErrInvalid
	}
	tx, e := c.store.begin(ctx)
	if e != nil {
		return Reservation{}, e
	}
	defer tx.Rollback()
	var instance, epoch string
	var enabled bool
	if e = tx.QueryRowContext(ctx, lockPaymentAuthority).Scan(&instance); e != nil {
		return Reservation{}, e
	}
	if e = tx.QueryRowContext(ctx, lockRefundAuthority).Scan(&enabled, &epoch); e != nil {
		return Reservation{}, e
	}
	if !enabled || epoch != c.epoch || !subjectPart.MatchString(instance) {
		return Reservation{}, ErrDisabled
	}
	var user, payInstance, subject string
	var paid int64
	if e = tx.QueryRowContext(ctx, lockPayment, in.PaymentKey).Scan(&user, &payInstance, &subject, &paid); e != nil {
		return Reservation{}, e
	}
	if user != in.UserID || payInstance != instance || subject != "control:"+instance+":"+user || subject != in.RecipientSubject || paid < 100 || paid > 5000000 || in.AmountFen > paid {
		return Reservation{}, ErrConflict
	}
	existing, found, e := readRefund(ctx, tx, in.RefundKey)
	if e != nil {
		return Reservation{}, e
	}
	if found {
		if !matches(existing, in) {
			return Reservation{}, ErrConflict
		}
		if e = tx.Commit(); e != nil {
			return Reservation{}, e
		}
		return existing, nil
	}
	var raw string
	if e = tx.QueryRowContext(ctx, sumRefunds, in.PaymentKey).Scan(&raw); e != nil {
		return Reservation{}, e
	}
	used, ok := new(big.Int).SetString(raw, 10)
	if !ok || used.Sign() < 0 {
		return Reservation{}, ErrInvariant
	}
	total := new(big.Int).Add(used, big.NewInt(in.AmountFen))
	if total.Cmp(big.NewInt(paid)) > 0 {
		return Reservation{}, ErrInsufficient
	}
	var id [16]byte
	if _, e = rand.Read(id[:]); e != nil {
		return Reservation{}, e
	}
	inserted, e := tx.ExecContext(ctx, insertRefund, in.RefundKey, in.PaymentKey, in.UserID, in.MerchantRequestID, in.AmountFen, hex.EncodeToString(id[:]))
	if e != nil {
		return Reservation{}, e
	}
	n, e := inserted.RowsAffected()
	if e != nil {
		return Reservation{}, e
	}
	if n == 0 {
		existing, found, e = readRefund(ctx, tx, in.RefundKey)
		if e != nil {
			return Reservation{}, e
		}
		if !found || !matches(existing, in) {
			return Reservation{}, ErrConflict
		}
		if e = tx.Commit(); e != nil {
			return Reservation{}, e
		}
		return existing, nil
	}
	if n != 1 {
		return Reservation{}, ErrInvariant
	}
	var available, held int64
	if e = tx.QueryRowContext(ctx, lockWallet, in.UserID).Scan(&available, &held); e != nil {
		return Reservation{}, e
	}
	if available < in.AmountFen || held < 0 {
		return Reservation{}, ErrInsufficient
	}
	updated, e := tx.ExecContext(ctx, updateWallet, in.UserID, in.AmountFen)
	if e != nil {
		return Reservation{}, e
	}
	n, e = updated.RowsAffected()
	if e != nil {
		return Reservation{}, e
	}
	if n != 1 {
		return Reservation{}, ErrInvariant
	}
	hold, e := tx.ExecContext(ctx, insertHold, hex.EncodeToString(id[:]), in.UserID, in.PaymentKey, in.RefundKey, in.AmountFen)
	if e != nil {
		return Reservation{}, e
	}
	n, e = hold.RowsAffected()
	if e != nil {
		return Reservation{}, e
	}
	if n != 1 {
		return Reservation{}, ErrInvariant
	}
	if e = tx.Commit(); e != nil {
		return Reservation{}, e
	}
	return Reservation{in.RefundKey, in.PaymentKey, in.UserID, in.MerchantRequestID, "reserved", in.AmountFen}, nil
}
func readRefund(ctx context.Context, tx transaction, key string) (Reservation, bool, error) {
	var r Reservation
	e := tx.QueryRowContext(ctx, lockRefund, key).Scan(&r.RefundKey, &r.PaymentKey, &r.UserID, &r.MerchantRequestID, &r.Status, &r.AmountFen)
	if errors.Is(e, sql.ErrNoRows) {
		return Reservation{}, false, nil
	}
	if e != nil {
		return Reservation{}, false, e
	}
	return r, true, nil
}
func matches(r Reservation, in Request) bool {
	return r.RefundKey == in.RefundKey && r.PaymentKey == in.PaymentKey && r.UserID == in.UserID && r.MerchantRequestID == in.MerchantRequestID && r.AmountFen == in.AmountFen
}

// transition is deliberately private and unreachable through the disabled
// public API. It supports real-DB tests of the durable claim and unknown-hold
// semantics without any provider client, network dispatch, or terminal result.
func (c *Core) transition(ctx context.Context, paymentKey, refundKey, action string) error {
	if c == nil || !c.enabled || c.store == nil || !subjectPart.MatchString(c.epoch) {
		return ErrDisabled
	}
	if !identifier.MatchString(paymentKey) || !identifier.MatchString(refundKey) || (action != "claim" && action != "unknown") {
		return ErrInvalid
	}
	tx, e := c.store.begin(ctx)
	if e != nil {
		return e
	}
	defer tx.Rollback()
	var instance, epoch string
	var enabled bool
	if e = tx.QueryRowContext(ctx, lockPaymentAuthority).Scan(&instance); e != nil {
		return e
	}
	if e = tx.QueryRowContext(ctx, lockRefundAuthority).Scan(&enabled, &epoch); e != nil {
		return e
	}
	if !enabled || epoch != c.epoch || !subjectPart.MatchString(instance) {
		return ErrDisabled
	}
	var user, payInstance, subject string
	var paid int64
	if e = tx.QueryRowContext(ctx, lockPayment, paymentKey).Scan(&user, &payInstance, &subject, &paid); e != nil {
		return e
	}
	if !subjectPart.MatchString(user) || payInstance != instance || subject != "control:"+instance+":"+user || paid < 100 || paid > 5000000 {
		return ErrConflict
	}
	r, found, e := readRefund(ctx, tx, refundKey)
	if e != nil {
		return e
	}
	if !found || r.PaymentKey != paymentKey || r.UserID != user || r.AmountFen <= 0 || r.AmountFen > paid {
		return ErrConflict
	}
	if action == "claim" && r.Status == "dispatch_claimed" {
		return tx.Commit()
	}
	if action == "unknown" && r.Status == "unknown" {
		return tx.Commit()
	}
	var outcome result
	if action == "claim" && r.Status == "reserved" {
		outcome, e = tx.ExecContext(ctx, insertClaim, r.RefundKey, r.MerchantRequestID)
		if e != nil {
			return e
		}
		if n, err := outcome.RowsAffected(); err != nil {
			return err
		} else if n != 1 {
			return ErrInvariant
		}
		outcome, e = tx.ExecContext(ctx, updateClaimed, r.RefundKey)
	} else if action == "unknown" && r.Status == "dispatch_claimed" {
		outcome, e = tx.ExecContext(ctx, updateUnknown, r.RefundKey)
	} else {
		return ErrConflict
	}
	if e != nil {
		return e
	}
	if n, err := outcome.RowsAffected(); err != nil {
		return err
	} else if n != 1 {
		return ErrInvariant
	}
	return tx.Commit()
}
