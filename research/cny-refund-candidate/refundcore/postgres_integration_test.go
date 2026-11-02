//go:build cny_refund_postgres

package refundcore

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
)

var testDBName = regexp.MustCompile(`^codex_refund_it_[a-z0-9_]{1,40}$`)

func isolatedDB(t *testing.T) (*sql.DB, *Core) {
	t.Helper()
	if os.Getenv("CNY_REFUND_PG_ACK") != "DISPOSABLE_LOOPBACK_ONLY" {
		t.Fatal("explicit disposable DB acknowledgement required")
	}
	raw := os.Getenv("CNY_REFUND_PG_URL")
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "postgresql" || u.Hostname() != "127.0.0.1" || u.User == nil || u.RawQuery != "" || u.Fragment != "" || !testDBName.MatchString(strings.TrimPrefix(u.Path, "/")) {
		t.Fatal("disposable loopback PostgreSQL URL required")
	}
	cfg, err := pgx.ParseConfig(raw)
	if err != nil {
		t.Fatal("invalid PostgreSQL fixture configuration")
	}
	if cfg.Host != "127.0.0.1" || cfg.Database != strings.TrimPrefix(u.Path, "/") {
		t.Fatal("parsed fixture target mismatch")
	}
	if cfg.RuntimeParams == nil {
		cfg.RuntimeParams = map[string]string{}
	}
	cfg.RuntimeParams["statement_timeout"] = "30000"
	cfg.RuntimeParams["lock_timeout"] = "10000"
	cfg.ConnectTimeout = 5 * time.Second
	cfg.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	admin := sql.OpenDB(stdlib.GetConnector(*cfg))
	admin.SetMaxOpenConns(2)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	var dbname string
	if err = admin.QueryRowContext(ctx, "SELECT current_database()").Scan(&dbname); err != nil || dbname != strings.TrimPrefix(u.Path, "/") {
		t.Fatal("test database mismatch")
	}
	var entropy [12]byte
	if _, err = rand.Read(entropy[:]); err != nil {
		t.Fatal(err)
	}
	schema := "cr_go_it_" + hex.EncodeToString(entropy[:])
	if _, err = admin.ExecContext(ctx, `CREATE SCHEMA "`+schema+`"`); err != nil {
		t.Fatal("cannot create disposable schema")
	}
	t.Cleanup(func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if !regexp.MustCompile(`^cr_go_it_[0-9a-f]{24}$`).MatchString(schema) {
			t.Error("invalid cleanup schema")
			return
		}
		if _, e := admin.ExecContext(cleanup, `DROP SCHEMA "`+schema+`" CASCADE`); e != nil {
			t.Error("failed to remove owned test schema")
		}
		var remaining int
		if e := admin.QueryRowContext(cleanup, `SELECT count(*) FROM pg_namespace WHERE nspname=$1`, schema).Scan(&remaining); e != nil || remaining != 0 {
			t.Error("test schema cleanup not verified")
		}
		admin.Close()
	})
	cfg.RuntimeParams["search_path"] = schema + ",pg_catalog"
	db := sql.OpenDB(stdlib.GetConnector(*cfg))
	db.SetMaxOpenConns(12)
	t.Cleanup(func() { db.Close() })
	bootstrap := `CREATE TABLE users(id TEXT PRIMARY KEY); CREATE TABLE payment_authority(singleton SMALLINT PRIMARY KEY,instance_id TEXT NOT NULL); INSERT INTO users VALUES('u1'); INSERT INTO payment_authority VALUES(1,'inst'); CREATE TABLE user_wallets(user_id TEXT PRIMARY KEY,available BIGINT NOT NULL); INSERT INTO user_wallets VALUES('u1',98765);`
	if _, err = db.ExecContext(ctx, bootstrap); err != nil {
		t.Fatal("fixture bootstrap failed")
	}
	ddl, err := os.ReadFile(filepath.Join("..", "schema", "cny_refund_candidate.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.ExecContext(ctx, string(ddl)); err != nil {
		t.Fatal("candidate schema failed")
	}
	if _, err = db.ExecContext(ctx, `UPDATE cny_refund_authority SET enabled=true,writer_epoch='it_epoch' WHERE singleton=1;
INSERT INTO cny_wallets(user_id,available_fen,task_held_fen) VALUES('u1',875,125);
INSERT INTO cny_wallet_ledger(id,user_id,payment_key,kind,amount_fen,delta_available_fen,delta_refund_held_fen) VALUES('credit1','u1','payment:1','payment_credit',1000,1000,0);
INSERT INTO cny_payment_credits(payment_key,user_id,ledger_instance_id,recipient_subject,amount_fen,provider,merchant_id,provider_transaction_id,credit_ledger_id) VALUES('payment:1','u1','inst','control:inst:u1',1000,'wechat','it_merchant','it_tx1','credit1');`); err != nil {
		t.Fatal("fixture seed failed")
	}
	// Private factory exists only in this build-tagged test; no production setter.
	return db, newPGTestCore(db)
}
func newPGTestCore(db *sql.DB) *Core {
	return &Core{store: sqlStore{db: db}, enabled: true, epoch: "it_epoch"}
}

