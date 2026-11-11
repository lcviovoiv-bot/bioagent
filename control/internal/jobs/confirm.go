package jobs

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/billing"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/funding"
)

// ConfirmInput is the billing payload for plan confirm. Resource fields are
// used as given (zero compute when cpus or timeSec is 0). A nil
// TokenEstimateFen means the Next confirm pad of 15 fen.
type ConfirmInput struct {
	PipelineID       string
	PipelinePriceFen int64
	CPUs             int
	MemMb            int
	TimeSec          int
	TokenEstimateFen *int64
	SampleCount      int
}

type ConfirmResult struct {
	Job  *Job              `json:"job"`
	Bill *billing.TaskBill `json:"bill"`
}

var errLegacyAdmissionRetired = errors.New("legacy_job_creation_retired")

// replayConfirmedPlan returns only a complete, owned historical binding.
// A read-only snapshot keeps concurrent settlement from mixing job and bill views.
func (s *Service) replayConfirmedPlan(ctx context.Context, userID, planID, pipelineID string) (*ConfirmResult, error) {
	tx, err := s.Pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	var jobID, billID *string
	err = tx.QueryRow(ctx, `
SELECT job_id, bill_id FROM plan_confirms
WHERE user_id=$1 AND plan_id=$2 AND status='confirmed'`, userID, planID).Scan(&jobID, &billID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errLegacyAdmissionRetired
	}
	if err != nil {
		return nil, err
	}
	if jobID == nil || *jobID == "" || billID == nil || *billID == "" {
		return nil, ErrJobNotFound
	}
	job, err := getJobQ(ctx, tx, *jobID)
	if err != nil {
		return nil, err
	}
	if job.UserID != userID || job.PlanID != planID || job.PipelineID != pipelineID || job.BillID == nil || *job.BillID != *billID {
		return nil, ErrJobNotFound
	}
	bill, err := billing.QueryBill(ctx, tx, userID, job.ID)
	if errors.Is(err, billing.ErrBillNotFound) {
		return nil, ErrJobNotFound
	}
	if err != nil {
		return nil, err
	}
	if bill.ID != *billID {
		return nil, ErrJobNotFound
	}
	return &ConfirmResult{Job: job, Bill: bill}, tx.Commit(ctx)
}

// ConfirmPlan freezes credits for a plan and records planId/jobId/billId.
// A second confirm for the same user+plan returns the existing job and does
// not freeze again. Insufficient balance leaves the plan open so a retry can
// freeze, and returns *billing.BalanceError.
//
// This does not submit to the Python agent gateway. The bill stays running
// until settle or forfeit (wallet settle/forfeit, or job cancel).
func (s *Service) ConfirmPlan(ctx context.Context, userID, planID string, in ConfirmInput) (*ConfirmResult, error) {
	if planID == "" || in.PipelineID == "" {
		return nil, ErrInvalidConfirm
	}
	if in.PipelinePriceFen < 0 || in.CPUs < 0 || in.MemMb < 0 || in.TimeSec < 0 || in.SampleCount < 0 {
		return nil, billing.ErrInvalidAmount
	}
	in.PipelinePriceFen = fillCatalogPrice(in.PipelineID, in.PipelinePriceFen, in.SampleCount, in.TimeSec)
	token := billing.ConfirmTokenEstimateFen
	if in.TokenEstimateFen != nil {
		if *in.TokenEstimateFen < 0 {
			return nil, billing.ErrInvalidAmount
		}
		token = *in.TokenEstimateFen
	}
	frozen := billing.ConfirmFrozenFen(billing.EstimateInput{
		PipelinePriceFen: in.PipelinePriceFen,
		CPUs:             float64(in.CPUs),
		TimeSec:          float64(in.TimeSec),
		TokenEstimateFen: token,
	})

	tx, err := funding.Begin(ctx, s.Pool, userID)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `
INSERT INTO plan_confirms(user_id, plan_id, status)
VALUES ($1, $2, 'open')
ON CONFLICT (user_id, plan_id) DO NOTHING`, userID, planID); err != nil {
		return nil, err
	}

	var status string
	var existingJob, existingBill *string
	err = tx.QueryRow(ctx, `
SELECT status, job_id, bill_id FROM plan_confirms
WHERE user_id=$1 AND plan_id=$2 FOR UPDATE`, userID, planID).Scan(&status, &existingJob, &existingBill)
	if err != nil {
		return nil, err
	}

	if status == "confirmed" {
		if existingJob == nil || *existingJob == "" {
			return nil, ErrPlanJobMissing
		}
		job, err := getJobQ(ctx, tx, *existingJob)
		if err != nil {
			return nil, err
		}
		if job.UserID != userID {
			return nil, ErrJobNotFound
		}
		var bill *billing.TaskBill
		if job.BillID != nil && *job.BillID != "" {
			bill, err = billing.QueryBill(ctx, tx, userID, job.ID)
			if err != nil {
				return nil, err
			}
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		return &ConfirmResult{Job: job, Bill: bill}, nil
	}

	if err := s.assertCapacity(ctx, tx, userID); err != nil {
		return nil, err
	}
	jobID, err := newID()
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	_, err = tx.Exec(ctx, `
INSERT INTO jobs(id, user_id, plan_id, pipeline_id, adapter, status, cpus, mem_mb, time_sec,
  pipeline_price_fen, token_estimate_fen, created_at, updated_at)
VALUES ($1,$2,$3,$4,'confirm','queued',$5,$6,$7,$8,$9,$10,$10)`,
		jobID, userID, planID, in.PipelineID, in.CPUs, in.MemMb, in.TimeSec,
		in.PipelinePriceFen, token, now)
	if err != nil {
		return nil, err
	}

	bill, err := billing.FreezeAmount(ctx, tx, userID, jobID, frozen)
	if err != nil {
		var bal *billing.BalanceError
		if errors.As(err, &bal) {
			if _, uerr := tx.Exec(ctx, `
UPDATE jobs SET status='failed', error=$2, ended_at=now(), updated_at=now()
WHERE id=$1`, jobID, bal.Error()); uerr != nil {
				return nil, uerr
			}
			if cerr := tx.Commit(ctx); cerr != nil {
				return nil, cerr
			}
			return nil, bal
		}
		return nil, err
	}

	if _, err := tx.Exec(ctx, `UPDATE jobs SET bill_id=$2, updated_at=now() WHERE id=$1`, jobID, bill.ID); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `
UPDATE plan_confirms
SET status='confirmed', job_id=$3, bill_id=$4, updated_at=now()
WHERE user_id=$1 AND plan_id=$2`, userID, planID, jobID, bill.ID); err != nil {
		return nil, err
	}
	job, err := getJobQ(ctx, tx, jobID)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &ConfirmResult{Job: job, Bill: bill}, nil
}
