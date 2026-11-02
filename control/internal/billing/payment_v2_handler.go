package billing

import (
	"encoding/json"
	"errors"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/auth"
	"io"
	"net/http"
)

func decodePayment(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 8192)
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		writeErr(w, 400, "invalid_payment_request")
		return false
	}
	var trailing any
	if err := d.Decode(&trailing); err != io.EOF {
		writeErr(w, 400, "invalid_payment_request")
		return false
	}
	return true
}

func paymentError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrPaymentUnavailable):
		writeErr(w, 503, "payment_authority_unavailable")
	case errors.Is(err, ErrPaymentConflict):
		writeErr(w, 409, "payment_identity_conflict")
	case errors.Is(err, ErrInvalidAmount):
		writeErr(w, 400, "invalid_payment_request")
	case errors.Is(err, ErrUserNotFound):
		writeErr(w, 404, "payment_recipient_not_found")
	default:
		writeErr(w, 500, "payment_operation_failed")
	}
}

func (h *Handler) PaymentRecipient(w http.ResponseWriter, r *http.Request) {
	if !h.allowService(w, r) {
		return
	}
	auth.RequireUser(func(w http.ResponseWriter, r *http.Request) {
		binding, err := ResolvePaymentRecipient(r.Context(), h.Pool, auth.UserFromContext(r.Context()).ID)
		if err != nil {
			paymentError(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(binding)
	})(w, r)
}

func (h *Handler) PaymentCredit(w http.ResponseWriter, r *http.Request) {
	if !h.allowService(w, r) {
		return
	}
	var in PaymentCreditInput
	if !decodePayment(w, r, &in) {
		return
	}
	receipt, replayed, err := CreditPaymentV2(r.Context(), h.Pool, in)
	if err != nil {
		paymentError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]any{"receipt": receipt, "replayed": replayed})
}

func (h *Handler) PaymentLookup(w http.ResponseWriter, r *http.Request) {
	if !h.allowService(w, r) {
		return
	}
	var in struct {
		PaymentBinding
		PaymentKey string `json:"paymentKey"`
	}
	if !decodePayment(w, r, &in) {
		return
	}
	receipt, err := LookupPaymentV2(r.Context(), h.Pool, in.PaymentBinding, in.PaymentKey)
	if err != nil {
		paymentError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]any{"found": receipt != nil, "receipt": receipt})
}
