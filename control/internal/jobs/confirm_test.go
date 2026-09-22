package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/auth"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/billing"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/hpc"
)

func confirmInput() ConfirmInput {
	return ConfirmInput{
		PipelineID:       "plot-agent-v1",
		PipelinePriceFen: 40,
		CPUs:             1,
		MemMb:            1024,
		TimeSec:          3600,
	}
}

func TestConfirmPlanFreezesOnceAndSettles(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedUser(t, pool, 100000)
	svc := newSvc(pool)
	in := confirmInput()
	wantFrozen := billing.ConfirmFrozenFen(billing.EstimateInput{
		PipelinePriceFen: in.PipelinePriceFen,
		CPUs:             float64(in.CPUs),
		TimeSec:          float64(in.TimeSec),
		TokenEstimateFen: billing.ConfirmTokenEstimateFen,
	})

	first, err := svc.ConfirmPlan(ctx, uid, "plan_once", in)
	if err != nil {
		t.Fatal(err)
	}
	if first.Job.PlanID != "plan_once" || first.Job.BillID == nil || first.Bill == nil {
		t.Fatalf("linkage missing: %+v bill=%+v", first.Job, first.Bill)
	}
	if first.Job.Status != "queued" || first.Job.Adapter != "confirm" {
		t.Fatalf("job status=%s adapter=%s", first.Job.Status, first.Job.Adapter)
	}
	if first.Bill.FrozenFen != wantFrozen || first.Bill.Status != "running" || first.Bill.JobID != first.Job.ID {
		t.Fatalf("bill=%+v want frozen %d", first.Bill, wantFrozen)
	}
	if *first.Job.BillID != first.Bill.ID {
		t.Fatalf("job.billId=%s bill.id=%s", *first.Job.BillID, first.Bill.ID)
	}

	second, err := svc.ConfirmPlan(ctx, uid, "plan_once", in)
	if err != nil {
		t.Fatal(err)
	}
	if second.Job.ID != first.Job.ID || second.Bill.ID != first.Bill.ID {
		t.Fatalf("replay created a new job/bill: %s %s", second.Job.ID, second.Bill.ID)
	}

	var freezes int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM wallet_ledger WHERE user_id=$1 AND kind='freeze'`, uid).Scan(&freezes); err != nil {
		t.Fatal(err)
	}
	if freezes != 1 {
		t.Fatalf("freeze ledgers=%d want 1", freezes)
	}
	w, err := billing.GetWallet(ctx, pool, uid)
	if err != nil {
		t.Fatal(err)
	}
	if w.Available != 100000-wantFrozen || w.Frozen != wantFrozen {
		t.Fatalf("wallet after confirm avail=%d frozen=%d", w.Available, w.Frozen)
	}

	settled, err := billing.SettleBill(ctx, pool, uid, first.Job.ID, 10)
	if err != nil {
		t.Fatal(err)
	}
	if settled.Status != "settled" || settled.ActualFen == nil || *settled.ActualFen != 10 {
		t.Fatalf("settle=%+v", settled)
	}
	w, _ = billing.GetWallet(ctx, pool, uid)
	if w.Frozen != 0 || w.Available != 100000-10 {
		t.Fatalf("wallet after settle avail=%d frozen=%d want %d/0", w.Available, w.Frozen, 100000-10)
	}

	third, err := svc.ConfirmPlan(ctx, uid, "plan_once", in)
	if err != nil {
		t.Fatal(err)
	}
	if third.Job.ID != first.Job.ID {
		t.Fatal("confirm after settle minted another job")
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM wallet_ledger WHERE user_id=$1 AND kind='freeze'`, uid).Scan(&freezes); err != nil {
		t.Fatal(err)
	}
	if freezes != 1 {
		t.Fatalf("freeze ledgers after settle replay=%d", freezes)
	}
}

