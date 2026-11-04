package main

import (
	"context"
	"flag"
	"fmt"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/demopolicy"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/auth"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/billing"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/catalog"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/config"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/db"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/funding"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/hpc"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/jobs"
)

const version = "0.7.0-p7"

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintf(os.Stderr, "usage: biogeniusd <serve|migrate|seed-demo|version>\n")
		os.Exit(2)
	}
	cmd := os.Args[1]
	switch cmd {
	case "version":
		fmt.Println("biogeniusd " + version)
	case "seed-demo":
		if !demopolicy.Allowed() {
			log.Fatal("demo requires explicit development opt-in")
		}
		ctx := context.Background()
		pool, err := db.Connect(ctx, config.Load().DatabaseURL)
		if err != nil {
			log.Fatal(err)
		}
		defer pool.Close()
		if err := db.SeedDemo(ctx, pool); err != nil {
			log.Fatal(err)
		}
		fmt.Println("demo seed ok")
	case "migrate":
		cfg := config.Load()
		ctx := context.Background()
		pool, err := db.Connect(ctx, cfg.DatabaseURL)
		if err != nil {
			log.Fatalf("db: %v", err)
		}
		defer pool.Close()
		if err := db.Migrate(ctx, pool); err != nil {
			log.Fatalf("migrate: %v", err)
		}
		fmt.Println("migrate ok")
	case "diagnose":
		cfg := config.Load()
		ctx := context.Background()
		pool, err := db.Connect(ctx, cfg.DatabaseURL)
		if err != nil {
			log.Fatalf("db: %v", err)
		}
		defer pool.Close()
		if err := funding.AssertSchema(ctx, pool); err != nil {
			fmt.Println("schema: FAIL", err)
		} else {
			fmt.Println("schema: ok")
		}
		for _, role := range strings.Split(os.Getenv("BIOAGENT_FUNDING_WRITER_ROLES"), ",") {
			role = strings.TrimSpace(role)
			if role == "" {
				continue
			}
			if err := funding.AssertRole(ctx, pool, role); err != nil {
				fmt.Println("role", role, ": FAIL", err)
			} else {
				fmt.Println("role", role, ": ok")
			}
		}
		if err := funding.AssertReady(ctx, pool); err != nil {
			fmt.Println("ready: FAIL", err)
		} else {
			fmt.Println("ready: ok")
		}
	case "serve":
		serve()
	default:
		fmt.Fprintf(os.Stderr, "unknown command %q\n", cmd)
		os.Exit(2)
	}
}

func serve() {
	addr := flag.String("addr", "127.0.0.1:8080", "listen address")
	flag.CommandLine.Parse(os.Args[2:])

	cfg := config.Load()
	ctx := context.Background()
	pool, err := db.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Printf("warning: db not ready yet: %v (health/catalog still serve)", err)
	} else {
		defer pool.Close()
		// Installation/migration belongs to the separate operator, never serve.
		if err := funding.AssertReady(ctx, pool); err != nil {
			log.Fatal("funding isolation schema/role not ready")
		}
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		status := "ok"
		dbOK := false
		if pool != nil {
			if err := pool.Ping(r.Context()); err == nil {
				dbOK = true
			}
		}
		fmt.Fprintf(w, `{"status":%q,"service":"biogeniusd","version":%q,"db":%v,"time":%q}`,
			status, version, dbOK, time.Now().UTC().Format(time.RFC3339))
	})
	catalog.Register(mux)

	authH := &auth.Handler{Pool: pool}
	authH.Register(mux)
	billH := &billing.Handler{Pool: pool}
	billH.Register(mux)

	adapter := hpc.NewMockAdapter()
	jobsH := jobs.NewHandler(pool, adapter)
	jobsH.Register(mux)

	handler := auth.Middleware(pool)(mux)

	srv := &http.Server{Addr: *addr, Handler: handler, ReadHeaderTimeout: 5 * time.Second}

	workerCtx, workerCancel := context.WithCancel(context.Background())
	defer workerCancel()
	if pool != nil {
		jobs.StartWorker(workerCtx, jobsH.Service, 2*time.Second)
	}

	go func() {
		log.Printf("biogeniusd %s listening on %s", version, *addr)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatal(err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop
	workerCancel()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
}
