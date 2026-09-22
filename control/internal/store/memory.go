// Package store is the process-local control-plane state.
// Serve uses this memory store unless a later cutover points writes at Postgres.
package store

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/auth"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/billing"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/catalog"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/hpc"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/money"
)

const (
	// DemoPhone is the control-plane demo account. The Next workbench demo is a different number.
	DemoPhone = "13800000000"
	// DemoPassword is the seeded password for DemoPhone.
	DemoPassword = "demo1234"
	// DemoUserID is the seeded user id.
	DemoUserID = "user-13800000000"
	// DemoAvailableFen is 200 credits.
	DemoAvailableFen = 20000

	sessionTTL = 7 * 24 * time.Hour

	headerUser  = "X-User-Id"
	headerToken = "X-Auth-Token"
	cookieName  = "zs_session"
)

var (
	// ErrInvalidCredentials is returned for an unknown phone or a bad password.
	ErrInvalidCredentials = errors.New("invalid credentials")
	// ErrUnauthenticated is returned when no live session is present.
	ErrUnauthenticated = errors.New("unauthenticated")
	// ErrUserMismatch is returned when X-User-Id does not match the session.
	ErrUserMismatch = errors.New("user mismatch")
	// ErrNotFound is returned for a missing job.
	ErrNotFound = errors.New("not found")
	// ErrForbidden is returned when the job belongs to someone else.
	ErrForbidden = errors.New("forbidden")
)

// User is a control-plane account.
type User struct {
	ID           string `json:"id"`
	Phone        string `json:"phone"`
	Nickname     string `json:"nickname"`
	PasswordHash string `json:"-"`
}

// Session is the server-side session row. Only the hash is stored.
type Session struct {
	TokenHash string
	UserID    string
	ExpiresAt time.Time
	RevokedAt *time.Time
}

// Job is a mock-HPC submission.
type Job struct {
	ID         string    `json:"id"`
	UserID     string    `json:"userId"`
	PipelineID string    `json:"pipelineId"`
	Status     string    `json:"status"`
	Adapter    string    `json:"adapter"`
	ExternalID string    `json:"externalId"`
	CPUs       int       `json:"cpus"`
	TimeSec    int       `json:"timeSec"`
	BillID     string    `json:"billId"`
	FrozenFen  int64     `json:"frozenFen"`
	BillStatus string    `json:"billStatus"`
	CreatedAt  time.Time `json:"createdAt"`
}

// JobInput is a submit request.
type JobInput struct {
	PipelineID       string
	CPUs             int
	TimeSec          int
	TokenEstimateFen int64
}

// Store is safe for concurrent HTTP requests.
type Store struct {
	mu       sync.Mutex
	users    map[string]*User
	byPhone  map[string]*User
	sessions map[string]*Session
	wallets  map[string]*billing.Wallet
	bills    map[string]*billing.Bill
	jobs     map[string]*Job
	ledgers  []billing.LedgerEntry
	now      func() time.Time
}

// New seeds the demo user.
func New() *Store {
	s := &Store{
		users:    map[string]*User{},
		byPhone:  map[string]*User{},
		sessions: map[string]*Session{},
		wallets:  map[string]*billing.Wallet{},
		bills:    map[string]*billing.Bill{},
		jobs:     map[string]*Job{},
		now:      time.Now,
	}
	hash, err := auth.HashPassword(DemoPassword)
	if err != nil {
		panic(err)
	}
	s.seed(User{
		ID:           DemoUserID,
		Phone:        DemoPhone,
		Nickname:     "演示用户",
		PasswordHash: hash,
	}, DemoAvailableFen, billing.KindGrant, "演示赠送 200 积分")
	return s
}

func (s *Store) seed(user User, available int64, kind, note string) {
	u := user
	s.users[u.ID] = &u
	s.byPhone[u.Phone] = &u
	w := &billing.Wallet{}
	entry, err := billing.Recharge(w, u.ID, available, note)
	if err != nil {
		panic(err)
	}
	entry.Kind = kind
	s.wallets[u.ID] = w
	s.ledgers = append(s.ledgers, entry)
}

// Login checks the password and returns a raw session token.
func (s *Store) Login(phone, password string) (string, User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	user := s.byPhone[phone]
	if user == nil || !auth.VerifyPassword(password, user.PasswordHash) {
		return "", User{}, ErrInvalidCredentials
	}
	token, err := auth.NewToken()
	if err != nil {
		return "", User{}, err
	}
	s.sessions[auth.HashSessionToken(token)] = &Session{
		TokenHash: auth.HashSessionToken(token),
		UserID:    user.ID,
		ExpiresAt: s.now().Add(sessionTTL),
	}
	return token, *user, nil
}

// Logout revokes the session for token. Missing tokens are ignored.
func (s *Store) Logout(token string) {
	if token == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if row := s.sessions[auth.HashSessionToken(token)]; row != nil && row.RevokedAt == nil {
		now := s.now()
		row.RevokedAt = &now
	}
}

