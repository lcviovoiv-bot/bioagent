package billing

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestPaymentV2RequiresServiceAndSession(t *testing.T) {
	t.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", "test-only-token")
	mux := http.NewServeMux()
	(&Handler{Pool: &pgxpool.Pool{}}).Register(mux)
	for _, path := range []string{"/v2/internal/wallet/payment-credit", "/v2/internal/wallet/payment-credit/lookup"} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("POST", path, strings.NewReader(`{}`)))
		if w.Code < 400 {
			t.Fatalf("unauthenticated service operation accepted: %s", path)
		}
	}
	r := httptest.NewRequest("GET", "/v2/internal/wallet/payment-recipient", nil)
	r.Header.Set("X-Biogenius-Service-Token", "test-only-token")
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	if w.Code != 401 {
		t.Fatalf("service token alone must not resolve a user: %d", w.Code)
	}
	for _, epoch := range []string{"active", ""} {
		t.Setenv("BIOAGENT_PAYMENT_WRITER_EPOCH", epoch)
		r = httptest.NewRequest("POST", "/v1/internal/wallet/credit", strings.NewReader(`{}`))
		r.Header.Set("X-Biogenius-Service-Token", "test-only-token")
		w = httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != 410 {
			t.Fatalf("v1 payment bypass remains: %d", w.Code)
		}
	}
}

func TestPaymentV2EpochUpdateWaitsForTransaction(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	t.Setenv("BIOAGENT_PAYMENT_WRITER_EPOCH", "lock-test")
	var oldEpoch string
	var oldEnabled bool
	if err := pool.QueryRow(ctx, `SELECT active_writer_epoch,credits_enabled FROM payment_authority WHERE singleton=1`).Scan(&oldEpoch, &oldEnabled); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `UPDATE payment_authority SET active_writer_epoch=$1,credits_enabled=$2 WHERE singleton=1`, oldEpoch, oldEnabled)
	})
	if _, err := pool.Exec(ctx, `UPDATE payment_authority SET active_writer_epoch='lock-test',credits_enabled=true WHERE singleton=1`); err != nil {
		t.Fatal(err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, _, err := paymentAuthority(ctx, tx); err != nil {
		t.Fatal(err)
	}
	bounded, cancel := context.WithTimeout(ctx, 200*time.Millisecond)
	defer cancel()
	_, err = pool.Exec(bounded, `UPDATE payment_authority SET active_writer_epoch='next-lock-test' WHERE singleton=1`)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected authority lock timeout, got %v", err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE payment_authority SET active_writer_epoch='next-lock-test' WHERE singleton=1`); err != nil {
		t.Fatal(err)
	}
}

func TestPaymentV2StrictDecode(t *testing.T) {
	for _, body := range []string{`{"amountFen":1.5}`, `{"phone":"123456789"}`, `{} {}`, strings.Repeat("x", 9000)} {
		var in PaymentCreditInput
		w := httptest.NewRecorder()
		if decodePayment(w, httptest.NewRequest("POST", "/", strings.NewReader(body)), &in) || w.Code != 400 {
			t.Fatalf("accepted malformed body: %d", w.Code)
		}
	}
}

