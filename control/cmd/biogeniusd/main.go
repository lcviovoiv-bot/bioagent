// Command biogeniusd is the BioGenius control plane.
//
//	serve    HTTP API on :18080 (auth, wallet, mock jobs)
//	worker   one pass that syncs the caller's running mock jobs
//	migrate  apply deploy/schema.sql when CONTROL_DATABASE_URL is postgres
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/client"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/httpapi"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/store"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/store/postgres"
)

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	switch os.Args[1] {
	case "serve":
		os.Exit(serve(os.Args[2:]))
	case "worker":
		os.Exit(worker(os.Args[2:]))
	case "migrate":
		os.Exit(migrate(os.Args[2:]))
	case "-h", "--help", "help":
		usage()
	default:
		fmt.Fprintf(os.Stderr, "unknown command %q\n", os.Args[1])
		usage()
		os.Exit(2)
	}
}

func usage() {
	fmt.Fprintf(os.Stderr, `biogeniusd — BioGenius control plane

  biogeniusd serve [--addr :18080]
  biogeniusd worker [--server http://127.0.0.1:18080]
  biogeniusd migrate [--schema deploy/schema.sql]

Demo login: phone %s password %s
`, store.DemoPhone, store.DemoPassword)
}

func serve(args []string) int {
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	addr := fs.String("addr", getenv("CONTROL_ADDR", ":18080"), "listen address")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	st := store.New()
	var ready httpapi.ReadyFunc
	if dsn := os.Getenv("CONTROL_DATABASE_URL"); dsn != "" {
		ready = func(r *http.Request) error {
			db, err := postgres.Open(r.Context(), dsn)
			if err != nil {
				return err
			}
			return db.Close()
		}
	}
	srv := &http.Server{
		Addr:              *addr,
		Handler:           httpapi.New(st, ready),
		ReadHeaderTimeout: 5 * time.Second,
	}
	errCh := make(chan error, 1)
	go func() {
		log.Printf("biogeniusd serve addr=%s store=memory", *addr)
		errCh <- srv.ListenAndServe()
	}()
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
	select {
	case err := <-errCh:
		if err != nil && err != http.ErrServerClosed {
			log.Printf("serve: %v", err)
			return 1
		}
	case <-sig:
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
	}
	return 0
}

func worker(args []string) int {
	fs := flag.NewFlagSet("worker", flag.ContinueOnError)
	server := fs.String("server", "", "control plane base URL")
	phone := fs.String("phone", store.DemoPhone, "phone used when no token is saved")
	password := fs.String("password", os.Getenv("BGCTL_PASSWORD"), "password (or BGCTL_PASSWORD)")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	c := &client.Client{}
	cfg, cfgErr := loadBgctl()
	switch {
	case *server != "":
		c.BaseURL = *server
	case os.Getenv("CONTROL_URL") != "":
		c.BaseURL = os.Getenv("CONTROL_URL")
	case cfgErr == nil && cfg.Server != "":
		c.BaseURL = cfg.Server
	default:
		c.BaseURL = "http://127.0.0.1:18080"
	}
	if cfgErr == nil {
		c.Token = cfg.Token
	}
	if c.Token == "" {
		pw := *password
		if pw == "" && *phone == store.DemoPhone {
			pw = store.DemoPassword
		}
		if _, _, err := c.Login(*phone, pw); err != nil {
			log.Printf("worker login: %v", err)
			return 1
		}
	}
	jobs, err := c.ListJobs()
	if err != nil {
		log.Printf("worker list: %v", err)
		return 1
	}
	var n int
	for _, job := range jobs {
		if job.Status != "running" {
			continue
		}
		synced, err := c.SyncJob(job.ID)
		if err != nil {
			log.Printf("worker sync %s: %v", job.ID, err)
			return 1
		}
		log.Printf("job=%s status=%s bill=%s adapter=%s", synced.ID, synced.Status, synced.BillStatus, synced.Adapter)
		n++
	}
	log.Printf("worker synced=%d", n)
	return 0
}

func migrate(args []string) int {
	fs := flag.NewFlagSet("migrate", flag.ContinueOnError)
	schemaPath := fs.String("schema", "deploy/schema.sql", "schema file")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	dsn := strings.TrimSpace(os.Getenv("CONTROL_DATABASE_URL"))
	if dsn == "" {
		fmt.Println("CONTROL_DATABASE_URL is empty; memory store needs no migration")
		fmt.Printf("postgres schema: %s\n", *schemaPath)
		return 0
	}
	sqlBytes, err := os.ReadFile(*schemaPath)
	if err != nil {
		log.Printf("read schema: %v", err)
		return 1
	}
	ctx := context.Background()
	db, err := postgres.Open(ctx, dsn)
	if err != nil {
		log.Printf("postgres: %v", err)
		return 1
	}
	defer db.Close()
	if err := postgres.Migrate(ctx, db, string(sqlBytes)); err != nil {
		log.Printf("migrate: %v", err)
		return 1
	}
	fmt.Println("migrated")
	return 0
}

func getenv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

type bgctlFile struct {
	Server string `json:"server"`
	Token  string `json:"token"`
}

func loadBgctl() (bgctlFile, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return bgctlFile{}, err
	}
	raw, err := os.ReadFile(home + "/.biogenius/bgctl.json")
	if err != nil {
		return bgctlFile{}, err
	}
	var cfg bgctlFile
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return bgctlFile{}, err
	}
	return cfg, nil
}
