package billing

import "testing"

func TestConfirmFrozenFenMatchesNextEstimate(t *testing.T) {
	// core = ceil(1*1*5/3600) = 1; buffered = ceil(1.3) = 2; + token 15 + price 100
	got := ConfirmFrozenFen(EstimateInput{PipelinePriceFen: 100, CPUs: 1, TimeSec: 1, TokenEstimateFen: 15})
	if got != 117 {
		t.Fatalf("small job frozen=%d want 117", got)
	}
	// core = ceil(5) = 5; buffered = ceil(6.5) = 7; + 15 + 40
	got = ConfirmFrozenFen(EstimateInput{PipelinePriceFen: 40, CPUs: 1, TimeSec: 3600, TokenEstimateFen: 15})
	if got != 62 {
		t.Fatalf("plot frozen=%d want 62", got)
	}
	// core = 10; buffered = 13; token 0. Differs from FrozenFen (143), which buffers the whole sum.
	got = ConfirmFrozenFen(EstimateInput{PipelinePriceFen: 100, CPUs: 2, TimeSec: 3600})
	if got != 113 {
		t.Fatalf("compute-only buffer frozen=%d want 113", got)
	}
	whole := FrozenFen(EstimateInput{PipelinePriceFen: 100, CPUs: 2, TimeSec: 3600})
	if whole != 143 {
		t.Fatalf("job-create FrozenFen=%d want 143", whole)
	}
}
