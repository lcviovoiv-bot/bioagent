package hpc

import "errors"

// ErrAccountNotProvisioned is the scaffold stand-in for HisAccountNotProvisionedError.
// The error text deliberately has no cluster job id.
var ErrAccountNotProvisioned = errors.New("HIS account not provisioned")

// ErrGatewayNotConnected is returned when the HIS gateway is not configured.
var ErrGatewayNotConnected = errors.New("HIS gateway not connected")

// BuildYhbatchSpec refuses to submit. Callers must not synthesize a yh- id from this error.
func BuildYhbatchSpec() error {
	return ErrAccountNotProvisioned
}
