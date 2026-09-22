// Package money matches the fen arithmetic in src/lib/money.ts.
// 1 credit = 100 fen. Core-hour price is 5 fen. Freeze estimates add a 1.3 buffer.
package money

// FenPerCredit is the display conversion used by the workbench.
const FenPerCredit = 100

// FenPerCoreHour is the compute price (¥0.05 per core-hour).
const FenPerCoreHour = 5

// CoreHourFen returns ceil(cpus * seconds * FenPerCoreHour / 3600).
func CoreHourFen(cpus, seconds int) int64 {
	if cpus < 0 {
		cpus = 0
	}
	if seconds < 0 {
		seconds = 0
	}
	n := int64(cpus) * int64(seconds) * FenPerCoreHour
	if n == 0 {
		return 0
	}
	return (n + 3599) / 3600
}

// EstimateFrozenFen is pipeline price + token estimate + buffered core-hours.
// Buffered compute is ceil(raw * 1.3), and the freeze is at least the raw core-hour cost.
func EstimateFrozenFen(pipelinePriceFen int64, cpus, timeSec int, tokenEstimateFen int64) int64 {
	raw := CoreHourFen(cpus, timeSec)
	buffered := (raw*13 + 9) / 10
	if buffered < raw {
		buffered = raw
	}
	if tokenEstimateFen < 0 {
		tokenEstimateFen = 0
	}
	if pipelinePriceFen < 0 {
		pipelinePriceFen = 0
	}
	return buffered + tokenEstimateFen + pipelinePriceFen
}
