package jobs

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/funding"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/billing"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/catalog"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/hpc"
)

var (
	ErrJobNotFound       = errors.New("job not found")
	ErrJobNotCancellable = errors.New("job not cancellable")
	ErrPlanJobMissing    = errors.New("计划已确认但任务缺失")
	ErrInvalidConfirm    = errors.New("pipelineId required")
)

type Job struct {
	ID               string     `json:"id"`
	UserID           string     `json:"userId"`
	PlanID           string     `json:"planId,omitempty"`
	PipelineID       string     `json:"pipelineId"`
	Adapter          string     `json:"adapter"`
	Status           string     `json:"status"`
	ExternalID       string     `json:"externalId"`
	CPUs             int        `json:"cpus"`
	MemMb            int        `json:"memMb"`
	TimeSec          int        `json:"timeSec"`
	PipelinePriceFen int64      `json:"pipelinePriceFen"`
	TokenEstimateFen int64      `json:"tokenEstimateFen"`
	BillID           *string    `json:"billId,omitempty"`
	Error            string     `json:"error,omitempty"`
	LogTail          string     `json:"logTail,omitempty"`
	StartedAt        *time.Time `json:"startedAt,omitempty"`
	EndedAt          *time.Time `json:"endedAt,omitempty"`
	CreatedAt        time.Time  `json:"createdAt"`
	UpdatedAt        time.Time  `json:"updatedAt"`
}

type CreateInput struct {
	PipelineID       string `json:"pipelineId"`
	CPUs             int    `json:"cpus"`
	MemMb            int    `json:"memMb"`
	TimeSec          int    `json:"timeSec"`
	PipelinePriceFen int64  `json:"pipelinePriceFen"`
	TokenEstimateFen int64  `json:"tokenEstimateFen"`
	SampleCount      int    `json:"sampleCount"`
}

// fillCatalogPrice copies the Next catalog price when the caller omitted it
// (zero). A positive pipelinePriceFen stays as an explicit quote, including
// unknown pipeline ids used by tests and bgctl.
func fillCatalogPrice(pipelineID string, price int64, sampleCount, timeSec int) int64 {
	if price != 0 {
		return price
	}
	got, ok := catalog.PriceFen(pipelineID, sampleCount, timeSec)
	if !ok {
		return price
	}
	return got
}

type Service struct {
	Pool    *pgxpool.Pool
	Adapter hpc.Adapter
}

func newID() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func defaults(in *CreateInput) {
	if in.CPUs <= 0 {
		in.CPUs = 1
	}
	if in.MemMb <= 0 {
		in.MemMb = 1024
	}
	if in.TimeSec <= 0 {
		in.TimeSec = 3600
	}
}

