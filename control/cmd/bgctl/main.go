// Command bgctl is the control-plane CLI.
//
//	bgctl login --phone 13800000000 --password demo1234
//	bgctl me
//	bgctl wallet
//	bgctl jobs submit --pipeline plot-agent-v1
//	bgctl jobs list
//	bgctl jobs get <id>
//	bgctl jobs sync <id>
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/client"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/store"
)

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	switch os.Args[1] {
	case "login":
		os.Exit(login(os.Args[2:]))
	case "me":
		os.Exit(me(os.Args[2:]))
	case "wallet":
		os.Exit(wallet(os.Args[2:]))
	case "jobs":
		os.Exit(jobs(os.Args[2:]))
	case "-h", "--help", "help":
		usage()
	default:
		fmt.Fprintf(os.Stderr, "unknown command %q\n", os.Args[1])
		usage()
		os.Exit(2)
	}
}

func usage() {
	fmt.Fprintf(os.Stderr, `bgctl — BioGenius control-plane CLI

  bgctl login --phone %s [--password %s]
  bgctl me
  bgctl wallet
  bgctl jobs submit [--pipeline plot-agent-v1] [--cpus 1] [--time 60]
  bgctl jobs list
  bgctl jobs get <id>
  bgctl jobs sync <id>

Server default http://127.0.0.1:18080 (flag --server or CONTROL_URL).
Token file: ~/.biogenius/bgctl.json (mode 0600). Password may come from BGCTL_PASSWORD.
`, store.DemoPhone, store.DemoPassword)
}

type config struct {
	Server string `json:"server"`
	Token  string `json:"token"`
}

func login(args []string) int {
	fs := flag.NewFlagSet("login", flag.ContinueOnError)
	server := fs.String("server", defaultServer(), "control plane base URL")
	phone := fs.String("phone", store.DemoPhone, "phone")
	password := fs.String("password", os.Getenv("BGCTL_PASSWORD"), "password (or BGCTL_PASSWORD)")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	pw := *password
	if pw == "" && *phone == store.DemoPhone {
		pw = store.DemoPassword
	}
	if pw == "" {
		fmt.Fprintln(os.Stderr, "password required (--password or BGCTL_PASSWORD)")
		return 2
	}
	c := &client.Client{BaseURL: *server}
	token, user, err := c.Login(*phone, pw)
	if err != nil {
		fmt.Fprintf(os.Stderr, "login: %v\n", err)
		return 1
	}
	if err := save(config{Server: *server, Token: token}); err != nil {
		fmt.Fprintf(os.Stderr, "save config: %v\n", err)
		return 1
	}
	fmt.Printf("logged in %s (%s)\n", user.Phone, user.Nickname)
	return 0
}

func me(args []string) int {
	c, code := authed(args, "me")
	if c == nil {
		return code
	}
	user, err := c.Me()
	if err != nil {
		fmt.Fprintf(os.Stderr, "me: %v\n", err)
		return 1
	}
	fmt.Printf("%s\t%s\t%s\n", user.ID, user.Phone, user.Nickname)
	return 0
}

func wallet(args []string) int {
	c, code := authed(args, "wallet")
	if c == nil {
		return code
	}
	w, err := c.Wallet()
	if err != nil {
		fmt.Fprintf(os.Stderr, "wallet: %v\n", err)
		return 1
	}
	fmt.Printf("available_fen=%d frozen_fen=%d\n", w.AvailableFen, w.FrozenFen)
	return 0
}

func jobs(args []string) int {
	if len(args) == 0 {
		usage()
		return 2
	}
	switch args[0] {
	case "submit":
		return submit(args[1:])
	case "list":
		return list(args[1:])
	case "get":
		return syncOne(args[1:], "get")
	case "sync":
		return syncOne(args[1:], "sync")
	default:
		fmt.Fprintf(os.Stderr, "unknown jobs command %q\n", args[0])
		return 2
	}
}

func submit(args []string) int {
	fs := flag.NewFlagSet("jobs submit", flag.ContinueOnError)
	server := fs.String("server", "", "control plane base URL")
	pipeline := fs.String("pipeline", "plot-agent-v1", "pipeline id")
	cpus := fs.Int("cpus", 1, "cpus")
	timeSec := fs.Int("time", 60, "wall time seconds")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	c, err := clientFrom(*server)
	if err != nil {
		fmt.Fprintf(os.Stderr, "%v\n", err)
		return 1
	}
	job, err := c.SubmitJob(*pipeline, *cpus, *timeSec)
	if err != nil {
		fmt.Fprintf(os.Stderr, "submit: %v\n", err)
		return 1
	}
	fmt.Printf("%s\t%s\t%s\t%s\n", job.ID, job.Status, job.Adapter, job.ExternalID)
	return 0
}

func list(args []string) int {
	c, code := authed(args, "jobs list")
	if c == nil {
		return code
	}
	jobs, err := c.ListJobs()
	if err != nil {
		fmt.Fprintf(os.Stderr, "list: %v\n", err)
		return 1
	}
	for _, job := range jobs {
		fmt.Printf("%s\t%s\t%s\t%s\n", job.ID, job.PipelineID, job.Status, job.BillStatus)
	}
	return 0
}

func syncOne(args []string, name string) int {
	fs := flag.NewFlagSet("jobs "+name, flag.ContinueOnError)
	server := fs.String("server", "", "control plane base URL")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if fs.NArg() != 1 {
		fmt.Fprintf(os.Stderr, "usage: bgctl jobs %s <id>\n", name)
		return 2
	}
	c, err := clientFrom(*server)
	if err != nil {
		fmt.Fprintf(os.Stderr, "%v\n", err)
		return 1
	}
	job, err := c.SyncJob(fs.Arg(0))
	if err != nil {
		fmt.Fprintf(os.Stderr, "%s: %v\n", name, err)
		return 1
	}
	fmt.Printf("%s\t%s\t%s\t%s\n", job.ID, job.Status, job.BillStatus, job.ExternalID)
	return 0
}

func authed(args []string, name string) (*client.Client, int) {
	fs := flag.NewFlagSet(name, flag.ContinueOnError)
	server := fs.String("server", "", "control plane base URL")
	if err := fs.Parse(args); err != nil {
		return nil, 2
	}
	c, err := clientFrom(*server)
	if err != nil {
		fmt.Fprintf(os.Stderr, "%v\n", err)
		return nil, 1
	}
	return c, 0
}

func clientFrom(server string) (*client.Client, error) {
	cfg, err := load()
	if err != nil {
		return nil, err
	}
	if server != "" {
		cfg.Server = server
	}
	if cfg.Server == "" {
		cfg.Server = defaultServer()
	}
	if cfg.Token == "" {
		return nil, fmt.Errorf("not logged in; run bgctl login")
	}
	return &client.Client{BaseURL: cfg.Server, Token: cfg.Token}, nil
}

func defaultServer() string {
	if v := os.Getenv("CONTROL_URL"); v != "" {
		return v
	}
	return "http://127.0.0.1:18080"
}

func configPath() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".biogenius", "bgctl.json"), nil
}

func load() (config, error) {
	path, err := configPath()
	if err != nil {
		return config{}, err
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return config{}, fmt.Errorf("not logged in; run bgctl login")
		}
		return config{}, err
	}
	var cfg config
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return config{}, err
	}
	return cfg, nil
}

func save(cfg config) error {
	path, err := configPath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	raw = append(raw, '\n')
	return os.WriteFile(path, raw, 0o600)
}
