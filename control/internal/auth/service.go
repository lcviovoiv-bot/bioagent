package auth

import (
	"crypto/subtle"
	"net/http"
	"os"
	"strings"
)

const ServiceTokenHeader = "X-Biogenius-Service-Token"

// ServiceAuth reports whether the request carries the control-plane service
// token. An empty BIOGENIUS_CONTROL_SERVICE_TOKEN refuses every call (503)
// so internal credit and ops adjust stay closed until configured.
func ServiceAuth(r *http.Request) (ok bool, status int, msg string) {
	want := strings.TrimSpace(os.Getenv("BIOGENIUS_CONTROL_SERVICE_TOKEN"))
	if want == "" {
		return false, http.StatusServiceUnavailable, "control_service_unconfigured"
	}
	got := r.Header.Get(ServiceTokenHeader)
	if len(got) != len(want) || subtle.ConstantTimeCompare([]byte(got), []byte(want)) != 1 {
		return false, http.StatusUnauthorized, "unauthorized"
	}
	return true, 0, ""
}
