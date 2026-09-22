package money

import "testing"

func TestEstimateFrozenFen(t *testing.T) {
	fen := EstimateFrozenFen(600, 16, 1800, 15)
	raw := CoreHourFen(16, 1800)
	if fen < raw+600+15 {
		t.Fatalf("fen=%d raw=%d", fen, raw)
	}
	// 16 * 1800 * 5 / 3600 = 40 exactly; buffer ceil(52) => 40+12 wait: 40*1.3=52.
	if raw != 40 {
		t.Fatalf("raw=%d", raw)
	}
	if fen != 52+15+600 {
		t.Fatalf("fen=%d", fen)
	}
}

func TestSmallJobCeil(t *testing.T) {
	raw := CoreHourFen(1, 120)
	if raw != 1 {
		t.Fatalf("raw=%d", raw)
	}
	if got := EstimateFrozenFen(40, 1, 120, 0); got != 42 {
		t.Fatalf("got=%d", got)
	}
}
