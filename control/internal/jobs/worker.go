package jobs

import (
	"context"
	"log"
	"time"
)

// StartWorker polls running mock jobs every interval until ctx is done.
func StartWorker(ctx context.Context, svc *Service, interval time.Duration) {
	if interval <= 0 {
		interval = 2 * time.Second
	}
	go func() {
		t := time.NewTicker(interval)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				jobs, err := svc.ListRunning(ctx)
				if err != nil {
					if ctx.Err() != nil {
						return
					}
					log.Printf("jobs worker list: %v", err)
					continue
				}
				for _, j := range jobs {
					if _, err := svc.Sync(ctx, j.UserID, j.ID); err != nil && ctx.Err() == nil {
						log.Printf("jobs worker sync %s: %v", j.ID, err)
					}
				}
			}
		}
	}()
}
