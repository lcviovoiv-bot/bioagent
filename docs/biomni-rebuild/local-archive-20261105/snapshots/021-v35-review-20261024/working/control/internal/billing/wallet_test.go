package billing

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/db"
)

func testPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("BIOGENIUS_GO_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("BIOGENIUS_GO_TEST_DATABASE_URL required; never fall back to a development or production database")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	pool, err := db.Connect(ctx, url)
	if err != nil {
		t.Skipf("postgres unreachable: %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Skipf("postgres ping failed: %v", err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		pool.Close()
		t.Fatalf("migrate: %v", err)
	}
	t.Cleanup(func() { pool.Close() })
	return pool
}

func seedTestUser(t *testing.T, pool *pgxpool.Pool, available int64) string {
	t.Helper()
	ctx := context.Background()
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	uid := "t_" + hex.EncodeToString(b)
	phone := "9" + hex.EncodeToString(b)[:10]
	hash, err := bcrypt.GenerateFromPassword([]byte("testpass"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	_, err = pool.Exec(ctx, `INSERT INTO users(id, phone, password_hash, display_name) VALUES ($1,$2,$3,'test')`,
		uid, phone, string(hash))
	if err != nil {
		t.Fatal(err)
	}
	_, err = pool.Exec(ctx, `INSERT INTO user_wallets(user_id, available, frozen) VALUES ($1,$2,0)`, uid, available)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM wallet_ledger WHERE user_id=$1`, uid)
		_, _ = pool.Exec(context.Background(), `DELETE FROM task_bills WHERE user_id=$1`, uid)
		_, _ = pool.Exec(context.Background(), `DELETE FROM user_wallets WHERE user_id=$1`, uid)
		_, _ = pool.Exec(context.Background(), `DELETE FROM sessions WHERE user_id=$1`, uid)
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id=$1`, uid)
	})
	return uid
}

func TestFrozenFenEstimate(t *testing.T) {
	// 5 * 2 cpus * (3600/3600) = 10 compute; +100 pipeline +0 token = 110; *1.3 = 143
	got := FrozenFen(EstimateInput{PipelinePriceFen: 100, CPUs: 2, TimeSec: 3600, TokenEstimateFen: 0})
	if got != 143 {
		t.Fatalf("FrozenFen= %d want 143", got)
	}
}

func TestFreezeSuccessAndInsufficient(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()

	uid := seedTestUser(t, pool, 1000)
	bill, err := FreezeForJob(ctx, pool, uid, "job-ok-"+uid[:8], EstimateInput{
		PipelinePriceFen: 100, CPUs: 0, TimeSec: 0, TokenEstimateFen: 0,
	})
	if err != nil {
		t.Fatalf("freeze: %v", err)
	}
	// ceil(100*1.3)=130
	if bill.FrozenFen != 130 {
		t.Fatalf("frozen=%d want 130", bill.FrozenFen)
	}
	w, _ := GetWallet(ctx, pool, uid)
	if w.Available != 1000-130 || w.Frozen != 130 {
		t.Fatalf("wallet after freeze: avail=%d frozen=%d", w.Available, w.Frozen)
	}

	uid2 := seedTestUser(t, pool, 50)
	_, err = FreezeForJob(ctx, pool, uid2, "job-insuf-"+uid2[:8], EstimateInput{
		PipelinePriceFen: 100, CPUs: 0, TimeSec: 0, TokenEstimateFen: 0,
	})
	if err != ErrInsufficientBalance {
		t.Fatalf("want InsufficientBalance, got %v", err)
	}
}