// Authenticate resolves a raw token. An empty token is never a demo fallback.
// headerUser, when non-empty, must equal the session user.
func (s *Store) Authenticate(token, headerUser string) (User, error) {
	if token == "" {
		return User{}, ErrUnauthenticated
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	row := s.sessions[auth.HashSessionToken(token)]
	if row == nil || row.RevokedAt != nil || !row.ExpiresAt.After(s.now()) {
		return User{}, ErrUnauthenticated
	}
	if headerUser != "" && headerUser != row.UserID {
		return User{}, ErrUserMismatch
	}
	user := s.users[row.UserID]
	if user == nil {
		return User{}, ErrUnauthenticated
	}
	return *user, nil
}

// UserFromRequest reads X-Auth-Token, Authorization: Bearer, or the zs_session cookie.
func (s *Store) UserFromRequest(r *http.Request) (User, error) {
	return s.Authenticate(tokenFromRequest(r), strings.TrimSpace(r.Header.Get(headerUser)))
}

// Wallet returns a copy of the user's wallet.
func (s *Store) Wallet(userID string) (billing.Wallet, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	w := s.wallets[userID]
	if w == nil {
		return billing.Wallet{}, ErrNotFound
	}
	return *w, nil
}

// Ledgers returns a copy of the user's ledger, oldest first.
func (s *Store) Ledgers(userID string) []billing.LedgerEntry {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []billing.LedgerEntry
	for _, e := range s.ledgers {
		if e.UserID == userID {
			out = append(out, e)
		}
	}
	return out
}

// SubmitJob freezes the estimate and records a running mock job.
func (s *Store) SubmitJob(userID string, in JobInput) (Job, error) {
	pipe, err := catalog.Lookup(in.PipelineID)
	if err != nil {
		return Job{}, err
	}
	if in.CPUs <= 0 {
		in.CPUs = 1
	}
	if in.TimeSec <= 0 {
		in.TimeSec = 60
	}
	need := money.EstimateFrozenFen(pipe.PriceFen, in.CPUs, in.TimeSec, in.TokenEstimateFen)

	s.mu.Lock()
	defer s.mu.Unlock()
	w := s.wallets[userID]
	if w == nil {
		return Job{}, ErrNotFound
	}
	jobID := "job-" + randHex(8)
	bill := &billing.Bill{ID: "bill-" + randHex(8), UserID: userID, JobID: jobID}
	entry, err := billing.Freeze(w, bill, need, "预冻结任务 "+jobID)
	if err != nil {
		return Job{}, err
	}
	s.bills[bill.ID] = bill
	s.ledgers = append(s.ledgers, entry)
	job := &Job{
		ID:         jobID,
		UserID:     userID,
		PipelineID: pipe.ID,
		Status:     "running",
		Adapter:    hpc.AdapterMock,
		ExternalID: hpc.ExternalID(jobID),
		CPUs:       in.CPUs,
		TimeSec:    in.TimeSec,
		BillID:     bill.ID,
		FrozenFen:  bill.FrozenFen,
		BillStatus: bill.Status,
		CreatedAt:  s.now(),
	}
	s.jobs[jobID] = job
	return *job, nil
}

// SyncJob completes a running mock job and settles its bill. Repeated syncs are idempotent.
func (s *Store) SyncJob(userID, jobID string) (Job, error) {
	pipePrice := func(id string) int64 {
		p, err := catalog.Lookup(id)
		if err != nil {
			return 0
		}
		return p.PriceFen
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	job := s.jobs[jobID]
	if job == nil {
		return Job{}, ErrNotFound
	}
	if job.UserID != userID {
		return Job{}, ErrForbidden
	}
	if job.Status == "running" && job.Adapter == hpc.AdapterMock {
		result := hpc.CompleteMock(pipePrice(job.PipelineID))
		bill := s.bills[job.BillID]
		w := s.wallets[userID]
		entry, wrote, err := billing.Settle(w, bill, result.ActualFen, "mock HPC 完成")
		if err != nil {
			return Job{}, err
		}
		if wrote {
			s.ledgers = append(s.ledgers, entry)
		}
		job.Status = result.Status
		job.BillStatus = bill.Status
	} else if bill := s.bills[job.BillID]; bill != nil {
		job.BillStatus = bill.Status
	}
	return *job, nil
}

// ListJobs returns the user's jobs, newest first.
func (s *Store) ListJobs(userID string) []Job {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []Job
	for _, job := range s.jobs {
		if job.UserID == userID {
			out = append(out, *job)
		}
	}
	for i := 0; i < len(out); i++ {
		for j := i + 1; j < len(out); j++ {
			if out[j].CreatedAt.After(out[i].CreatedAt) {
				out[i], out[j] = out[j], out[i]
			}
		}
	}
	return out
}

// ExpireSession marks the session expired. Tests use it to prove expiry is rejected.
func (s *Store) ExpireSession(token string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if row := s.sessions[auth.HashSessionToken(token)]; row != nil {
		row.ExpiresAt = s.now().Add(-time.Second)
	}
}

func tokenFromRequest(r *http.Request) string {
	if v := strings.TrimSpace(r.Header.Get(headerToken)); v != "" {
		return v
	}
	if authz := strings.TrimSpace(r.Header.Get("Authorization")); authz != "" {
		const prefix = "Bearer "
		if len(authz) >= len(prefix) && strings.EqualFold(authz[:len(prefix)], prefix) {
			return strings.TrimSpace(authz[len(prefix):])
		}
	}
	if c, err := r.Cookie(cookieName); err == nil {
		return strings.TrimSpace(c.Value)
	}
	return ""
}

// SessionCookieName is the user session cookie.
func SessionCookieName() string { return cookieName }

func randHex(n int) string {
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		panic(err)
	}
	return hex.EncodeToString(buf)
}
