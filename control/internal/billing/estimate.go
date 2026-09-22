package billing

import "math"

// ESTIMATE_BUFFER matches Next.js wallet.ts freeze buffer.
const EstimateBuffer = 1.3

// Fen per core-hour for compute estimate.
const ComputeFenPerCoreHour = 5.0

// ConfirmTokenEstimateFen is the token pad confirmAndSubmit always passes
// to freezeForJob when the caller omits tokenEstimateFen.
const ConfirmTokenEstimateFen int64 = 15

type EstimateInput struct {
	PipelinePriceFen int64   `json:"pipelinePriceFen"`
	CPUs             float64 `json:"cpus"`
	TimeSec          float64 `json:"timeSec"`
	TokenEstimateFen int64   `json:"tokenEstimateFen"`
}

// ComputeFen returns 5 * cpus * (timeSec/3600).
func ComputeFen(cpus, timeSec float64) float64 {
	return ComputeFenPerCoreHour * cpus * (timeSec / 3600.0)
}

// EstimateTotalFen returns pipeline + compute + token (pre-buffer).
func EstimateTotalFen(in EstimateInput) float64 {
	return float64(in.PipelinePriceFen) + ComputeFen(in.CPUs, in.TimeSec) + float64(in.TokenEstimateFen)
}

// FrozenFen returns ceil(estimate * 1.3).
func FrozenFen(in EstimateInput) int64 {
	est := EstimateTotalFen(in)
	return int64(math.Ceil(est * EstimateBuffer))
}

// ConfirmFrozenFen matches Next.js estimateFrozenFen (src/lib/money.ts), which
// is what POST /api/plans/:id/confirm passes into freezeForJob:
//
//	core = ceil(cpus * timeSec * 5 / 3600)
//	frozen = max(ceil(core * 1.3), core) + token + pipelinePrice
//
// The buffer applies to compute only. Job-create FrozenFen still buffers the
// whole pipeline+compute+token sum; do not collapse these.
func ConfirmFrozenFen(in EstimateInput) int64 {
	cpus := int64(in.CPUs)
	secs := int64(in.TimeSec)
	var core int64
	if cpus > 0 && secs > 0 {
		core = ceilDiv(cpus*secs*5, 3600)
	}
	buffered := ceilDiv(core*13, 10)
	if core > buffered {
		buffered = core
	}
	return buffered + in.TokenEstimateFen + in.PipelinePriceFen
}

func ceilDiv(n, d int64) int64 {
	if n <= 0 || d <= 0 {
		return 0
	}
	return (n + d - 1) / d
}
