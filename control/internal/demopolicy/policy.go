// Package demopolicy keeps development credentials disabled by default.
package demopolicy

import (
	"os"
	"strings"
)

func Allowed() bool {
	if os.Getenv("BIOAGENT_ENV") != "development" || os.Getenv("BIOAGENT_ENABLE_DEMO") != "1" {
		return false
	}
	for _, key := range []string{"NODE_ENV", "APP_ENV", "BIOGENIUS_ENV"} {
		if value := os.Getenv(key); value != "" && value != "development" {
			return false
		}
	}
	return true
}

func ReservedPhone(phone string) bool {
	phone = strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(phone), " ", ""), "-", "")
	return phone == "13800138000" || phone == "13800000000"
}
