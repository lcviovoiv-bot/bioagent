// Package hpc is the scaffold adapter surface. Mock completes in-process.
// Tianhe is a stub that refuses to invent a cluster job id.
package hpc

const AdapterMock = "mock"

// ExternalID is the mock HPC id. It never uses a yh- prefix.
func ExternalID(jobID string) string {
	return "mock-" + jobID
}

// MockResult is what a sync of a running mock job produces.
type MockResult struct {
	Status    string
	ActualFen int64
}

// CompleteMock marks the job completed and charges the pipeline price.
// The freeze buffer is refunded by billing.Settle.
func CompleteMock(pipelinePriceFen int64) MockResult {
	if pipelinePriceFen < 0 {
		pipelinePriceFen = 0
	}
	return MockResult{Status: "completed", ActualFen: pipelinePriceFen}
}
