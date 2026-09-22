package store

import (
	"errors"
	"sync"
	"testing"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/billing"
)

func TestDemoLoginAndSessionRules(t *testing.T) {
	s := New()
	token, user, err := s.Login(DemoPhone, DemoPassword)
	if err != nil {
		t.Fatal(err)
	}
	if user.ID != DemoUserID {
		t.Fatalf("user=%+v", user)
	}
	if _, err := s.Authenticate("", ""); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("empty token: %v", err)
	}
	if _, err := s.Authenticate(token, "someone-else"); !errors.Is(err, ErrUserMismatch) {
		t.Fatalf("mismatch: %v", err)
	}
	got, err := s.Authenticate(token, user.ID)
	if err != nil || got.Phone != DemoPhone {
		t.Fatalf("got=%+v err=%v", got, err)
	}
	s.ExpireSession(token)
	if _, err := s.Authenticate(token, ""); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("expired: %v", err)
	}

	token, _, err = s.Login(DemoPhone, DemoPassword)
	if err != nil {
		t.Fatal(err)
	}
	s.Logout(token)
	if _, err := s.Authenticate(token, ""); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("revoked: %v", err)
	}
	if _, _, err := s.Login(DemoPhone, "nope"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("bad password: %v", err)
	}
}

func TestMockJobSettlesOnce(t *testing.T) {
	s := New()
	job, err := s.SubmitJob(DemoUserID, JobInput{PipelineID: "plot-agent-v1", CPUs: 1, TimeSec: 60})
	if err != nil {
		t.Fatal(err)
	}
	if job.Status != "running" || job.Adapter != "mock" || job.ExternalID == "" {
		t.Fatalf("%+v", job)
	}
	w, err := s.Wallet(DemoUserID)
	if err != nil {
		t.Fatal(err)
	}
	if w.FrozenFen != job.FrozenFen || w.AvailableFen != DemoAvailableFen-job.FrozenFen {
		t.Fatalf("wallet=%+v job=%+v", w, job)
	}
	done, err := s.SyncJob(DemoUserID, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if done.Status != "completed" || done.BillStatus != billing.StatusSettled {
		t.Fatalf("%+v", done)
	}
	again, err := s.SyncJob(DemoUserID, job.ID)
	if err != nil || again.BillStatus != billing.StatusSettled {
		t.Fatalf("again=%+v err=%v", again, err)
	}
	var settles int
	for _, e := range s.Ledgers(DemoUserID) {
		if e.Kind == billing.KindSettle {
			settles++
		}
	}
	if settles != 1 {
		t.Fatalf("settle ledgers=%d", settles)
	}
	after, _ := s.Wallet(DemoUserID)
	if after.FrozenFen != 0 || after.AvailableFen > DemoAvailableFen {
		t.Fatalf("after=%+v", after)
	}
}

func TestOverlappingFreezeNeverGoesNegative(t *testing.T) {
	s := New()
	s.mu.Lock()
	s.wallets[DemoUserID].AvailableFen = 80
	s.wallets[DemoUserID].FrozenFen = 0
	s.mu.Unlock()

	var wg sync.WaitGroup
	var mu sync.Mutex
	var oks int
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := s.SubmitJob(DemoUserID, JobInput{PipelineID: "plot-agent-v1", CPUs: 1, TimeSec: 120})
			mu.Lock()
			if err == nil {
				oks++
			}
			mu.Unlock()
		}()
	}
	wg.Wait()
	w, err := s.Wallet(DemoUserID)
	if err != nil {
		t.Fatal(err)
	}
	if w.AvailableFen < 0 {
		t.Fatalf("available=%d", w.AvailableFen)
	}
	if oks != 1 {
		t.Fatalf("oks=%d wallet=%+v", oks, w)
	}
}
