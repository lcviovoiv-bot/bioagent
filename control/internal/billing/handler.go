package billing

import (
	"encoding/json"
	"errors"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/funding"
	"net/http"
	"regexp"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/auth"
)

var phonePattern = regexp.MustCompile(`^[0-9]{8,20}$`)

type Handler struct {
	Pool *pgxpool.Pool
}

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/internal/funding-scopes/{user}/snapshots/{snapshot}", h.FundingSnapshot)
	mux.HandleFunc("GET /v1/internal/funding-scopes/{user}/snapshots/{snapshot}/{section}", h.FundingSnapshotPage)
	mux.HandleFunc("GET /v1/wallet", auth.RequireUser(h.Get))
	mux.HandleFunc("POST /v1/wallet/recharge", auth.RequireUser(h.Recharge))
	mux.HandleFunc("POST /v1/wallet/freeze", auth.RequireUser(h.Freeze))
	mux.HandleFunc("POST /v1/wallet/settle", auth.RequireUser(h.Settle))
	mux.HandleFunc("POST /v1/wallet/forfeit", auth.RequireUser(h.Forfeit))
	// Server-side 入账 and ops adjust. The caller is Next (payment notify has no
	// user cookie; ops uses zs_ops). BIOGENIUS_CONTROL_SERVICE_TOKEN required.
	mux.HandleFunc("POST /v1/internal/wallet/credit", h.InternalCredit)
	mux.HandleFunc("POST /v1/internal/wallet/credit/lookup", h.InternalCreditLookup)
	mux.HandleFunc("POST /v1/internal/wallet/adjust", h.InternalAdjust)
	mux.HandleFunc("POST /v1/internal/wallet/settle", h.InternalSettle)
	mux.HandleFunc("POST /v1/internal/wallet/forfeit", h.InternalForfeit)
	mux.HandleFunc("GET /v1/internal/wallets/{phone}", h.InternalGet)
}

func (h *Handler) FundingSnapshot(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if !h.allowService(w, r) {
		return
	}
	raw, err := funding.ReadMetadata(r.Context(), h.Pool, r.PathValue("user"), r.PathValue("snapshot"))
	if err != nil {
		writeErr(w, 503, "funding_snapshot_unavailable")
		return
	}
	_, _ = w.Write(raw)
}
func (h *Handler) FundingSnapshotPage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if !h.allowService(w, r) {
		return
	}
	after := r.URL.Query().Get("after")
	if after == "" {
		after = "0"
	}
	result, err := funding.ReadPage(r.Context(), h.Pool, r.PathValue("user"), r.PathValue("snapshot"), r.PathValue("section"), after)
	if err != nil {
		writeErr(w, 503, "funding_snapshot_unavailable")
		return
	}
	_ = json.NewEncoder(w).Encode(result)
}

func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	u := auth.UserFromContext(r.Context())
	wal, err := GetWallet(r.Context(), h.Pool, u.ID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "wallet lookup failed")
		return
	}
	_ = json.NewEncoder(w).Encode(wal)
}

type rechargeReq struct {
	AmountFen      int64  `json:"amountFen"`
	Note           string `json:"note"`
	IdempotencyKey string `json:"idempotencyKey"`
}

func (h *Handler) Recharge(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	u := auth.UserFromContext(r.Context())
	var req rechargeReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	res, err := Credit(r.Context(), h.Pool, u.ID, CreditInput{
		AmountFen:      req.AmountFen,
		Note:           req.Note,
		IdempotencyKey: req.IdempotencyKey,
	})
	if err != nil {
		mapBillingErr(w, err)
		return
	}
	writeCredit(w, res)
}

type internalCreditReq struct {
	Phone          string `json:"phone"`
	AmountFen      int64  `json:"amountFen"`
	Note           string `json:"note"`
	IdempotencyKey string `json:"idempotencyKey"`
}

