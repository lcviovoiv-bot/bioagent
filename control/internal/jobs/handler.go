package jobs

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/auth"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/billing"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/hpc"
)

func writeCap(w http.ResponseWriter, err error) bool {
	var capped *CapError
	if !errors.As(err, &capped) {
		return false
	}
	w.WriteHeader(http.StatusTooManyRequests)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": capped.Error(), "limit": capped.Limit})
	return true
}

var planIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

type Handler struct {
	Pool    *pgxpool.Pool
	Service *Service
}

func NewHandler(pool *pgxpool.Pool, adapter hpc.Adapter) *Handler {
	return &Handler{
		Pool:    pool,
		Service: &Service{Pool: pool, Adapter: adapter},
	}
}

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("POST /v1/jobs", auth.RequireUser(h.Create))
	mux.HandleFunc("GET /v1/jobs", auth.RequireUser(h.List))
	mux.HandleFunc("GET /v1/jobs/{id}", auth.RequireUser(h.Get))
	mux.HandleFunc("POST /v1/jobs/{id}/sync", auth.RequireUser(h.Sync))
	mux.HandleFunc("POST /v1/jobs/{id}/cancel", auth.RequireUser(h.Cancel))
	mux.HandleFunc("POST /v1/plans/{id}/confirm", auth.RequireUser(h.ConfirmPlan))
	mux.HandleFunc("POST /v1/internal/jobs/{id}/forfeit", h.InternalForfeit)
}

func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	u := auth.UserFromContext(r.Context())
	var req CreateInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.PipelineID == "" {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	job, err := h.Service.CreateAndStart(r.Context(), u.ID, req)
	if err != nil {
		if writeCap(w, err) {
			return
		}
		if errors.Is(err, billing.ErrInsufficientBalance) {
			// job row may still be returned in failed state
			if job != nil {
				w.WriteHeader(http.StatusPaymentRequired)
				_ = json.NewEncoder(w).Encode(map[string]any{"error": "insufficient balance", "job": job})
				return
			}
			writeErr(w, http.StatusPaymentRequired, "insufficient balance")
			return
		}
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(job)
}

func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	u := auth.UserFromContext(r.Context())
	list, err := h.Service.List(r.Context(), u.ID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if list == nil {
		list = []Job{}
	}
	_ = json.NewEncoder(w).Encode(list)
}

func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	u := auth.UserFromContext(r.Context())
	id := r.PathValue("id")
	job, err := h.Service.Get(r.Context(), u.ID, id)
	if err != nil {
		mapJobErr(w, err)
		return
	}
	_ = json.NewEncoder(w).Encode(job)
}

func (h *Handler) Sync(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	u := auth.UserFromContext(r.Context())
	id := r.PathValue("id")
	job, err := h.Service.Sync(r.Context(), u.ID, id)
	if err != nil {
		mapJobErr(w, err)
		return
	}
	_ = json.NewEncoder(w).Encode(job)
}

func (h *Handler) InternalForfeit(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	ok, status, msg := auth.ServiceAuth(r)
	if !ok {
		writeErr(w, status, msg)
		return
	}
	if h.Service == nil || h.Pool == nil {
		writeErr(w, http.StatusServiceUnavailable, "db unavailable")
		return
	}
	id := r.PathValue("id")
	if !planIDPattern.MatchString(id) {
		writeErr(w, http.StatusBadRequest, "invalid id")
		return
	}
	var req struct {
		ActualFen int64 `json:"actualFen"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	if req.ActualFen < 0 {
		writeErr(w, http.StatusBadRequest, "invalid amount")
		return
	}
	job, err := h.Service.PauseForfeit(r.Context(), id, req.ActualFen)
	if err != nil {
		mapJobErr(w, err)
		return
	}
	_ = json.NewEncoder(w).Encode(job)
}

func (h *Handler) Cancel(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	u := auth.UserFromContext(r.Context())
	id := r.PathValue("id")
	job, err := h.Service.Cancel(r.Context(), u.ID, id)
	if err != nil {
		mapJobErr(w, err)
		return
	}
	_ = json.NewEncoder(w).Encode(job)
}

type confirmBody struct {
	PipelineID       string `json:"pipelineId"`
	PipelinePriceFen int64  `json:"pipelinePriceFen"`
	CPUs             int    `json:"cpus"`
	MemMb            int    `json:"memMb"`
	TimeSec          int    `json:"timeSec"`
	TokenEstimateFen *int64 `json:"tokenEstimateFen"`
	SampleCount      int    `json:"sampleCount"`
}

func (h *Handler) ConfirmPlan(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if h.Service == nil || h.Pool == nil {
		writeErr(w, http.StatusServiceUnavailable, "db unavailable")
		return
	}
	u := auth.UserFromContext(r.Context())
	id := r.PathValue("id")
	if !planIDPattern.MatchString(id) {
		writeErr(w, http.StatusBadRequest, "invalid id")
		return
	}
	var req confirmBody
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	res, err := h.Service.ConfirmPlan(r.Context(), u.ID, id, ConfirmInput{
		PipelineID:       req.PipelineID,
		PipelinePriceFen: req.PipelinePriceFen,
		CPUs:             req.CPUs,
		MemMb:            req.MemMb,
		TimeSec:          req.TimeSec,
		TokenEstimateFen: req.TokenEstimateFen,
		SampleCount:      req.SampleCount,
	})
	if err != nil {
		mapConfirmErr(w, err)
		return
	}
	_ = json.NewEncoder(w).Encode(res)
}

func mapConfirmErr(w http.ResponseWriter, err error) {
	if writeCap(w, err) {
		return
	}
	var bal *billing.BalanceError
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
	case errors.Is(err, ErrInvalidConfirm):
		writeErr(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, billing.ErrInvalidAmount):
		writeErr(w, http.StatusBadRequest, "invalid amount")
	case errors.Is(err, ErrPlanJobMissing):
		writeErr(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, ErrJobNotFound):
		writeErr(w, http.StatusNotFound, "job not found")
	case errors.Is(err, billing.ErrInsufficientBalance):
		writeErr(w, http.StatusPaymentRequired, "insufficient balance")
	default:
		writeErr(w, http.StatusInternalServerError, err.Error())
	}
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func mapJobErr(w http.ResponseWriter, err error) {
	if writeCap(w, err) {
		return
	}
	switch {
	case errors.Is(err, ErrJobNotFound):
		writeErr(w, http.StatusNotFound, "job not found")
	case errors.Is(err, ErrJobNotCancellable):
		writeErr(w, http.StatusConflict, "job not cancellable")
	case errors.Is(err, billing.ErrInsufficientBalance):
		writeErr(w, http.StatusPaymentRequired, "insufficient balance")
	case errors.Is(err, billing.ErrBillNotFound):
		writeErr(w, http.StatusNotFound, "bill not found")
	case errors.Is(err, billing.ErrBillNotRunning):
		writeErr(w, http.StatusConflict, "bill not running")
	default:
		writeErr(w, http.StatusInternalServerError, err.Error())
	}
}