// CreateAndStart inserts queued → FreezeForJob → running + Submit.
// Hard gate: no Submit without successful freeze.
func (s *Service) CreateAndStart(ctx context.Context, userID string, in CreateInput) (*Job, error) {
	if in.PipelineID == "" {
		return nil, fmt.Errorf("pipelineId required")
	}
	defaults(&in)
	in.PipelinePriceFen = fillCatalogPrice(in.PipelineID, in.PipelinePriceFen, in.SampleCount, in.TimeSec)
	tx, err := funding.Begin(ctx, s.Pool, userID)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if err = s.assertCapacity(ctx, tx, userID); err != nil {
		return nil, err
	}
	est := billing.EstimateInput{PipelinePriceFen: in.PipelinePriceFen, CPUs: float64(in.CPUs), TimeSec: float64(in.TimeSec), TokenEstimateFen: in.TokenEstimateFen}
	need := billing.FrozenFen(est)
	var available int64
	if err = tx.QueryRow(ctx, "SELECT available FROM public.user_wallets WHERE user_id=$1 FOR UPDATE", userID).Scan(&available); err != nil {
		return nil, err
	}
	if need > 0 && available < need {
		id, issueErr := funding.CreateInsufficientJob(ctx, tx, userID, funding.FailedJobRequest{PipelineID: in.PipelineID, CPUs: in.CPUs, MemMb: in.MemMb, TimeSec: in.TimeSec, PipelinePriceFen: in.PipelinePriceFen, TokenEstimateFen: in.TokenEstimateFen}, need)
		if issueErr != nil {
			return nil, issueErr
		}
		if err = tx.Commit(ctx); err != nil {
			return nil, err
		}
		failed, readErr := s.Get(ctx, userID, id)
		if readErr != nil {
			return nil, readErr
		}
		return failed, &billing.BalanceError{NeedFen: need, AvailableFen: available}
	}
	jobID, err := newID()
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	_, err = tx.Exec(ctx, `INSERT INTO jobs(id,user_id,pipeline_id,adapter,status,cpus,mem_mb,time_sec,pipeline_price_fen,token_estimate_fen,created_at,updated_at) VALUES($1,$2,$3,'mock','queued',$4,$5,$6,$7,$8,$9,$9)`, jobID, userID, in.PipelineID, in.CPUs, in.MemMb, in.TimeSec, in.PipelinePriceFen, in.TokenEstimateFen, now)
	if err != nil {
		return nil, err
	}
	bill, err := billing.FreezeAmount(ctx, tx, userID, jobID, need)
	if err != nil {
		return nil, err
	}
	spec := hpc.SubmitSpec{PipelineID: in.PipelineID, CPUs: in.CPUs, MemMb: in.MemMb, TimeSec: in.TimeSec, PipelinePriceFen: in.PipelinePriceFen, TokenEstimateFen: in.TokenEstimateFen, EstimateFen: int64(billing.EstimateTotalFen(est)), FrozenFen: bill.FrozenFen}
	operation, err := funding.Admit(ctx, tx, userID, jobID, "submit", spec)
	if err != nil {
		return nil, err
	}
	_, err = tx.Exec(ctx, "UPDATE jobs SET bill_id=$2,status='running',started_at=$3,updated_at=$3 WHERE id=$1", jobID, bill.ID, now)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	// The committed sending record is an obligation even if a fence now wins.
	ext, sendErr := s.Adapter.Submit(ctx, jobID, spec)
	observed := map[string]any{"externalId": ext, "outcomeKnown": sendErr == nil}
	if err = funding.Observe(ctx, s.Pool, userID, operation, observed, sendErr != nil); err != nil {
		return nil, err
	}
	if sendErr != nil {
		return nil, fmt.Errorf("submit outcome unknown")
	}
	_, err = s.accountExec(ctx, userID, "UPDATE jobs SET external_id=$2,updated_at=now() WHERE id=$1", jobID, ext)
	if err != nil {
		return nil, err
	}
	return s.getByID(ctx, jobID)
}

func (s *Service) accountExec(ctx context.Context, userID, sql string, args ...any) (pgconn.CommandTag, error) {
	tx, err := funding.Begin(ctx, s.Pool, userID)
	if err != nil {
		return pgconn.CommandTag{}, err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, sql, args...)
	if err != nil {
		return tag, err
	}
	return tag, tx.Commit(ctx)
}

func (s *Service) Get(ctx context.Context, userID, jobID string) (*Job, error) {
	j, err := s.getByID(ctx, jobID)
	if err != nil {
		return nil, err
	}
	if j.UserID != userID {
		return nil, ErrJobNotFound
	}
	return j, nil
}

