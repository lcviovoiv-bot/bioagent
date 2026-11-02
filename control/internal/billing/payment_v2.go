package billing

import (
	"context"
	"errors"
	"os"
	"regexp"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var ErrPaymentUnavailable = errors.New("payment_authority_unavailable")
var ErrPaymentConflict = errors.New("payment_receipt_conflict")
var paymentIdentifier = regexp.MustCompile(`^[A-Za-z0-9._-]{1,200}$`)
var paymentKeyPattern = regexp.MustCompile(`^[A-Za-z0-9:._-]{1,200}$`)

type PaymentBinding struct {
	ProtocolVersion  int    `json:"protocolVersion"`
	LedgerInstanceID string `json:"ledgerInstanceId"`
	RecipientUserID  string `json:"recipientUserId"`
	RecipientSubject string `json:"recipientSubject"`
}

type PaymentCreditInput struct {
	PaymentBinding
	PaymentKey            string `json:"paymentKey"`
	AmountFen             int64  `json:"amountFen"`
	Currency              string `json:"currency"`
	Mode                  string `json:"mode"`
	Provider              string `json:"provider"`
	MerchantID            string `json:"merchantId"`
	ProviderTransactionID string `json:"providerTransactionId"`
}

type PaymentReceipt struct {
	PaymentCreditInput
	LedgerID    string    `json:"ledgerId"`
	WriterEpoch string    `json:"writerEpoch"`
	CreatedAt   time.Time `json:"createdAt"`
}

func paymentSubject(instance, userID string) string { return "control:" + instance + ":" + userID }

func validatePaymentBinding(b PaymentBinding) bool {
	return b.ProtocolVersion == 2 && paymentIdentifier.MatchString(b.LedgerInstanceID) &&
		paymentIdentifier.MatchString(b.RecipientUserID) && b.RecipientSubject == paymentSubject(b.LedgerInstanceID, b.RecipientUserID)
}

func validatePaymentCredit(in PaymentCreditInput) bool {
	return validatePaymentBinding(in.PaymentBinding) && paymentKeyPattern.MatchString(in.PaymentKey) &&
		in.AmountFen >= 100 && in.AmountFen <= 5_000_000 && in.Currency == "CNY" && in.Mode == "live" &&
		(in.Provider == "wechat" || in.Provider == "alipay" || in.Provider == "unionpay") &&
		paymentIdentifier.MatchString(in.MerchantID) && paymentIdentifier.MatchString(in.ProviderTransactionID)
}

// Keep the SHARE row lock until COMMIT. Operational epoch changes must UPDATE
// this same row; FOR KEY SHARE would not exclude non-key epoch changes.
func paymentAuthority(ctx context.Context, tx pgx.Tx) (string, string, error) {
	expected := os.Getenv("BIOAGENT_PAYMENT_WRITER_EPOCH")
	if !paymentIdentifier.MatchString(expected) {
		return "", "", ErrPaymentUnavailable
	}
	var instance, epoch string
	var enabled bool
	err := tx.QueryRow(ctx, `SELECT instance_id,active_writer_epoch,credits_enabled FROM payment_authority WHERE singleton=1 FOR SHARE`).Scan(&instance, &epoch, &enabled)
	if err != nil {
		return "", "", err
	}
	if !enabled || epoch != expected || !paymentIdentifier.MatchString(instance) {
		return "", "", ErrPaymentUnavailable
	}
	return instance, epoch, nil
}

func ResolvePaymentRecipient(ctx context.Context, pool *pgxpool.Pool, userID string) (*PaymentBinding, error) {
	if !paymentIdentifier.MatchString(userID) {
		return nil, ErrUserNotFound
	}
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	instance, _, err := paymentAuthority(ctx, tx)
	if err != nil {
		return nil, err
	}
	var exists bool
	err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM user_wallets WHERE user_id=$1)`, userID).Scan(&exists)
	if err != nil {
		return nil, err
	}
	if !exists {
		return nil, ErrUserNotFound
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &PaymentBinding{2, instance, userID, paymentSubject(instance, userID)}, nil
}

const receiptSelect = `SELECT payment_key,user_id,recipient_subject,ledger_instance_id,amount_fen,currency,mode,provider,merchant_id,provider_transaction_id,ledger_id,writer_epoch,created_at FROM payment_receipts_v2 WHERE payment_key=$1`

func readPaymentReceipt(ctx context.Context, tx pgx.Tx, key string) (*PaymentReceipt, error) {
	r := &PaymentReceipt{}
	err := tx.QueryRow(ctx, receiptSelect, key).Scan(&r.PaymentKey, &r.RecipientUserID, &r.RecipientSubject, &r.LedgerInstanceID, &r.AmountFen, &r.Currency, &r.Mode, &r.Provider, &r.MerchantID, &r.ProviderTransactionID, &r.LedgerID, &r.WriterEpoch, &r.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	r.ProtocolVersion = 2
	return r, nil
}

// Provider signatures are verified by the authenticated BFF before calling this
// service-only operation. No session-facing route can invoke it directly.
func CreditPaymentV2(ctx context.Context, pool *pgxpool.Pool, in PaymentCreditInput) (*PaymentReceipt, bool, error) {
	if !validatePaymentCredit(in) {
		return nil, false, ErrInvalidAmount
	}
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return nil, false, err
	}
	defer tx.Rollback(ctx)
	instance, epoch, err := paymentAuthority(ctx, tx)
	if err != nil {
		return nil, false, err
	}
	if instance != in.LedgerInstanceID {
		return nil, false, ErrPaymentConflict
	}
	ledgerID, err := newID()
	if err != nil {
		return nil, false, err
	}
	tag, err := tx.Exec(ctx, `INSERT INTO payment_receipts_v2(payment_key,user_id,recipient_subject,ledger_instance_id,writer_epoch,amount_fen,currency,mode,provider,merchant_id,provider_transaction_id,ledger_id)
VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`, in.PaymentKey, in.RecipientUserID, in.RecipientSubject, instance, epoch, in.AmountFen, in.Currency, in.Mode, in.Provider, in.MerchantID, in.ProviderTransactionID, ledgerID)
	if err != nil {
		return nil, false, err
	}
	if tag.RowsAffected() == 0 {
		// A separate READ COMMITTED statement observes the winning transaction.
		r, e := readPaymentReceipt(ctx, tx, in.PaymentKey)
		if e != nil {
			return nil, false, e
		}
		if r == nil || r.PaymentCreditInput != in {
			return nil, false, ErrPaymentConflict
		}
		if e = tx.Commit(ctx); e != nil {
			return nil, false, e
		}
		return r, true, nil
	}
	tag, err = tx.Exec(ctx, `UPDATE user_wallets SET available=available+$2,updated_at=now() WHERE user_id=$1`, in.RecipientUserID, in.AmountFen)
	if err != nil {
		return nil, false, err
	}
	if tag.RowsAffected() != 1 {
		return nil, false, ErrUserNotFound
	}
	w, err := walletInTx(ctx, tx, in.RecipientUserID)
	if err != nil {
		return nil, false, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO wallet_ledger(id,user_id,kind,amount,balance_available,balance_frozen,note,idempotency_key,created_at) VALUES($1,$2,'recharge',$3,$4,$5,'verified CNY payment v2',$6,now())`, ledgerID, in.RecipientUserID, in.AmountFen, w.Available, w.Frozen, "payment-v2:"+in.PaymentKey)
	if err != nil {
		return nil, false, err
	}
	r, err := readPaymentReceipt(ctx, tx, in.PaymentKey)
	if err != nil {
		return nil, false, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, false, err
	}
	return r, false, nil
}

func LookupPaymentV2(ctx context.Context, pool *pgxpool.Pool, b PaymentBinding, key string) (*PaymentReceipt, error) {
	if !validatePaymentBinding(b) || !paymentKeyPattern.MatchString(key) {
		return nil, ErrInvalidAmount
	}
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	instance, _, err := paymentAuthority(ctx, tx)
	if err != nil {
		return nil, err
	}
	if instance != b.LedgerInstanceID {
		return nil, ErrPaymentConflict
	}
	r, err := readPaymentReceipt(ctx, tx, key)
	if err != nil {
		return nil, err
	}
	if r != nil && r.PaymentBinding != b {
		return nil, ErrPaymentConflict
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	return r, nil
}