func TestPaymentV2ReceiptsAndAuthority(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	t.Setenv("BIOAGENT_PAYMENT_WRITER_EPOCH", "test-epoch-1")
	var oldEpoch string
	var oldEnabled bool
	if err := pool.QueryRow(ctx, `SELECT active_writer_epoch,credits_enabled FROM payment_authority WHERE singleton=1`).Scan(&oldEpoch, &oldEnabled); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `UPDATE payment_authority SET active_writer_epoch=$1,credits_enabled=$2 WHERE singleton=1`, oldEpoch, oldEnabled)
	})
	if _, err := pool.Exec(ctx, `UPDATE payment_authority SET active_writer_epoch='test-epoch-1',credits_enabled=true WHERE singleton=1`); err != nil {
		t.Fatal(err)
	}
	uid := seedTestUser(t, pool, 0)
	other := seedTestUser(t, pool, 0)
	t.Cleanup(func() {
		if _, err := pool.Exec(ctx, `DELETE FROM payment_receipts_v2 WHERE user_id=ANY($1::text[])`, []string{uid, other}); err != nil {
			t.Error(err)
		}
	})
	b, err := ResolvePaymentRecipient(ctx, pool, uid)
	if err != nil {
		t.Fatal(err)
	}
	in := PaymentCreditInput{PaymentBinding: *b, PaymentKey: "order:" + uid, AmountFen: 10000, Currency: "CNY", Mode: "live", Provider: "wechat", MerchantID: "test-merchant", ProviderTransactionID: "tx-" + uid}
	var wg sync.WaitGroup
	errs := make(chan error, 12)
	for i := 0; i < 12; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); _, _, e := CreditPaymentV2(ctx, pool, in); errs <- e }()
	}
	wg.Wait()
	close(errs)
	for e := range errs {
		if e != nil {
			t.Fatal(e)
		}
	}
	w, err := GetWallet(ctx, pool, uid)
	if err != nil || w.Available != 10000 {
		t.Fatalf("wallet=%+v err=%v", w, err)
	}
	r, replay, err := CreditPaymentV2(ctx, pool, in)
	if err != nil || !replay || r.LedgerID == "" {
		t.Fatalf("replay=%v receipt=%+v err=%v", replay, r, err)
	}
	b2, err := ResolvePaymentRecipient(ctx, pool, other)
	if err != nil {
		t.Fatal(err)
	}
	for _, mutation := range []func(*PaymentCreditInput){func(x *PaymentCreditInput) { x.PaymentBinding = *b2 }, func(x *PaymentCreditInput) { x.AmountFen++ }, func(x *PaymentCreditInput) { x.ProviderTransactionID += "-changed" }, func(x *PaymentCreditInput) { x.PaymentKey += "-new" }} {
		changed := in
		mutation(&changed)
		if _, _, err := CreditPaymentV2(ctx, pool, changed); !errors.Is(err, ErrPaymentConflict) {
			t.Fatalf("expected conflict, got %v", err)
		}
	}
	if _, err := LookupPaymentV2(ctx, pool, *b2, in.PaymentKey); !errors.Is(err, ErrPaymentConflict) {
		t.Fatalf("cross-user lookup: %v", err)
	}
	if _, err := pool.Exec(ctx, `UPDATE users SET phone=$2 WHERE id=$1`, uid, "changed-"+uid); err != nil {
		t.Fatal(err)
	}
	after, err := ResolvePaymentRecipient(ctx, pool, uid)
	if err != nil || *after != *b {
		t.Fatalf("phone changed binding: %+v %v", after, err)
	}
	t.Setenv("BIOAGENT_PAYMENT_WRITER_EPOCH", "test-epoch-2")
	if _, _, err := CreditPaymentV2(ctx, pool, in); !errors.Is(err, ErrPaymentUnavailable) {
		t.Fatalf("stale authority accepted: %v", err)
	}
	if _, err := pool.Exec(ctx, `UPDATE payment_authority SET active_writer_epoch='test-epoch-2' WHERE singleton=1`); err != nil {
		t.Fatal(err)
	}
	if _, replay, err := CreditPaymentV2(ctx, pool, in); err != nil || !replay {
		t.Fatalf("epoch rotation duplicated old receipt: %v %v", replay, err)
	}
	if _, err := pool.Exec(ctx, `UPDATE payment_authority SET credits_enabled=false WHERE singleton=1`); err != nil {
		t.Fatal(err)
	}
	if _, err := LookupPaymentV2(ctx, pool, *b, in.PaymentKey); !errors.Is(err, ErrPaymentUnavailable) {
		t.Fatalf("disabled lookup must not trigger fallback: %v", err)
	}
}
