package billing

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/auth"
)

type Handler struct {
	Pool *pgxpool.Pool
}

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/wallet", auth.RequireUser(h.Get))
	mux.HandleFunc("POST /v1/wallet/recharge", auth.RequireUser(h.Recharge))
	mux.HandleFunc("POST /v1/wallet/freeze", auth.RequireUser(h.Freeze))
	mux.HandleFunc("POST /v1/wallet/settle", auth.RequireUser(h.Settle))
	mux.HandleFunc("POST /v1/wallet/forfeit", auth.RequireUser(h.Forfeit))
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
	AmountFen int64 `json:"amountFen"`
}

func (h *Handler) Recharge(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	u := auth.UserFromContext(r.Context())
	var req rechargeReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	wal, err := Recharge(r.Context(), h.Pool, u.ID, req.AmountFen)
	if err != nil {
		mapBillingErr(w, err)
		return
	}
	_ = json.NewEncoder(w).Encode(wal)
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
	switch {
	case errors.Is(err, ErrInsufficientBalance):
		writeErr(w, http.StatusPaymentRequired, "insufficient balance")
	case errors.Is(err, ErrBillNotFound):
		writeErr(w, http.StatusNotFound, "bill not found")
	case errors.Is(err, ErrBillNotRunning):
		writeErr(w, http.StatusConflict, "bill not running")
	case errors.Is(err, ErrInvalidAmount):
		writeErr(w, http.StatusBadRequest, "invalid amount")
	default:
		writeErr(w, http.StatusInternalServerError, err.Error())
	}
}
