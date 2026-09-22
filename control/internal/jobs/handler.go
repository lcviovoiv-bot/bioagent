package jobs

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/auth"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/billing"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/hpc"
)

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

func writeErr(w http.ResponseWriter, code int, msg string) {
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func mapJobErr(w http.ResponseWriter, err error) {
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