func (h *Handler) InternalCredit(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if !h.allowService(w, r) {
		return
	}
	var req internalCreditReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || !phonePattern.MatchString(req.Phone) {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	if req.IdempotencyKey == "" {
		writeErr(w, http.StatusBadRequest, "idempotencyKey required")
		return
	}
	userID, err := UserIDByPhone(r.Context(), h.Pool, req.Phone)
	if err != nil {
		mapBillingErr(w, err)
		return
	}
	res, err := Credit(r.Context(), h.Pool, userID, CreditInput{
		AmountFen:      req.AmountFen,
		Note:           req.Note,
		IdempotencyKey: req.IdempotencyKey,
	})
	if err != nil {
		mapBillingErr(w, err)
		return
	}
	writeCredit(w, res)
}

type creditLookupReq struct {
	Phone          string `json:"phone"`
	IdempotencyKey string `json:"idempotencyKey"`
}

func (h *Handler) InternalCreditLookup(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if !h.allowService(w, r) {
		return
	}
	var req creditLookupReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || !phonePattern.MatchString(req.Phone) {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	key := req.IdempotencyKey
	if key == "" || len(key) > 200 {
		writeErr(w, http.StatusBadRequest, "idempotencyKey required")
		return
	}
	userID, err := UserIDByPhone(r.Context(), h.Pool, req.Phone)
	if err != nil {
		if errors.Is(err, ErrUserNotFound) {
			_ = json.NewEncoder(w).Encode(map[string]any{"found": false})
			return
		}
		mapBillingErr(w, err)
		return
	}
	entry, err := LookupCredit(r.Context(), h.Pool, userID, key)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "ledger lookup failed")
		return
	}
	if entry == nil {
		_ = json.NewEncoder(w).Encode(map[string]any{"found": false})
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{
		"found":          true,
		"ledgerId":       entry.ID,
		"amountFen":      entry.AmountFen,
		"idempotencyKey": key,
		"userId":         entry.UserID,
	})
}

type internalAdjustReq struct {
	Phone     string `json:"phone"`
	AmountFen int64  `json:"amountFen"`
	Note      string `json:"note"`
}

func (h *Handler) InternalAdjust(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if !h.allowService(w, r) {
		return
	}
	var req internalAdjustReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || !phonePattern.MatchString(req.Phone) {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	userID, err := UserIDByPhone(r.Context(), h.Pool, req.Phone)
	if err != nil {
		mapBillingErr(w, err)
		return
	}
	res, err := AdjustAvailable(r.Context(), h.Pool, userID, req.AmountFen, req.Note)
	if err != nil {
		mapBillingErr(w, err)
		return
	}
	_ = json.NewEncoder(w).Encode(res)
}

func (h *Handler) InternalGet(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if !h.allowService(w, r) {
		return
	}
	phone := r.PathValue("phone")
	if !phonePattern.MatchString(phone) {
		writeErr(w, http.StatusBadRequest, "invalid phone")
		return
	}
	userID, err := UserIDByPhone(r.Context(), h.Pool, phone)
	if err != nil {
		mapBillingErr(w, err)
		return
	}
	wal, err := GetWallet(r.Context(), h.Pool, userID)
	if err != nil {
		mapBillingErr(w, err)
		return
	}
	ledger, err := ListLedger(r.Context(), h.Pool, userID, 50)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "ledger lookup failed")
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"wallet": wal, "ledger": ledger})
}

func (h *Handler) allowService(w http.ResponseWriter, r *http.Request) bool {
	ok, status, msg := auth.ServiceAuth(r)
	if !ok {
		writeErr(w, status, msg)
		return false
	}
	if h.Pool == nil {
		writeErr(w, http.StatusServiceUnavailable, "db unavailable")
		return false
	}
	return true
}

func writeCredit(w http.ResponseWriter, res *CreditResult) {
	body := map[string]any{
		"userId":       res.Wallet.UserID,
		"availableFen": res.Wallet.Available,
		"frozenFen":    res.Wallet.Frozen,
		"updatedAt":    res.Wallet.UpdatedAt,
	}
	if res.AlreadyCredited {
		body["alreadyCredited"] = true
	}
	if res.Ledger != nil {
		body["ledgerId"] = res.Ledger.ID
		body["ledgerAmountFen"] = res.Ledger.AmountFen
	}
	_ = json.NewEncoder(w).Encode(body)
}

