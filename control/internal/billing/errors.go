package billing

import (
	"errors"
	"fmt"
)

var (
	ErrInsufficientBalance = errors.New("insufficient balance")
	ErrBillNotFound        = errors.New("bill not found")
	ErrBillNotRunning      = errors.New("bill not in running status")
	ErrInvalidAmount       = errors.New("invalid amount")
	ErrUserNotFound        = errors.New("user not found")
	// ErrReplayMismatch (WB4R): a freeze replay whose identity/amount binding
	// does not match the existing bill — different owner or a different frozen
	// amount for the same job. Maps to 409.
	ErrReplayMismatch = errors.New("freeze replay mismatch")
)

// BalanceError is the plan-confirm 402. It matches Next.js InsufficientBalanceError
// (`余额不足：需要 N 分，可用 M 分`) and unwraps to ErrInsufficientBalance.
type BalanceError struct {
	NeedFen      int64
	AvailableFen int64
}

func (e *BalanceError) Error() string {
	if e == nil {
		return ErrInsufficientBalance.Error()
	}
	return fmt.Sprintf("余额不足：需要 %d 分，可用 %d 分", e.NeedFen, e.AvailableFen)
}

func (e *BalanceError) Unwrap() error { return ErrInsufficientBalance }