func (s *Service) List(ctx context.Context, userID string) ([]Job, error) {
	rows, err := s.Pool.Query(ctx, `
SELECT id, user_id, plan_id, pipeline_id, adapter, status, external_id, cpus, mem_mb, time_sec,
  pipeline_price_fen, token_estimate_fen, bill_id, error, log_tail,
  started_at, ended_at, created_at, updated_at
FROM jobs WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Job
	for rows.Next() {
		j, err := scanJob(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *j)
	}
	return out, rows.Err()
}

// Sync polls the adapter and settles/forfeits on terminal status.
func (s *Service) Sync(ctx context.Context, userID, jobID string) (*Job, error) {
	j, err := s.Get(ctx, userID, jobID)
	if err != nil {
		return nil, err
	}
	if isTerminal(j.Status) {
		return j, nil
	}
	if j.ExternalID == "" {
		return j, nil
	}
	operation, err := funding.StartOperation(ctx, s.Pool, j.UserID, j.ID, "poll", map[string]string{"externalId": j.ExternalID})
	if err != nil {
		return nil, err
	}
	pr, err := s.Adapter.Poll(ctx, j.ExternalID)
	observeErr := funding.Observe(ctx, s.Pool, j.UserID, operation, pr, err != nil)
	if observeErr != nil {
		return nil, observeErr
	}
	if err != nil {
		return nil, err
	}
	_, _ = s.accountExec(ctx, j.UserID, `
UPDATE jobs SET log_tail=$2, updated_at=now() WHERE id=$1`, j.ID, pr.LogTail)

	switch pr.Status {
	case "running", "queued":
		if j.Status != "running" {
			_, _ = s.accountExec(ctx, j.UserID, `UPDATE jobs SET status='running', updated_at=now() WHERE id=$1`, j.ID)
		}
		return s.getByID(ctx, j.ID)

	case "completed":
		if _, err := billing.SettleBill(ctx, s.Pool, userID, jobID, pr.AccruedFen); err != nil {
			return nil, fmt.Errorf("settle: %w", err)
		}
		now := time.Now().UTC()
		_, err = s.accountExec(ctx, j.UserID, `
UPDATE jobs SET status='completed', log_tail=$2, ended_at=$3, updated_at=$3 WHERE id=$1`,
			j.ID, pr.LogTail, now)
		if err != nil {
			return nil, err
		}
		return s.getByID(ctx, j.ID)

	case "failed":
		actual := pr.AccruedFen
		if _, err := billing.SettleBill(ctx, s.Pool, userID, jobID, actual); err != nil {
			return nil, fmt.Errorf("settle failed job: %w", err)
		}
		now := time.Now().UTC()
		errMsg := pr.Error
		if errMsg == "" {
			errMsg = "adapter failed"
		}
		_, err = s.accountExec(ctx, j.UserID, `
UPDATE jobs SET status='failed', error=$2, log_tail=$3, ended_at=$4, updated_at=$4 WHERE id=$1`,
			j.ID, errMsg, pr.LogTail, now)
		if err != nil {
			return nil, err
		}
		return s.getByID(ctx, j.ID)

	case "cancelled":
		if _, err := billing.ForfeitBill(ctx, s.Pool, userID, jobID, pr.AccruedFen); err != nil {
			return nil, fmt.Errorf("forfeit: %w", err)
		}
		now := time.Now().UTC()
		_, err = s.accountExec(ctx, j.UserID, `
UPDATE jobs SET status='cancelled', log_tail=$2, ended_at=$3, updated_at=$3 WHERE id=$1`,
			j.ID, pr.LogTail, now)
		if err != nil {
			return nil, err
		}
		return s.getByID(ctx, j.ID)

	default:
		return s.getByID(ctx, j.ID)
	}
}

// Cancel marks cancelled and forfeits the bill (actual so far from adapter if possible).
func (s *Service) Cancel(ctx context.Context, userID, jobID string) (*Job, error) {
	j, err := s.Get(ctx, userID, jobID)
	if err != nil {
		return nil, err
	}
	if isTerminal(j.Status) {
		return nil, ErrJobNotCancellable
	}
	var accrued int64
	if j.ExternalID != "" {
		operation, err := funding.StartOperation(ctx, s.Pool, j.UserID, j.ID, "cancel", map[string]string{"externalId": j.ExternalID})
		if err != nil {
			return nil, err
		}
		cancelErr := s.Adapter.Cancel(ctx, j.ExternalID)
		if err = funding.Observe(ctx, s.Pool, j.UserID, operation, map[string]bool{"acknowledged": cancelErr == nil}, cancelErr != nil); err != nil {
			return nil, err
		}
		if cancelErr != nil {
			return nil, fmt.Errorf("cancel outcome unknown")
		}
		pollOperation, err := funding.StartOperation(ctx, s.Pool, j.UserID, j.ID, "poll", map[string]string{"externalId": j.ExternalID})
		if err != nil {
			return nil, err
		}
		pr, pollErr := s.Adapter.Poll(ctx, j.ExternalID)
		if err = funding.Observe(ctx, s.Pool, j.UserID, pollOperation, pr, pollErr != nil); err != nil {
			return nil, err
		}
		if pollErr != nil || (pr.Status != "cancelled" && pr.Status != "completed" && pr.Status != "failed") {
			return nil, fmt.Errorf("cancel reconciliation required")
		}
		accrued = pr.AccruedFen
	} else {
		var submitted bool
		if err = s.Pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM bioagent_funding.operations WHERE user_id=$1 AND job_id=$2 AND kind='submit')", j.UserID, j.ID).Scan(&submitted); err != nil {
			return nil, err
		}
		if submitted || j.Adapter != "confirm" || j.Status != "queued" {
			return nil, fmt.Errorf("untracked submit reconciliation required")
		}
	}
	if j.BillID != nil && *j.BillID != "" {
		if _, err := billing.ForfeitBill(ctx, s.Pool, userID, jobID, accrued); err != nil {
			return nil, fmt.Errorf("forfeit: %w", err)
		}
	}
	now := time.Now().UTC()
	_, err = s.accountExec(ctx, j.UserID, `
UPDATE jobs SET status='cancelled', ended_at=$2, updated_at=$2 WHERE id=$1`, j.ID, now)
	if err != nil {
		return nil, err
	}
	return s.getByID(ctx, j.ID)
}

// ListRunningIDs returns (userID, jobID) pairs for background sync.
func (s *Service) ListRunning(ctx context.Context) ([]Job, error) {
	rows, err := s.Pool.Query(ctx, `
SELECT id, user_id, plan_id, pipeline_id, adapter, status, external_id, cpus, mem_mb, time_sec,
  pipeline_price_fen, token_estimate_fen, bill_id, error, log_tail,
  started_at, ended_at, created_at, updated_at
FROM jobs WHERE status='running' AND adapter='mock' ORDER BY started_at ASC NULLS LAST LIMIT 50`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Job
	for rows.Next() {
		j, err := scanJob(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *j)
	}
	return out, rows.Err()
}

// PauseForfeit charges min(actual, frozen) and releases the rest, then marks
// the job paused_forfeit. A settled bill is left alone. Repeating a forfeit
// does not charge again.
func (s *Service) PauseForfeit(ctx context.Context, jobID string, actualFen int64) (*Job, error) {
	if actualFen < 0 {
		return nil, billing.ErrInvalidAmount
	}
	j, err := s.getByID(ctx, jobID)
	if err != nil {
		return nil, err
	}
	if j.Status == "paused_forfeit" {
		return j, nil
	}
	if isTerminal(j.Status) {
		return nil, ErrJobNotCancellable
	}
	if j.BillID == nil || *j.BillID == "" {
		return nil, billing.ErrBillNotFound
	}
	bill, err := billing.ForfeitBill(ctx, s.Pool, j.UserID, j.ID, actualFen)
	if err != nil {
		return nil, err
	}
	if bill.Status == "settled" {
		return nil, ErrJobNotCancellable
	}
	now := time.Now().UTC()
	_, err = s.accountExec(ctx, j.UserID, `
UPDATE jobs SET status='paused_forfeit', ended_at=$2, updated_at=$2,
  log_tail = log_tail || $3
WHERE id=$1`, j.ID, now, "\n[watchdog] 欠费熔断，已保护现场\n")
	if err != nil {
		return nil, err
	}
	return s.getByID(ctx, j.ID)
}

func isTerminal(status string) bool {
	switch status {
	case "completed", "failed", "cancelled", "paused_forfeit":
		return true
	default:
		return false
	}
}

type rowQuery interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func (s *Service) getByID(ctx context.Context, jobID string) (*Job, error) {
	return getJobQ(ctx, s.Pool, jobID)
}

func getJobQ(ctx context.Context, q rowQuery, jobID string) (*Job, error) {
	row := q.QueryRow(ctx, `
SELECT id, user_id, plan_id, pipeline_id, adapter, status, external_id, cpus, mem_mb, time_sec,
  pipeline_price_fen, token_estimate_fen, bill_id, error, log_tail,
  started_at, ended_at, created_at, updated_at
FROM jobs WHERE id=$1`, jobID)
	j, err := scanJob(row)
	if err == pgx.ErrNoRows {
		return nil, ErrJobNotFound
	}
	return j, err
}

type scannable interface {
	Scan(dest ...any) error
}

func scanJob(row scannable) (*Job, error) {
	var j Job
	var billID *string
	err := row.Scan(
		&j.ID, &j.UserID, &j.PlanID, &j.PipelineID, &j.Adapter, &j.Status, &j.ExternalID,
		&j.CPUs, &j.MemMb, &j.TimeSec, &j.PipelinePriceFen, &j.TokenEstimateFen,
		&billID, &j.Error, &j.LogTail, &j.StartedAt, &j.EndedAt, &j.CreatedAt, &j.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	j.BillID = billID
	return &j, nil
}
