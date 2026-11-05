package jobs

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/billing"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/db"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/hpc"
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

func seedUser(t *testing.T, pool *pgxpool.Pool, available int64) string {
	t.Helper()
	ctx := context.Background()
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	uid := "j_" + hex.EncodeToString(b)
	phone := "8" + hex.EncodeToString(b)[:10]
	hash, err := bcrypt.GenerateFromPassword([]byte("testpass"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	_, err = pool.Exec(ctx, `INSERT INTO users(id, phone, password_hash, display_name) VALUES ($1,$2,$3,'jobtest')`,
		uid, phone, string(hash))
	if err != nil {
		t.Fatal(err)
	}
	_, err = pool.Exec(ctx, `INSERT INTO user_wallets(user_id, available, frozen) VALUES ($1,$2,0)`, uid, available)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM plan_confirms WHERE user_id=$1`, uid)
		_, _ = pool.Exec(context.Background(), `DELETE FROM jobs WHERE user_id=$1`, uid)
		_, _ = pool.Exec(context.Background(), `DELETE FROM wallet_ledger WHERE user_id=$1`, uid)
		_, _ = pool.Exec(context.Background(), `DELETE FROM task_bills WHERE user_id=$1`, uid)
		_, _ = pool.Exec(context.Background(), `DELETE FROM user_wallets WHERE user_id=$1`, uid)
		_, _ = pool.Exec(context.Background(), `DELETE FROM sessions WHERE user_id=$1`, uid)
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id=$1`, uid)
	})
	return uid
}

func newSvc(pool *pgxpool.Pool) *Service {
	return &Service{Pool: pool, Adapter: hpc.NewMockAdapter()}
}

// cheapInput avoids compute cost so freeze = ceil(100*1.3)=130.
// CPUs/TimeSec must be >0 to skip defaults; use tiny values that floor to 0 compute...
// ComputeFen = 5 * cpus * (timeSec/3600); with cpus=1 timeSec=1 → 5/3600 ≈ 0.0014 → total 100.0014 → ceil*1.3 = 131.
// So pass pipeline-only via custom: we use CPUs=1 TimeSec=1 and accept FrozenFen from billing.
func cheapInput() CreateInput {
	return CreateInput{PipelineID: "pipe-demo", PipelinePriceFen: 100, CPUs: 1, TimeSec: 1, MemMb: 512}
}

func expectedFrozen(in CreateInput) int64 {
	return billing.FrozenFen(billing.EstimateInput{
		PipelinePriceFen: in.PipelinePriceFen,
		CPUs:             float64(in.CPUs),
		TimeSec:          float64(in.TimeSec),
		TokenEstimateFen: in.TokenEstimateFen,
	})
}

func expectedAccrued(in CreateInput) int64 {
	est := int64(billing.EstimateTotalFen(billing.EstimateInput{
		PipelinePriceFen: in.PipelinePriceFen,
		CPUs:             float64(in.CPUs),
		TimeSec:          float64(in.TimeSec),
		TokenEstimateFen: in.TokenEstimateFen,
	}))
	half := expectedFrozen(in) / 2
	if half < est {
		return half
	}
	return est
}