func TestConfirmPlanInsufficientThenRetry(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedUser(t, pool, 10)
	svc := newSvc(pool)
	in := ConfirmInput{PipelineID: "plot-agent-v1", PipelinePriceFen: 100, CPUs: 1, TimeSec: 1}

	_, err := svc.ConfirmPlan(ctx, uid, "plan_broke", in)
	var bal *billing.BalanceError
	if !errors.As(err, &bal) {
		t.Fatalf("want BalanceError, got %v", err)
	}
	if bal.NeedFen != 117 || bal.AvailableFen != 10 {
		t.Fatalf("need=%d avail=%d want 117/10 (%s)", bal.NeedFen, bal.AvailableFen, bal.Error())
	}
	w, _ := billing.GetWallet(ctx, pool, uid)
	if w.Available != 10 || w.Frozen != 0 {
		t.Fatalf("wallet changed on failed confirm: %+v", w)
	}
	var bills int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM task_bills WHERE user_id=$1`, uid).Scan(&bills); err != nil {
		t.Fatal(err)
	}
	if bills != 0 {
		t.Fatalf("bill rows=%d want 0", bills)
	}

	if _, err := pool.Exec(ctx, `UPDATE user_wallets SET available=100000 WHERE user_id=$1`, uid); err != nil {
		t.Fatal(err)
	}
	ok, err := svc.ConfirmPlan(ctx, uid, "plan_broke", in)
	if err != nil {
		t.Fatal(err)
	}
	if ok.Job.Status != "queued" || ok.Bill == nil {
		t.Fatalf("retry did not freeze: %+v", ok)
	}
}

func TestConfirmPlanCancelForfeitsWithoutSecondFreeze(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedUser(t, pool, 5000)
	svc := newSvc(pool)
	in := confirmInput()
	first, err := svc.ConfirmPlan(ctx, uid, "plan_cancel", in)
	if err != nil {
		t.Fatal(err)
	}
	cancelled, err := svc.Cancel(ctx, uid, first.Job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if cancelled.Status != "cancelled" {
		t.Fatalf("status=%s", cancelled.Status)
	}
	w, _ := billing.GetWallet(ctx, pool, uid)
	if w.Available != 5000 || w.Frozen != 0 {
		t.Fatalf("forfeit wallet avail=%d frozen=%d", w.Available, w.Frozen)
	}
	again, err := svc.ConfirmPlan(ctx, uid, "plan_cancel", in)
	if err != nil {
		t.Fatal(err)
	}
	if again.Job.ID != first.Job.ID {
		t.Fatal("cancel+confirm froze a second job")
	}
	var freezes int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM wallet_ledger WHERE user_id=$1 AND kind='freeze'`, uid).Scan(&freezes); err != nil {
		t.Fatal(err)
	}
	if freezes != 1 {
		t.Fatalf("freezes=%d", freezes)
	}
}

