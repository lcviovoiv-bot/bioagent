package auth

import "testing"

func TestPasswordRoundTrip(t *testing.T) {
	stored, err := HashPassword("demo1234")
	if err != nil {
		t.Fatal(err)
	}
	if !VerifyPassword("demo1234", stored) {
		t.Fatal("expected match")
	}
	if VerifyPassword("wrong", stored) {
		t.Fatal("expected mismatch")
	}
	if VerifyPassword("", stored) || VerifyPassword("demo1234", "") || VerifyPassword("demo1234", "not-a-hash") {
		t.Fatal("expected reject")
	}
}

func TestSessionTokenHashStable(t *testing.T) {
	a := HashSessionToken("abc")
	b := HashSessionToken("abc")
	if a != b || len(a) != 64 {
		t.Fatalf("hash=%s", a)
	}
	tok, err := NewToken()
	if err != nil || len(tok) != 64 {
		t.Fatalf("token=%q err=%v", tok, err)
	}
}
