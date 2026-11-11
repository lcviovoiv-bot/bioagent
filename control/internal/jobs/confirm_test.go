package jobs

import (
	"context"
	"encoding/json"
	"errors"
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

func TestLegacyAdmissionHTTPRetiresCreationAndKeepsHistoricalBindings(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedUser(t, pool, 100000)
	other := seedUser(t, pool, 100000)
	session := func(user string) string {
		t.Helper()
		token, _, err := auth.CreateSession(ctx, pool, user)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	token, otherToken := session(uid), session(other)
	h := NewHandler(pool, hpc.NewMockAdapter())
	mux := http.NewServeMux()
	h.Register(mux)
	(&billing.Handler{Pool: pool}).Register(mux)
	srv := auth.Middleware(pool)(mux)

	do := func(method, path, tok, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if tok != "" {
			req.AddCookie(&http.Cookie{Name: auth.CookieName, Value: tok})
		}
		rr := httptest.NewRecorder()
		srv.ServeHTTP(rr, req)
		return rr
	}
	expect := func(rr *httptest.ResponseRecorder, status int) {
		t.Helper()
		if rr.Code != status {
			t.Fatalf("status=%d want=%d body=%s", rr.Code, status, rr.Body.String())
		}
	}
	const body = `{"pipelineId":"plot-agent-v1","pipelinePriceFen":40,"cpus":1,"timeSec":3600}`
	confirm := func(tok, planID, payload string) *httptest.ResponseRecorder {
		return do(http.MethodPost, "/v1/plans/"+planID+"/confirm", tok, payload)
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}

	expect(do(http.MethodPost, "/v1/jobs", "", body), http.StatusUnauthorized)
	expect(confirm("", "plan_http", body), http.StatusUnauthorized)
	expect(confirm(token, "bad!id", body), http.StatusBadRequest)
	expect(confirm(token, "plan_empty", `{}`), http.StatusBadRequest)
	for _, denied := range []*httptest.ResponseRecorder{
		do(http.MethodPost, "/v1/jobs", token, body),
		confirm(token, "plan_new", body),
	} {
		expect(denied, http.StatusGone)
		if !strings.Contains(denied.Body.String(), `"legacy_job_creation_retired"`) {
			t.Fatalf("unexpected retirement response: %s", denied.Body.String())
		}
	}
	exec(`INSERT INTO plan_confirms (user_id,plan_id,status) VALUES ($1,'plan_open','open')`, uid)
	expect(confirm(token, "plan_open", body), http.StatusGone)
	var jobs, confirms int
	if err := pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM jobs WHERE user_id=$1),
		(SELECT count(*) FROM plan_confirms WHERE user_id=$1 AND plan_id='plan_new')`, uid).Scan(&jobs, &confirms); err != nil {
		t.Fatal(err)
	}
	wallet, err := billing.GetWallet(ctx, pool, uid)
	if err != nil || jobs != 0 || confirms != 0 || wallet.Available != 100000 || wallet.Frozen != 0 {
		t.Fatalf("retired routes wrote state: jobs=%d confirms=%d wallet=%+v err=%v", jobs, confirms, wallet, err)
	}

	seed := func(user, planID string) *ConfirmResult {
		t.Helper()
		result, err := h.Service.ConfirmPlan(ctx, user, planID, confirmInput())
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	history := seed(uid, "plan_http")
	foreign := seed(other, "plan_foreign")
	expect(confirm(otherToken, "plan_http", body), http.StatusGone)
	expect(confirm(token, "plan_http", `{"pipelineId":"different"}`), http.StatusNotFound)
	exec(`INSERT INTO plan_confirms (user_id,plan_id,job_id,bill_id,status) VALUES
		($1,'plan_wrong_owner',$2,$3,'confirmed'),($1,'plan_wrong_job',$4,$5,'confirmed')`,
		uid, foreign.Job.ID, foreign.Bill.ID, history.Job.ID, history.Bill.ID)
	expect(confirm(token, "plan_wrong_owner", body), http.StatusNotFound)
	expect(confirm(token, "plan_wrong_job", body), http.StatusNotFound)
	exec(`UPDATE plan_confirms SET bill_id=$2 WHERE user_id=$1 AND plan_id='plan_http'`, uid, foreign.Bill.ID)
	expect(confirm(token, "plan_http", body), http.StatusNotFound)
	exec(`UPDATE plan_confirms SET bill_id=$2 WHERE user_id=$1 AND plan_id='plan_http'`, uid, history.Bill.ID)

	replay := confirm(token, "plan_http", body)
	expect(replay, http.StatusOK)
	var payload ConfirmResult
	if err := json.Unmarshal(replay.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Job == nil || payload.Bill == nil || payload.Job.ID != history.Job.ID || payload.Bill.ID != history.Bill.ID {
		t.Fatalf("unexpected replay: %s", replay.Body.String())
	}
	wallet, err = billing.GetWallet(ctx, pool, uid)
	if err != nil || wallet.Frozen != history.Bill.FrozenFen {
		t.Fatalf("historical replay moved funds: wallet=%+v err=%v", wallet, err)
	}
	expect(do(http.MethodGet, "/v1/jobs", token, ""), http.StatusOK)
	path := "/v1/jobs/" + history.Job.ID
	expect(do(http.MethodGet, path, token, ""), http.StatusOK)
	expect(do(http.MethodGet, path, otherToken, ""), http.StatusNotFound)
	expect(do(http.MethodPost, path+"/cancel", token, ""), http.StatusOK)
	expect(confirm(token, "plan_http", body), http.StatusOK)
	settled := seed(uid, "plan_settle")
	expect(do(http.MethodPost, "/v1/wallet/settle", token, `{"jobId":"`+settled.Job.ID+`","actualFen":5}`), http.StatusOK)
	bill, err := billing.GetBillByJobID(ctx, pool, uid, settled.Job.ID)
	if err != nil || bill.Status != "settled" || bill.ActualFen == nil || *bill.ActualFen != 5 {
		t.Fatalf("historical settlement did not close bill: %+v err=%v", bill, err)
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