func TestConfirmPlanConcurrentSingleFreeze(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedUser(t, pool, 100000)
	svc := newSvc(pool)
	in := confirmInput()

	var wg sync.WaitGroup
	wg.Add(2)
	var a, b *ConfirmResult
	var ea, eb error
	go func() {
		defer wg.Done()
		a, ea = svc.ConfirmPlan(ctx, uid, "plan_race", in)
	}()
	go func() {
		defer wg.Done()
		b, eb = svc.ConfirmPlan(ctx, uid, "plan_race", in)
	}()
	wg.Wait()
	if ea != nil || eb != nil {
		t.Fatalf("concurrent confirm: %v %v", ea, eb)
	}
	if a.Job.ID != b.Job.ID {
		t.Fatalf("two jobs %s %s", a.Job.ID, b.Job.ID)
	}
	var freezes int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM task_bills WHERE user_id=$1`, uid).Scan(&freezes); err != nil {
		t.Fatal(err)
	}
	if freezes != 1 {
		t.Fatalf("bills=%d", freezes)
	}
}

func TestConfirmPlanHTTP(t *testing.T) {
	pool := testPool(t)
	uid := seedUser(t, pool, 100000)
	broke := seedUser(t, pool, 10)
	token, _, err := auth.CreateSession(context.Background(), pool, uid)
	if err != nil {
		t.Fatal(err)
	}
	brokeToken, _, err := auth.CreateSession(context.Background(), pool, broke)
	if err != nil {
		t.Fatal(err)
	}
	h := NewHandler(pool, hpc.NewMockAdapter())
	mux := http.NewServeMux()
	h.Register(mux)
	srv := auth.Middleware(pool)(mux)

	do := func(tok, planID, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/v1/plans/"+planID+"/confirm", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if tok != "" {
			req.AddCookie(&http.Cookie{Name: auth.CookieName, Value: tok})
		}
		rr := httptest.NewRecorder()
		srv.ServeHTTP(rr, req)
		return rr
	}

	anon := do("", "plan_http", `{"pipelineId":"plot-agent-v1","pipelinePriceFen":40,"cpus":1,"timeSec":3600}`)
	if anon.Code != http.StatusUnauthorized {
		t.Fatalf("anon status=%d body=%s", anon.Code, anon.Body.String())
	}

	bad := do(token, "bad!id", `{"pipelineId":"plot-agent-v1"}`)
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("bad id status=%d", bad.Code)
	}

	ok := do(token, "plan_http", `{"pipelineId":"plot-agent-v1","pipelinePriceFen":40,"cpus":1,"memMb":1024,"timeSec":3600,"useDemoData":true}`)
	if ok.Code != http.StatusOK {
		t.Fatalf("confirm status=%d body=%s", ok.Code, ok.Body.String())
	}
	var payload ConfirmResult
	if err := json.Unmarshal(ok.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Job == nil || payload.Job.ID == "" || payload.Bill == nil || payload.Bill.FrozenFen != 62 {
		t.Fatalf("payload=%s", ok.Body.String())
	}
	replay := do(token, "plan_http", `{"pipelineId":"plot-agent-v1","pipelinePriceFen":40,"cpus":1,"timeSec":3600}`)
	var again ConfirmResult
	if err := json.Unmarshal(replay.Body.Bytes(), &again); err != nil {
		t.Fatal(err)
	}
	if replay.Code != http.StatusOK || again.Job.ID != payload.Job.ID {
		t.Fatalf("replay status=%d body=%s", replay.Code, replay.Body.String())
	}

	poor := do(brokeToken, "plan_poor", `{"pipelineId":"plot-agent-v1","pipelinePriceFen":100,"cpus":1,"timeSec":1}`)
	if poor.Code != http.StatusPaymentRequired {
		t.Fatalf("402 status=%d body=%s", poor.Code, poor.Body.String())
	}
	var errBody struct {
		Error        string `json:"error"`
		NeedFen      int64  `json:"needFen"`
		AvailableFen int64  `json:"availableFen"`
	}
	if err := json.Unmarshal(poor.Body.Bytes(), &errBody); err != nil {
		t.Fatal(err)
	}
	if errBody.NeedFen != 117 || errBody.AvailableFen != 10 || errBody.Error != "余额不足：需要 117 分，可用 10 分" {
		t.Fatalf("402 body=%s", poor.Body.String())
	}

	missing := do(token, "plan_empty", `{}`)
	if missing.Code != http.StatusBadRequest {
		body, _ := io.ReadAll(missing.Body)
		t.Fatalf("empty status=%d body=%s", missing.Code, body)
	}
}

func TestConfirmPlanFillsOmittedCatalogPrice(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedUser(t, pool, 100000)
	svc := newSvc(pool)
	in := ConfirmInput{PipelineID: "plot-agent-v1", CPUs: 1, MemMb: 1024, TimeSec: 3600, SampleCount: 4}
	res, err := svc.ConfirmPlan(ctx, uid, "plan_priced", in)
	if err != nil {
		t.Fatal(err)
	}
	if res.Job.PipelinePriceFen != 40 {
		t.Fatalf("price=%d want 40", res.Job.PipelinePriceFen)
	}
	perSample := ConfirmInput{PipelineID: "bulk-rnaseq-v1", CPUs: 1, TimeSec: 1, SampleCount: 2}
	second, err := svc.ConfirmPlan(ctx, uid, "plan_samples", perSample)
	if err != nil {
		t.Fatal(err)
	}
	if second.Job.PipelinePriceFen != 1200 {
		t.Fatalf("per-sample price=%d want 1200", second.Job.PipelinePriceFen)
	}
}