func TestCreateFreezesAndBillRunning(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedUser(t, pool, 10000)
	svc := newSvc(pool)
	in := cheapInput()
	wantFrozen := expectedFrozen(in)

	start, _ := billing.GetWallet(ctx, pool, uid)
	job, err := svc.CreateAndStart(ctx, uid, in)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if job.Status != "running" {
		t.Fatalf("status=%s want running", job.Status)
	}
	if job.BillID == nil || *job.BillID == "" {
		t.Fatal("expected bill_id")
	}
	if job.ExternalID == "" {
		t.Fatal("expected external_id after submit")
	}
	w, _ := billing.GetWallet(ctx, pool, uid)
	if w.Frozen != wantFrozen {
		t.Fatalf("frozen=%d want %d", w.Frozen, wantFrozen)
	}
	if w.Available != start.Available-wantFrozen {
		t.Fatalf("available=%d want %d", w.Available, start.Available-wantFrozen)
	}
	bill, err := billing.GetBillByJobID(ctx, pool, uid, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if bill.Status != "running" || bill.FrozenFen != wantFrozen {
		t.Fatalf("bill=%+v want frozen %d", bill, wantFrozen)
	}
}

func TestSyncUntilCompletedSettles(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedUser(t, pool, 10000)
	svc := newSvc(pool)
	in := cheapInput()
	wantFrozen := expectedFrozen(in)
	wantCharge := expectedAccrued(in)

	job, err := svc.CreateAndStart(ctx, uid, in)
	if err != nil {
		t.Fatal(err)
	}

	j1, err := svc.Sync(ctx, uid, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if j1.Status != "running" {
		t.Fatalf("after 1st sync status=%s", j1.Status)
	}

	j2, err := svc.Sync(ctx, uid, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if j2.Status != "completed" {
		t.Fatalf("after 2nd sync status=%s log=%s", j2.Status, j2.LogTail)
	}

	bill, err := billing.GetBillByJobID(ctx, pool, uid, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if bill.Status != "settled" {
		t.Fatalf("bill status=%s", bill.Status)
	}
	if bill.ActualFen == nil || *bill.ActualFen != wantCharge {
		t.Fatalf("actual=%v want %d (frozen=%d)", bill.ActualFen, wantCharge, wantFrozen)
	}
	w, _ := billing.GetWallet(ctx, pool, uid)
	wantAvail := int64(10000) - wantCharge
	if w.Frozen != 0 {
		t.Fatalf("frozen=%d want 0", w.Frozen)
	}
	if w.Available != wantAvail {
		t.Fatalf("available=%d want %d", w.Available, wantAvail)
	}
}

func TestCancelWhileRunningForfeits(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedUser(t, pool, 10000)
	svc := newSvc(pool)

	job, err := svc.CreateAndStart(ctx, uid, cheapInput())
	if err != nil {
		t.Fatal(err)
	}
	_, _ = svc.Sync(ctx, uid, job.ID)

	cancelled, err := svc.Cancel(ctx, uid, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if cancelled.Status != "cancelled" {
		t.Fatalf("status=%s", cancelled.Status)
	}
	bill, err := billing.GetBillByJobID(ctx, pool, uid, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if bill.Status != "forfeit" {
		t.Fatalf("bill status=%s want forfeit", bill.Status)
	}
	w, _ := billing.GetWallet(ctx, pool, uid)
	if w.Frozen != 0 {
		t.Fatalf("frozen leak: %d", w.Frozen)
	}
	if w.Available == 0 {
		t.Fatal("forfeit must not zero available")
	}
}

func TestPauseForfeitCapsChargeAndIsIdempotent(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedUser(t, pool, 10000)
	svc := newSvc(pool)
	in := cheapInput()
	frozen := expectedFrozen(in)

	job, err := svc.CreateAndStart(ctx, uid, in)
	if err != nil {
		t.Fatal(err)
	}
	paused, err := svc.PauseForfeit(ctx, job.ID, frozen+5000)
	if err != nil {
		t.Fatal(err)
	}
	if paused.Status != "paused_forfeit" {
		t.Fatalf("status=%s", paused.Status)
	}
	bill, err := billing.GetBillByJobID(ctx, pool, uid, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if bill.Status != "forfeit" || bill.ActualFen == nil || *bill.ActualFen != frozen {
		t.Fatalf("bill=%+v want charge %d", bill, frozen)
	}
	w, _ := billing.GetWallet(ctx, pool, uid)
	if w.Frozen != 0 || w.Available != 10000-frozen {
		t.Fatalf("wallet avail=%d frozen=%d want avail %d frozen 0", w.Available, w.Frozen, 10000-frozen)
	}
	again, err := svc.PauseForfeit(ctx, job.ID, frozen)
	if err != nil {
		t.Fatal(err)
	}
	if again.Status != "paused_forfeit" {
		t.Fatalf("repeat status=%s", again.Status)
	}
	w2, _ := billing.GetWallet(ctx, pool, uid)
	if w2.Available != w.Available || w2.Frozen != 0 {
		t.Fatalf("repeat changed wallet %+v", w2)
	}
}

func TestInsufficientBalanceNoSubmit(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedUser(t, pool, 50)
	svc := newSvc(pool)

	before, _ := billing.GetWallet(ctx, pool, uid)
	job, err := svc.CreateAndStart(ctx, uid, cheapInput())
	if !errors.Is(err, billing.ErrInsufficientBalance) {
		t.Fatalf("want insufficient, got %v", err)
	}
	if job == nil {
		t.Fatal("expected failed job row")
	}
	if job.Status != "failed" {
		t.Fatalf("status=%s want failed", job.Status)
	}
	if job.ExternalID != "" {
		t.Fatalf("must not submit: external_id=%q", job.ExternalID)
	}
	after, _ := billing.GetWallet(ctx, pool, uid)
	if after.Available != before.Available || after.Frozen != before.Frozen {
		t.Fatalf("wallet changed: before=%+v after=%+v", before, after)
	}
}

func TestCreateFillsOmittedCatalogPriceAndCapsActiveJobs(t *testing.T) {
	t.Setenv("MAX_RUNNING_PER_USER", "2")
	pool := testPool(t)
	ctx := context.Background()
	uid := seedUser(t, pool, 100000)
	svc := newSvc(pool)
	in := CreateInput{PipelineID: "bulk-rnaseq-v1", SampleCount: 2, CPUs: 1, TimeSec: 1, MemMb: 512}
	first, err := svc.CreateAndStart(ctx, uid, in)
	if err != nil {
		t.Fatal(err)
	}
	if first.PipelinePriceFen != 1200 {
		t.Fatalf("price=%d want 1200", first.PipelinePriceFen)
	}
	if _, err := svc.CreateAndStart(ctx, uid, in); err != nil {
		t.Fatal(err)
	}
	_, err = svc.CreateAndStart(ctx, uid, in)
	var cap *CapError
	if !errors.As(err, &cap) || cap.Limit != 2 {
		t.Fatalf("want cap 2, got %v", err)
	}
}