type freezeReq struct {
	JobID            string  `json:"jobId"`
	PipelinePriceFen int64   `json:"pipelinePriceFen"`
	CPUs             float64 `json:"cpus"`
	TimeSec          float64 `json:"timeSec"`
	TokenEstimateFen int64   `json:"tokenEstimateFen"`
}

func (h *Handler) Freeze(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	u := auth.UserFromContext(r.Context())
	var req freezeReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.JobID == "" {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	bill, err := FreezeForJob(r.Context(), h.Pool, u.ID, req.JobID, EstimateInput{
		PipelinePriceFen: req.PipelinePriceFen,
		CPUs:             req.CPUs,
		TimeSec:          req.TimeSec,
		TokenEstimateFen: req.TokenEstimateFen,
	})
	if err != nil {
		mapBillingErr(w, err)
		return
	}
	_ = json.NewEncoder(w).Encode(bill)
}

type settleReq struct {
	JobID     string `json:"jobId"`
	ActualFen int64  `json:"actualFen"`
}

func (h *Handler) Settle(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	u := auth.UserFromContext(r.Context())
	var req settleReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.JobID == "" {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	bill, err := SettleBill(r.Context(), h.Pool, u.ID, req.JobID, req.ActualFen)
	if err != nil {
		mapBillingErr(w, err)
		return
	}
	_ = json.NewEncoder(w).Encode(bill)
}

func (h *Handler) InternalSettle(w http.ResponseWriter, r *http.Request) {
	h.internalClose(w, r, "settle")
}

func (h *Handler) InternalForfeit(w http.ResponseWriter, r *http.Request) {
	h.internalClose(w, r, "forfeit")
}

func (h *Handler) internalClose(w http.ResponseWriter, r *http.Request, mode string) {
	w.Header().Set("Content-Type", "application/json")
	if !h.allowService(w, r) {
		return
	}
	var req settleReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.JobID == "" {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	if req.ActualFen < 0 {
		writeErr(w, http.StatusBadRequest, "invalid amount")
		return
	}
	var bill *TaskBill
	var err error
	if mode == "forfeit" {
		bill, err = ForfeitBillByJob(r.Context(), h.Pool, req.JobID, req.ActualFen)
	} else {
		bill, err = SettleBillByJob(r.Context(), h.Pool, req.JobID, req.ActualFen)
	}
	if err != nil {
		mapBillingErr(w, err)
		return
	}
	_ = json.NewEncoder(w).Encode(bill)
}

func (h *Handler) Forfeit(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	u := auth.UserFromContext(r.Context())
	var req settleReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.JobID == "" {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	bill, err := ForfeitBill(r.Context(), h.Pool, u.ID, req.JobID, req.ActualFen)
	if err != nil {
		mapBillingErr(w, err)
		return
	}
	_ = json.NewEncoder(w).Encode(bill)
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func mapBillingErr(w http.ResponseWriter, err error) {
	var bal *BalanceError
	if errors.As(err, &bal) {
		w.WriteHeader(http.StatusPaymentRequired)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error":        bal.Error(),
			"needFen":      bal.NeedFen,
			"availableFen": bal.AvailableFen,
		})
		return
	}
	switch {
	case errors.Is(err, ErrInsufficientBalance):
		writeErr(w, http.StatusPaymentRequired, "insufficient balance")
	case errors.Is(err, ErrReplayMismatch):
		writeErr(w, http.StatusConflict, "freeze replay mismatch")
	case errors.Is(err, ErrBillNotFound):
		writeErr(w, http.StatusNotFound, "bill not found")
	case errors.Is(err, ErrBillNotRunning):
		writeErr(w, http.StatusConflict, "bill not running")
	case errors.Is(err, ErrInvalidAmount):
		writeErr(w, http.StatusBadRequest, "invalid amount")
	case errors.Is(err, ErrUserNotFound):
		writeErr(w, http.StatusNotFound, "user not found")
	default:
		writeErr(w, http.StatusInternalServerError, err.Error())
	}
}
