package auth

import (
	"encoding/json"
	"net/http"
	"os"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Handler struct {
	Pool *pgxpool.Pool
}

type loginReq struct {
	Phone    string `json:"phone"`
	Password string `json:"password"`
}

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("POST /v1/auth/register", h.Signup)
	mux.HandleFunc("POST /v1/auth/login", h.Login)
	mux.HandleFunc("POST /v1/auth/logout", h.Logout)
	mux.HandleFunc("GET /v1/me", RequireUser(h.Me))
}

func (h *Handler) Login(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if h.Pool == nil {
		http.Error(w, `{"error":"db unavailable"}`, http.StatusServiceUnavailable)
		return
	}
	var req loginReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Phone == "" || req.Password == "" {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":"invalid body"}`))
		return
	}
	id, hash, err := FindUserByPhone(r.Context(), h.Pool, req.Phone)
	if err != nil {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":"invalid credentials"}`))
		return
	}
	if !CheckPassword(hash, req.Password) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":"invalid credentials"}`))
		return
	}
	h.issueSession(w, r, id)
}

func (h *Handler) issueSession(w http.ResponseWriter, r *http.Request, userID string) {
	raw, exp, err := CreateSession(r.Context(), h.Pool, userID)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"error":"session create failed"}`))
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name:     CookieName,
		Value:    raw,
		Path:     "/",
		HttpOnly: true,
		Secure:   secureCookie(r),
		SameSite: http.SameSiteLaxMode,
		Expires:  exp,
		MaxAge:   int(SessionTTL / time.Second),
	})
	u, err := LookupSessionUser(r.Context(), h.Pool, raw)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"error":"session lookup failed"}`))
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{
		"user":    u,
		"expires": exp.Format(time.RFC3339),
	})
}

func (h *Handler) Logout(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if c, err := r.Cookie(CookieName); err == nil && c.Value != "" && h.Pool != nil {
		_ = RevokeSessionByToken(r.Context(), h.Pool, c.Value)
	}
	http.SetCookie(w, &http.Cookie{
		Name:     CookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   secureCookie(r),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
		Expires:  time.Unix(0, 0),
	})
	_, _ = w.Write([]byte(`{"ok":true}`))
}

func secureCookie(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	return os.Getenv("BIOGENIUS_COOKIE_SECURE") == "1"
}

func (h *Handler) Me(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	u := UserFromContext(r.Context())
	var available, frozen int64
	err := h.Pool.QueryRow(r.Context(),
		`SELECT available, frozen FROM user_wallets WHERE user_id = $1`, u.ID,
	).Scan(&available, &frozen)
	if err != nil && err != pgx.ErrNoRows {
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"error":"wallet lookup failed"}`))
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{
		"user": u,
		"wallet": map[string]any{
			"availableFen": available,
			"frozenFen":    frozen,
		},
	})
}
