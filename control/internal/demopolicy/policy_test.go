package demopolicy

import "testing"

func TestDevelopmentOptIn(t *testing.T) {
	for _, key := range []string{"BIOAGENT_ENV", "BIOAGENT_ENABLE_DEMO", "NODE_ENV", "APP_ENV", "BIOGENIUS_ENV"} {
		t.Setenv(key, "")
	}
	if Allowed() {
		t.Fatal("default must deny")
	}
	t.Setenv("BIOAGENT_ENV", "development")
	if Allowed() {
		t.Fatal("mode alone must deny")
	}
	t.Setenv("BIOAGENT_ENABLE_DEMO", "1")
	if !Allowed() {
		t.Fatal("explicit development opt-in denied")
	}
	for _, key := range []string{"BIOAGENT_ENV", "NODE_ENV", "APP_ENV", "BIOGENIUS_ENV"} {
		t.Run(key, func(t *testing.T) {
			for _, value := range []string{"production", "test", "unknown"} {
				t.Setenv(key, value)
				if Allowed() {
					t.Fatalf("%s=%s must deny", key, value)
				}
			}
		})
	}
}

func TestBothHistoricalPhonesReserved(t *testing.T) {
	for _, phone := range []string{"13800138000", "13800000000", " 138-0013-8000 ", "138 0000 0000"} {
		if !ReservedPhone(phone) {
			t.Fatalf("not reserved: %s", phone)
		}
	}
	if ReservedPhone("13900000000") {
		t.Fatal("ordinary phone reserved")
	}
}
