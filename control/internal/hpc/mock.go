package hpc

import (
	"context"
	"fmt"
	"sync"
)

// SubmitSpec carries resource/estimate hints the mock uses for AccruedFen.
type SubmitSpec struct {
	PipelineID       string
	CPUs             int
	MemMb            int
	TimeSec          int
	PipelinePriceFen int64
	TokenEstimateFen int64
	EstimateFen      int64 // pre-buffer estimate total
	FrozenFen        int64
}

// PollResult is the adapter view of a remote job.
type PollResult struct {
	Status     string // queued|running|completed|failed|cancelled
	AccruedFen int64
	LogTail    string
	Error      string
}

// Adapter is the HPC backend interface (mock for P2).
type Adapter interface {
	Submit(ctx context.Context, jobID string, spec SubmitSpec) (externalID string, err error)
	Poll(ctx context.Context, externalID string) (PollResult, error)
	Cancel(ctx context.Context, externalID string) error
}

type mockJob struct {
	jobID      string
	spec       SubmitSpec
	ticks      int
	cancelled  bool
	completeAt int // ticks before completed (default 2: 1st→running, 2nd→completed)
}

// MockAdapter is deterministic: first Poll → running, second → completed
// with AccruedFen = min(EstimateFen, FrozenFen/2).
type MockAdapter struct {
	mu   sync.Mutex
	jobs map[string]*mockJob
	seq  int
}

func NewMockAdapter() *MockAdapter {
	return &MockAdapter{jobs: make(map[string]*mockJob)}
}

func (m *MockAdapter) Submit(_ context.Context, jobID string, spec SubmitSpec) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.seq++
	ext := fmt.Sprintf("mock-%d-%s", m.seq, jobID[:min(8, len(jobID))])
	m.jobs[ext] = &mockJob{
		jobID:      jobID,
		spec:       spec,
		completeAt: 2,
	}
	return ext, nil
}

func (m *MockAdapter) Poll(_ context.Context, externalID string) (PollResult, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	j, ok := m.jobs[externalID]
	if !ok {
		return PollResult{}, fmt.Errorf("unknown external id %q", externalID)
	}
	if j.cancelled {
		return PollResult{Status: "cancelled", AccruedFen: accrued(j), LogTail: "cancelled"}, nil
	}
	j.ticks++
	if j.ticks < j.completeAt {
		return PollResult{
			Status:     "running",
			AccruedFen: accrued(j) / 2, // partial while running
			LogTail:    fmt.Sprintf("mock tick %d running", j.ticks),
		}, nil
	}
	a := accrued(j)
	return PollResult{
		Status:     "completed",
		AccruedFen: a,
		LogTail:    fmt.Sprintf("mock completed accrued=%d", a),
	}, nil
}

func (m *MockAdapter) Cancel(_ context.Context, externalID string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	j, ok := m.jobs[externalID]
	if !ok {
		return fmt.Errorf("unknown external id %q", externalID)
	}
	j.cancelled = true
	return nil
}

func accrued(j *mockJob) int64 {
	est := j.spec.EstimateFen
	half := j.spec.FrozenFen / 2
	if half < est {
		return half
	}
	return est
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