func TestSettleUnderAndOverFrozen(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()

	// under: freeze 130, settle actual 50 → charge 50, refund 80
	uid := seedTestUser(t, pool, 10000)
	jobUnder := "job-under-" + uid[:8]
	bill, err := FreezeForJob(ctx, pool, uid, jobUnder, EstimateInput{PipelinePriceFen: 100})
	if err != nil {
		t.Fatal(err)
	}
	settled, err := SettleBill(ctx, pool, uid, jobUnder, 50)
	if err != nil {
		t.Fatal(err)
	}
	if settled.ActualFen == nil || *settled.ActualFen != 50 {
		t.Fatalf("actual=%v want 50", settled.ActualFen)
	}
	w, _ := GetWallet(ctx, pool, uid)
	// started 10000; froze 130 → avail 9870 frozen 130; settle charge 50 refund 80 → avail 9950 frozen 0
	if w.Available != 9950 || w.Frozen != 0 {
		t.Fatalf("under settle wallet avail=%d frozen=%d want 9950/0", w.Available, w.Frozen)
	}
	_ = bill

	// over: freeze 130, actual 200 → charge 130, note overflow
	uid2 := seedTestUser(t, pool, 10000)
	jobOver := "job-over-" + uid2[:8]
	_, err = FreezeForJob(ctx, pool, uid2, jobOver, EstimateInput{PipelinePriceFen: 100})
	if err != nil {
		t.Fatal(err)
	}
	over, err := SettleBill(ctx, pool, uid2, jobOver, 200)
	if err != nil {
		t.Fatal(err)
	}
	if over.ActualFen == nil || *over.ActualFen != 130 {
		t.Fatalf("over charge=%v want 130", over.ActualFen)
	}
	if over.Note != "精准结算（仅冻结核，溢出不扣可用）" {
		t.Fatalf("note=%q", over.Note)
	}
	w2, _ := GetWallet(ctx, pool, uid2)
	// 10000 - 130 + 0 refund = 9870; frozen 0
	if w2.Available != 9870 || w2.Frozen != 0 {
		t.Fatalf("over settle wallet avail=%d frozen=%d want 9870/0", w2.Available, w2.Frozen)
	}
}

func TestForfeitNeverZerosAvailable(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedTestUser(t, pool, 5000)
	job := "job-forfeit-" + uid[:8]
	_, err := FreezeForJob(ctx, pool, uid, job, EstimateInput{PipelinePriceFen: 100})
	if err != nil {
		t.Fatal(err)
	}
	bill, err := ForfeitBill(ctx, pool, uid, job, 130)
	if err != nil {
		t.Fatal(err)
	}
	if bill.Status != "forfeit" {
		t.Fatalf("status=%s", bill.Status)
	}
	w, _ := GetWallet(ctx, pool, uid)
	if w.Available == 0 {
		t.Fatal("forfeit must NEVER zero available")
	}
	// freeze 130 from 5000 → 4870; forfeit charge 130 refund 0 → still 4870
	if w.Available != 4870 {
		t.Fatalf("avail=%d want 4870", w.Available)
	}
}

func TestSettleIdempotent(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedTestUser(t, pool, 10000)
	job := "job-idem-" + uid[:8]
	_, err := FreezeForJob(ctx, pool, uid, job, EstimateInput{PipelinePriceFen: 100})
	if err != nil {
		t.Fatal(err)
	}
	b1, err := SettleBill(ctx, pool, uid, job, 40)
	if err != nil {
		t.Fatal(err)
	}
	w1, _ := GetWallet(ctx, pool, uid)
	b2, err := SettleBill(ctx, pool, uid, job, 40)
	if err != nil {
		t.Fatal(err)
	}
	w2, _ := GetWallet(ctx, pool, uid)
	if b1.ID != b2.ID || b2.Status != "settled" {
		t.Fatalf("idempotent bill mismatch %+v vs %+v", b1, b2)
	}
	if w1.Available != w2.Available || w1.Frozen != w2.Frozen {
		t.Fatalf("wallet changed on idempotent settle: %+v vs %+v", w1, w2)
	}
}

func TestSettleByJobRefundsRemainder(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedTestUser(t, pool, 5000)
	job := "job-byid-" + uid[:8]
	if _, err := FreezeForJob(ctx, pool, uid, job, EstimateInput{PipelinePriceFen: 100}); err != nil {
		t.Fatal(err)
	}
	bill, err := SettleBillByJob(ctx, pool, job, 50)
	if err != nil {
		t.Fatal(err)
	}
	if bill.Status != "settled" || bill.ActualFen == nil || *bill.ActualFen != 50 {
		t.Fatalf("bill=%+v", bill)
	}
	w, _ := GetWallet(ctx, pool, uid)
	// freeze 130 from 5000 → 4870 frozen 130; settle charge 50 refund 80 → 4950 / 0
	if w.Available != 4950 || w.Frozen != 0 {
		t.Fatalf("wallet avail=%d frozen=%d", w.Available, w.Frozen)
	}
	if w.Available == 0 {
		t.Fatal("settle must not zero available")
	}
}
