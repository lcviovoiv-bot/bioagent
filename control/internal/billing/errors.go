package billing

import "errors"

var (
	ErrInsufficientBalance = errors.New("insufficient balance")
	ErrBillNotFound        = errors.New("bill not found")
	ErrBillNotRunning      = errors.New("bill not in running status")
	ErrInvalidAmount       = errors.New("invalid amount")
)
