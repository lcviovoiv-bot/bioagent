package jobs

import (
	"context"
	"fmt"
	"os"
	"strconv"
)

// CapError is the Next RunningJobCapError (429). Limit is the active-job ceiling.
type CapError struct {
	Limit int
}

func (e *CapError) Error() string {
	return fmt.Sprintf("同时运行任务已达上限 %d", e.Limit)
}

func runningLimit() int {
	raw := os.Getenv("MAX_RUNNING_PER_USER")
	if n, err := strconv.Atoi(raw); err == nil && n > 0 {
		return n
	}
	return 2
}

func countActiveJobs(ctx context.Context, q rowQuery, userID string) (int, error) {
	var n int
	err := q.QueryRow(ctx, `
SELECT count(*) FROM jobs
WHERE user_id=$1 AND status IN ('queued','running','staging_out')`, userID).Scan(&n)
	return n, err
}

func (s *Service) assertCapacity(ctx context.Context, q rowQuery, userID string) error {
	n, err := countActiveJobs(ctx, q, userID)
	if err != nil {
		return err
	}
	limit := runningLimit()
	if n >= limit {
		return &CapError{Limit: limit}
	}
	return nil
}
