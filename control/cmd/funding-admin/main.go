// Explicit operator command. Never invoked by serve or db.Migrate.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/funding"
	"os"
	"time"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "funding operator action failed; no activation evidence issued")
		os.Exit(1)
	}
}
func run() error {
	if len(os.Args) < 2 {
		return funding.ErrNotReady
	}
	flags := flag.NewFlagSet("funding-admin", flag.ContinueOnError)
	user := flags.String("user", "", "persisted Go user ID")
	id := flags.String("fence-id", "", "immutable 64-hex operation ID")
	installAck := flags.Bool("ack-offline-install", false, "explicit offline installation authorization")
	fenceAck := flags.Bool("ack-irreversible", false, "explicit authorization to deny all financial writes for this account")
	if err := flags.Parse(os.Args[2:]); err != nil {
		return err
	}
	if flags.NArg() != 0 {
		return funding.ErrNotReady
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		return funding.ErrNotReady
	}
	p, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return err
	}
	defer p.Close()
	switch os.Args[1] {
	case "install":
		if !*installAck {
			return funding.ErrNotReady
		}
		return funding.Install(ctx, p)
	case "ready":
		return funding.AssertReady(ctx, p)
	case "fence":
		if !*fenceAck {
			return funding.ErrNotReady
		}
		if err = funding.Fence(ctx, p, *user, *id); err != nil {
			return err
		}
		return json.NewEncoder(os.Stdout).Encode(map[string]any{"action": "fence_committed", "userId": *user, "fenceId": *id, "historicalDrainRequired": true, "productionAccepted": false})
	case "snapshot":
		m, err := funding.Snapshot(ctx, p, *user)
		if err != nil {
			return err
		}
		return json.NewEncoder(os.Stdout).Encode(m)
	default:
		return funding.ErrNotReady
	}
}
