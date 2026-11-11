package auth

import (
	"encoding/json"
	"errors"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/funding"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/demopolicy"
	"io"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgconn"
)

const signupGrantFen int64 = 5000

var (
	mainlandPhone     = regexp.MustCompile(`^1\d{10}$`)
	errDuplicatePhone = errors.New("该手机号已注册")
)

type signupReq struct {
	Phone    string `json:"phone"`
	Password string `json:"password"`
	Nickname string `json:"nickname"`
}

func normalizePhone(phone string) string {
	phone = strings.TrimSpace(phone)
	phone = strings.ReplaceAll(phone, " ", "")
	phone = strings.ReplaceAll(phone, "-", "")
	return phone
}

// Signup creates a user, a 5000 fen wallet (no ledger row, matching Next
// register), and a zs_session cookie. orgName is not stored; Next fills an
// empty orgName on the way out. SMS is not checked here — flag-on login
// already skips it.
func (h *Handler) Signup(w http.ResponseWriter, r *http.Request) {
	if ok, status, message := ServiceAuth(r); !ok {
		writeAuthErr(w, status, message)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if h.Pool == nil {
		http.Error(w, `{"error":"db unavailable"}`, http.StatusServiceUnavailable)
		return
	}
	var req signupReq
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		req = signupReq{}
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
		writeAuthErr(w, http.StatusBadRequest, "密码至少 6 位")
		return
	}
	if len(req.Password) > 72 {
		writeAuthErr(w, http.StatusBadRequest, "密码最长 72 字节")
		return
	}
	display := strings.TrimSpace(req.Nickname)
	if display == "" {
		display = "研究者"
	}
	if utf8.RuneCountInString(display) > 80 {
		writeAuthErr(w, http.StatusBadRequest, "昵称过长")
		return
	}
	hash, err := HashPassword(req.Password)
	if err != nil {
		writeAuthErr(w, http.StatusInternalServerError, "password hash failed")
		return
	}
	id, err := newID()
	if err != nil {
		writeAuthErr(w, http.StatusInternalServerError, "id failed")
		return
	}

	tx, err := h.Pool.Begin(r.Context())
	if err != nil {
		writeAuthErr(w, http.StatusInternalServerError, "db failed")
		return
	}
	defer tx.Rollback(r.Context())

	_, err = tx.Exec(r.Context(), `
INSERT INTO users(id, phone, password_hash, display_name)
VALUES ($1, $2, $3, $4)`, id, phone, hash, display)
	if err != nil {
		var pg *pgconn.PgError
		if errors.As(err, &pg) && pg.Code == "23505" {
			writeAuthErr(w, http.StatusConflict, errDuplicatePhone.Error())
			return
		}
		writeAuthErr(w, http.StatusInternalServerError, "user create failed")
		return
	}
	guarded, guardErr := funding.LockNewAccount(r.Context(), tx, id)
	if guardErr != nil {
		writeAuthErr(w, http.StatusServiceUnavailable, "funding isolation unavailable")
		return
	}
	_, err = guarded.Exec(r.Context(), `
INSERT INTO user_wallets(user_id, available, frozen)
VALUES ($1, $2, 0)`, id, signupGrantFen)
	if err != nil {
		writeAuthErr(w, http.StatusInternalServerError, "wallet create failed")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeAuthErr(w, http.StatusInternalServerError, "commit failed")
		return
	}
	h.issueSession(w, r, id)
}

func writeAuthErr(w http.ResponseWriter, code int, msg string) {
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}