type testBarrier struct {
	mu    sync.Mutex
	count int
	ready chan struct{}
}

func (b *testBarrier) wait(ctx context.Context) error {
	b.mu.Lock()
	b.count++
	if b.count == 2 {
		close(b.ready)
	}
	b.mu.Unlock()
	select {
	case <-b.ready:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(10 * time.Second):
		return errors.New("test barrier timed out")
	}
}

type barrierStore struct {
	db          *sql.DB
	gate        *testBarrier
	query, exec string
}

func (s barrierStore) begin(ctx context.Context) (transaction, error) {
	tx, e := (sqlStore{db: s.db}).begin(ctx)
	if e != nil {
		return nil, e
	}
	return barrierTx{transaction: tx, gate: s.gate, query: s.query, exec: s.exec}, nil
}

type barrierTx struct {
	transaction
	gate        *testBarrier
	query, exec string
}
type errorScanner struct{ err error }

func (r errorScanner) Scan(...any) error { return r.err }
func (t barrierTx) QueryRowContext(ctx context.Context, q string, args ...any) scanner {
	if q == t.query {
		if e := t.gate.wait(ctx); e != nil {
			return errorScanner{e}
		}
	}
	return t.transaction.QueryRowContext(ctx, q, args...)
}
func (t barrierTx) ExecContext(ctx context.Context, q string, args ...any) (result, error) {
	if q == t.exec {
		if e := t.gate.wait(ctx); e != nil {
			return nil, e
		}
	}
	return t.transaction.ExecContext(ctx, q, args...)
}
func seedSecondPayment(t *testing.T, db *sql.DB) {
	t.Helper()
	_, e := db.Exec(`BEGIN; UPDATE cny_wallets SET available_fen=available_fen+1000 WHERE user_id='u1'; INSERT INTO cny_wallet_ledger(id,user_id,payment_key,kind,amount_fen,delta_available_fen,delta_refund_held_fen) VALUES('credit2','u1','payment:2','payment_credit',1000,1000,0); INSERT INTO cny_payment_credits(payment_key,user_id,ledger_instance_id,recipient_subject,amount_fen,provider,merchant_id,provider_transaction_id,credit_ledger_id) VALUES('payment:2','u1','inst','control:inst:u1',1000,'wechat','it_merchant','it_tx2','credit2'); COMMIT;`)
	if e != nil {
		t.Fatal("second synthetic credit seed failed")
	}
}
func pgRequest(key, payment string, amount int64) Request {
	return Request{RefundKey: key, PaymentKey: payment, UserID: "u1", RecipientSubject: "control:inst:u1", MerchantRequestID: "merchant_" + key, AmountFen: amount}
}
func pgCounts(t *testing.T, db *sql.DB) (int64, int64, int, int) {
	t.Helper()
	var a, h int64
	var refunds, holds int
	var taskHeld int64
	if e := db.QueryRow(`SELECT available_fen,refund_held_fen,task_held_fen,(SELECT count(*) FROM cny_refunds),(SELECT count(*) FROM cny_wallet_ledger WHERE kind='refund_hold') FROM cny_wallets WHERE user_id='u1'`).Scan(&a, &h, &taskHeld, &refunds, &holds); e != nil {
		t.Fatal(e)
	}
	if taskHeld != 125 {
		t.Fatal("refund touched task hold")
	}
	return a, h, refunds, holds
}
func assertCounts(t *testing.T, db *sql.DB, a, h int64, r, l int) {
	t.Helper()
	aa, hh, rr, ll := pgCounts(t, db)
	if aa != a || hh != h || rr != r || ll != l {
		t.Fatalf("unexpected wallet/refund/ledger counts: %d %d %d %d", aa, hh, rr, ll)
	}
}
func TestPGReserveReplayRollbackAndLegacyUntouched(t *testing.T) {
	db, c := isolatedDB(t)
	ctx := context.Background()
	req := pgRequest("refund1", "payment:1", 400)
	if _, e := NewDisabled(db).Reserve(ctx, req); !errors.Is(e, ErrDisabled) {
		t.Fatal("public core must remain disabled")
	}
	if _, e := c.Reserve(ctx, req); e != nil {
		t.Fatal(e)
	}
	if _, e := c.Reserve(ctx, req); e != nil {
		t.Fatal(e)
	}
	assertCounts(t, db, 475, 400, 1, 1)
	var amount, availableDelta, heldDelta int64
	if e := db.QueryRow(`SELECT amount_fen,delta_available_fen,delta_refund_held_fen FROM cny_wallet_ledger WHERE refund_key=$1 AND kind='refund_hold'`, req.RefundKey).Scan(&amount, &availableDelta, &heldDelta); e != nil {
		t.Fatal(e)
	}
	if amount != 400 || availableDelta != -400 || heldDelta != 400 {
		t.Fatalf("unexpected hold ledger amounts: %d %d %d", amount, availableDelta, heldDelta)
	}
	changed := req
	changed.AmountFen = 401
	if _, e := c.Reserve(ctx, changed); !errors.Is(e, ErrConflict) {
		t.Fatalf("changed replay: %v", e)
	}
	if _, e := db.Exec(`CREATE FUNCTION test_fail_hold() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.kind='refund_hold' THEN RAISE EXCEPTION 'test failure'; END IF; RETURN NEW; END; $$; CREATE TRIGGER test_fail_hold BEFORE INSERT ON cny_wallet_ledger FOR EACH ROW EXECUTE FUNCTION test_fail_hold();`); e != nil {
		t.Fatal(e)
	}
	if _, e := c.Reserve(ctx, pgRequest("refund2", "payment:1", 100)); e == nil {
		t.Fatal("simulated ledger failure must abort")
	}
	assertCounts(t, db, 475, 400, 1, 1)
	var legacy int64
	if e := db.QueryRow(`SELECT available FROM user_wallets WHERE user_id='u1'`).Scan(&legacy); e != nil || legacy != 98765 {
		t.Fatal("legacy balance changed")
	}
}
func TestPGConcurrentSamePaymentQuota(t *testing.T) {
	db, c := isolatedDB(t)
	seedSecondPayment(t, db)
	ctx := context.Background()
	var wg sync.WaitGroup
	errs := make(chan error, 5)
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, e := c.Reserve(ctx, pgRequest(fmt.Sprintf("r%d", i), "payment:1", 300))
			errs <- e
		}(i)
	}
	wg.Wait()
	close(errs)
	ok, insufficient := 0, 0
	for e := range errs {
		if e == nil {
			ok++
		} else if errors.Is(e, ErrInsufficient) {
			insufficient++
		} else {
			t.Fatalf("unexpected concurrent error: %v", e)
		}
	}
	if ok != 3 || insufficient != 2 {
		t.Fatalf("unexpected result counts %d/%d", ok, insufficient)
	}
	assertCounts(t, db, 975, 900, 3, 3)
}
func TestPGConcurrentSameKeyReplay(t *testing.T) {
	db, c := isolatedDB(t)
	var wg sync.WaitGroup
	errs := make(chan error, 5)
	req := pgRequest("same", "payment:1", 200)
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); _, e := c.Reserve(context.Background(), req); errs <- e }()
	}
	wg.Wait()
	close(errs)
	for e := range errs {
		if e != nil {
			t.Fatal(e)
		}
	}
	assertCounts(t, db, 675, 200, 1, 1)
}
func TestPGDifferentPaymentsSameWallet(t *testing.T) {
	db, c := isolatedDB(t)
	seedSecondPayment(t, db)
	c.store = barrierStore{db: db, gate: &testBarrier{ready: make(chan struct{})}, query: lockWallet}
	var wg sync.WaitGroup
	errs := make(chan error, 2)
	for i, payment := range []string{"payment:1", "payment:2"} {
		wg.Add(1)
		go func(i int, payment string) {
			defer wg.Done()
			_, e := c.Reserve(context.Background(), pgRequest(fmt.Sprintf("separate%d", i), payment, 500))
			errs <- e
		}(i, payment)
	}
	wg.Wait()
	close(errs)
	for e := range errs {
		if e != nil {
			t.Fatal(e)
		}
	}
	assertCounts(t, db, 875, 1000, 2, 2)
}
func TestPGCrossPaymentSameRefundKey(t *testing.T) {
	db, c := isolatedDB(t)
	seedSecondPayment(t, db)
	c.store = barrierStore{db: db, gate: &testBarrier{ready: make(chan struct{})}, exec: insertRefund}
	var wg sync.WaitGroup
	errs := make(chan error, 2)
	for _, payment := range []string{"payment:1", "payment:2"} {
		wg.Add(1)
		go func(payment string) {
			defer wg.Done()
			_, e := c.Reserve(context.Background(), pgRequest("cross-key", payment, 200))
			errs <- e
		}(payment)
	}
	wg.Wait()
	close(errs)
	ok, conflict := 0, 0
	for e := range errs {
		if e == nil {
			ok++
		} else if errors.Is(e, ErrConflict) {
			conflict++
		} else {
			t.Fatalf("unexpected conflict result: %v", e)
		}
	}
	if ok != 1 || conflict != 1 {
		t.Fatalf("unexpected key race result %d/%d", ok, conflict)
	}
	assertCounts(t, db, 1675, 200, 1, 1)
}
func TestPGClaimUnknownRetainsHoldWithoutProvider(t *testing.T) {
	db, c := isolatedDB(t)
	seedSecondPayment(t, db)
	ctx := context.Background()
	req := pgRequest("unknown1", "payment:1", 300)
	if _, e := c.Reserve(ctx, req); e != nil {
		t.Fatal(e)
	}
	if e := c.transition(ctx, req.PaymentKey, req.RefundKey, "claim"); e != nil {
		t.Fatal(e)
	}
	if e := c.transition(ctx, req.PaymentKey, req.RefundKey, "unknown"); e != nil {
		t.Fatal(e)
	}
	if e := c.transition(ctx, req.PaymentKey, req.RefundKey, "unknown"); e != nil {
		t.Fatal(e)
	}
	if e := c.transition(ctx, req.PaymentKey, req.RefundKey, "claim"); !errors.Is(e, ErrConflict) {
		t.Fatal("unknown may not return to claim")
	}
	if e := c.ApplyProviderResult(ctx, req.RefundKey); !errors.Is(e, ErrProviderUnavailable) {
		t.Fatal("provider path must remain closed")
	}
	if _, e := c.Reserve(ctx, pgRequest("after_unknown", "payment:1", 800)); !errors.Is(e, ErrInsufficient) {
		t.Fatal("unknown amount must still occupy payment quota")
	}
	var status string
	var claims int
	if e := db.QueryRow(`SELECT status,(SELECT count(*) FROM cny_refund_dispatch_claims WHERE refund_key='unknown1') FROM cny_refunds WHERE refund_key='unknown1'`).Scan(&status, &claims); e != nil || status != "unknown" || claims != 1 {
		t.Fatal("claim/unknown not durable")
	}
	assertCounts(t, db, 1575, 300, 1, 1)
}
func TestPGDeferredConstraintsRejectMissingAndCrossBoundHold(t *testing.T) {
	db, _ := isolatedDB(t)
	ctx := context.Background()
	tx, e := db.BeginTx(ctx, nil)
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	if _, e = tx.Exec(`INSERT INTO cny_refunds(refund_key,payment_key,user_id,merchant_request_id,amount_fen,status,hold_ledger_id) VALUES('missing','payment:1','u1','request_missing',100,'reserved','no_hold')`); e != nil {
		t.Fatal(e)
	}
	if e = tx.Commit(); e == nil {
		t.Fatal("refund without hold must fail at commit")
	}
	tx, e = db.BeginTx(ctx, nil)
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	_, e = tx.Exec(`INSERT INTO cny_refunds(refund_key,payment_key,user_id,merchant_request_id,amount_fen,status,hold_ledger_id) VALUES('cross_a','payment:1','u1','request_a',100,'reserved','hold_a'),('cross_b','payment:1','u1','request_b',100,'reserved','hold_b'); INSERT INTO cny_wallet_ledger(id,user_id,payment_key,refund_key,kind,amount_fen,delta_available_fen,delta_refund_held_fen) VALUES('hold_a','u1','payment:1','cross_b','refund_hold',100,-100,100),('hold_b','u1','payment:1','cross_a','refund_hold',100,-100,100);`)
	if e != nil {
		t.Fatal(e)
	}
	if e = tx.Commit(); e == nil {
		t.Fatal("cross-bound holds must fail at commit")
	}
	assertCounts(t, db, 875, 0, 0, 0)
}
