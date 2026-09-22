package hpc

import (
	"errors"
	"strings"
	"testing"
)

func TestTianheStubDoesNotInventClusterID(t *testing.T) {
	err := BuildYhbatchSpec()
	if !errors.Is(err, ErrAccountNotProvisioned) {
		t.Fatal(err)
	}
	if strings.Contains(err.Error(), "yh-") {
		t.Fatalf("error invented a cluster id: %v", err)
	}
	id := ExternalID("job-1")
	if strings.HasPrefix(id, "yh-") || !strings.HasPrefix(id, "mock-") {
		t.Fatalf("external id=%s", id)
	}
}

func TestCompleteMockChargesPipelinePrice(t *testing.T) {
	got := CompleteMock(40)
	if got.Status != "completed" || got.ActualFen != 40 {
		t.Fatalf("%+v", got)
	}
}
