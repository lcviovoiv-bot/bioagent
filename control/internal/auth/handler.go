package auth

import (
	"encoding/json"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/demopolicy"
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

type passwordResetReq struct {
	Phone    string `json:"phone"`
	Password string `json:"password"`
}

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("POST /v1/auth/register", h.Signup)
	mux.HandleFunc("POST /v1/auth/login", h.Login)
	mux.HandleFunc("POST /v1/auth/password-reset", h.PasswordReset)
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
	req.Phone = normalizePhone(req.Phone)
	if demopolicy.ReservedPhone(req.Phone) && !demopolicy.Allowed() {
		writeAuthErr(w, http.StatusUnauthorized, "invalid credentials")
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

// PasswordReset is called by Next only after its SMS challenge has been
// consumed. Keeping the mutation in Go is required when control proxy mode is
// enabled, because Go owns the authoritative password hash and sessions.
func (h *Handler) PasswordReset(w http.ResponseWriter, r *http.Request) {
	if ok, status, message := ServiceAuth(r); !ok {
		writeAuthErr(w, status, message)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if h.Pool == nil {
		http.Error(w, `{"error":"db unavailable"}`, http.StatusServiceUnavailable)
		return
	}
	var req passwordResetReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeAuthErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	phone := normalizePhone(req.Phone)
	if demopolicy.ReservedPhone(phone) {
		writeAuthErr(w, http.StatusForbidden, "reserved account")
		return
	}
	if !mainlandPhone.MatchString(phone) {
		writeAuthErr(w, http.StatusBadRequest, "请填写大陆 11 位手机号")
		return
	}
	if len(req.Password) < 6 {
		writeAuthErr(w, http.StatusBadRequest, "新密码至少 6 位")
		return
	}
	if len(req.Password) > 72 {
		writeAuthErr(w, http.StatusBadRequest, "新密码最长 72 字节")
		return
	}
	hash, err := HashPassword(req.Password)
	if err != nil {
		writeAuthErr(w, http.StatusInternalServerError, "password hash failed")
		return
	}
	tx, err := h.Pool.Begin(r.Context())
	if err != nil {
		writeAuthErr(w, http.StatusInternalServerError, "db failed")
		return
	}
	defer tx.Rollback(r.Context())

	var userID string
	if err := tx.QueryRow(r.Context(), `
UPDATE users SET password_hash = $1
WHERE phone = $2
RETURNING id`, hash, phone).Scan(&userID); err != nil {
		if err == pgx.ErrNoRows {
			writeAuthErr(w, http.StatusNotFound, "该手机号未注册")
			return
		}
		writeAuthErr(w, http.StatusInternalServerError, "password update failed")
		return
	}
	if _, err := tx.Exec(r.Context(), `
UPDATE sessions SET revoked_at = now()
WHERE user_id = $1 AND revoked_at IS NULL`, userID); err != nil {
		writeAuthErr(w, http.StatusInternalServerError, "session revoke failed")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeAuthErr(w, http.StatusInternalServerError, "commit failed")
		return
	}
	_, _ = w.Write([]byte(`{"ok":true}`))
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
