// Package httpapi is the JSON API served by biogeniusd on :18080.
package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/billing"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/catalog"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/store"
)

// ReadyFunc reports whether an optional dependency (Postgres) is reachable.
type ReadyFunc func(r *http.Request) error

// New returns the control-plane mux. ready may be nil when only the memory store is used.
func New(st *store.Store, ready ReadyFunc) http.Handler {
	s := &server{store: st, ready: ready}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.health)
	mux.HandleFunc("GET /readyz", s.readyz)
	mux.HandleFunc("GET /v1/catalog/pipelines", s.pipelines)
	mux.HandleFunc("POST /v1/auth/login", s.login)
	mux.HandleFunc("POST /v1/auth/logout", s.logout)
	mux.HandleFunc("GET /v1/auth/me", s.me)
	mux.HandleFunc("GET /v1/wallet", s.wallet)
	mux.HandleFunc("GET /v1/wallet/ledger", s.ledger)
	mux.HandleFunc("POST /v1/jobs", s.submitJob)
	mux.HandleFunc("GET /v1/jobs", s.listJobs)
	mux.HandleFunc("GET /v1/jobs/{id}", s.getJob)
	mux.HandleFunc("POST /v1/jobs/{id}/sync", s.syncJob)
	return mux
}

type server struct {
	store *store.Store
	ready ReadyFunc
}

func (s *server) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *server) readyz(w http.ResponseWriter, r *http.Request) {
	if s.ready != nil {
		if err := s.ready(r); err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "not_ready", "error": err.Error()})
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "store": "memory"})
}

func (s *server) pipelines(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"pipelines": catalog.Demo})
}

func (s *server) login(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Phone    string `json:"phone"`
		Password string `json:"password"`
	}
	if err := decode(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	token, user, err := s.store.Login(body.Phone, body.Password)
	if errors.Is(err, store.ErrInvalidCredentials) {
		writeErr(w, http.StatusUnauthorized, "invalid credentials")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "login failed")
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name:     store.SessionCookieName(),
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int((7 * 24 * time.Hour).Seconds()),
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"token": token,
		"user":  publicUser(user),
	})
}

func (s *server) logout(w http.ResponseWriter, r *http.Request) {
	token := bearer(r)
	if c, err := r.Cookie(store.SessionCookieName()); err == nil && token == "" {
		token = c.Value
	}
	s.store.Logout(token)
	http.SetCookie(w, &http.Cookie{
		Name:     store.SessionCookieName(),
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *server) me(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, publicUser(user))
}

func (s *server) wallet(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	wallet, err := s.store.Wallet(user.ID)
	if err != nil {
		writeErr(w, http.StatusNotFound, "wallet missing")
		return
	}
	writeJSON(w, http.StatusOK, wallet)
}

func (s *server) ledger(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	entries := s.store.Ledgers(user.ID)
	if entries == nil {
		entries = []billing.LedgerEntry{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"entries": entries})
}

func (s *server) submitJob(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	var body struct {
		PipelineID       string `json:"pipelineId"`
		CPUs             int    `json:"cpus"`
		TimeSec          int    `json:"timeSec"`
		TokenEstimateFen int64  `json:"tokenEstimateFen"`
	}
	if err := decode(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	job, err := s.store.SubmitJob(user.ID, store.JobInput{
		PipelineID:       body.PipelineID,
		CPUs:             body.CPUs,
		TimeSec:          body.TimeSec,
		TokenEstimateFen: body.TokenEstimateFen,
	})
	if err != nil {
		writeStoreErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, job)
}

func (s *server) listJobs(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	jobs := s.store.ListJobs(user.ID)
	if jobs == nil {
		jobs = []store.Job{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"jobs": jobs})
}

func (s *server) getJob(w http.ResponseWriter, r *http.Request) {
	s.syncAndWrite(w, r)
}

func (s *server) syncJob(w http.ResponseWriter, r *http.Request) {
	s.syncAndWrite(w, r)
}

func (s *server) syncAndWrite(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	job, err := s.store.SyncJob(user.ID, r.PathValue("id"))
	if err != nil {
		writeStoreErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, job)
}

func (s *server) requireUser(w http.ResponseWriter, r *http.Request) (store.User, bool) {
	user, err := s.store.UserFromRequest(r)
	if errors.Is(err, store.ErrUnauthenticated) || errors.Is(err, store.ErrUserMismatch) {
		writeErr(w, http.StatusUnauthorized, err.Error())
		return store.User{}, false
	}
	if err != nil {
		writeErr(w, http.StatusUnauthorized, "unauthenticated")
		return store.User{}, false
	}
	return user, true
}

func writeStoreErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, billing.ErrInsufficientBalance):
		writeErr(w, http.StatusConflict, "insufficient balance")
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "forbidden")
	default:
		if strings.HasPrefix(err.Error(), "unknown pipeline") {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeErr(w, http.StatusBadRequest, err.Error())
	}
}

func publicUser(u store.User) map[string]string {
	return map[string]string{"id": u.ID, "phone": u.Phone, "nickname": u.Nickname}
}

func bearer(r *http.Request) string {
	authz := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(authz) >= 7 && strings.EqualFold(authz[:7], "Bearer ") {
		return strings.TrimSpace(authz[7:])
	}
	return strings.TrimSpace(r.Header.Get("X-Auth-Token"))
}

func decode(r *http.Request, dst any) error {
	defer r.Body.Close()
	dec := json.NewDecoder(io.LimitReader(r.Body, 1<<20))
	dec.DisallowUnknownFields()
	return dec.Decode(dst)
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
