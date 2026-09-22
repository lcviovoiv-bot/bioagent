package billing

import "math"

// ESTIMATE_BUFFER matches Next.js wallet.ts freeze buffer.
const EstimateBuffer = 1.3

// Fen per core-hour for compute estimate.
const ComputeFenPerCoreHour = 5.0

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
