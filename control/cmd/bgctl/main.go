package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"

	"github.com/spf13/cobra"
)

const cliVersion = "0.4.0-p4"

func main() {
	root := &cobra.Command{
		Use:           "bgctl",
		Short:         "BioGenius control-plane CLI",
		SilenceUsage:  true,
		SilenceErrors: true,
	}

	root.AddCommand(versionCmd())
	root.AddCommand(loginCmd())
	root.AddCommand(logoutCmd())
	root.AddCommand(meCmd())
	root.AddCommand(walletCmd())
	root.AddCommand(jobsCmd())

	if err := root.Execute(); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func versionCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "version",
		Short: "Print CLI version; probe server /health",
		RunE: func(cmd *cobra.Command, args []string) error {
			fmt.Printf("bgctl %s\n", cliVersion)
			c, err := newClient()
			if err != nil {
				return err
			}
			code, data, err := c.do("GET", "/health", nil)
			if err != nil {
				fmt.Printf("server: unreachable (%v)\n", err)
				return nil
			}
			if code != 200 {
				fmt.Printf("server: HTTP %d\n", code)
				return nil
			}
			var h struct {
				Status  string `json:"status"`
				Service string `json:"service"`
				Version string `json:"version"`
			}
			_ = json.Unmarshal(data, &h)
			fmt.Printf("server: %s %s (%s) @ %s\n", h.Service, h.Version, h.Status, c.base)
			return nil
		},
	}
}

func loginCmd() *cobra.Command {
	var phone, password string
	cmd := &cobra.Command{
		Use:   "login",
		Short: "Login and persist zs_session cookie",
		RunE: func(cmd *cobra.Command, args []string) error {
			if phone == "" || password == "" {
				return fmt.Errorf("--phone and --password required")
			}
			c, err := newClient()
			if err != nil {
				return err
			}
			code, data, err := c.do("POST", "/v1/auth/login", map[string]string{
				"phone":    phone,
				"password": password,
			})
			if err != nil {
				return err
			}
			if err := c.mustOK(code, data); err != nil {
				return err
			}
			var resp struct {
				User struct {
					ID          string `json:"id"`
					Phone       string `json:"phone"`
					DisplayName string `json:"displayName"`
				} `json:"user"`
				Expires string `json:"expires"`
			}
			_ = json.Unmarshal(data, &resp)
			fmt.Printf("logged in as %s (%s) expires %s\n",
				resp.User.Phone, resp.User.DisplayName, resp.Expires)
			fmt.Printf("session: %s\n", c.sessPath)
			return nil
		},
	}
	cmd.Flags().StringVar(&phone, "phone", "", "phone number")
	cmd.Flags().StringVar(&password, "password", "", "password")
	return cmd
}

func logoutCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "logout",
		Short: "Logout and clear local session",
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := newClient()
			if err != nil {
				return err
			}
			code, data, err := c.do("POST", "/v1/auth/logout", nil)
			if err != nil {
				return err
			}
			_ = c.clearSession()
			if err := c.mustOK(code, data); err != nil {
				// still cleared local; report server error
				return err
			}
			fmt.Println("logged out")
			return nil
		},
	}
}

func meCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "me",
		Short: "Show current user + wallet snapshot",
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := newClient()
			if err != nil {
				return err
			}
			code, data, err := c.do("GET", "/v1/me", nil)
			if err != nil {
				return err
			}
			if err := c.mustOK(code, data); err != nil {
				return err
			}
			var resp struct {
				User struct {
					ID          string `json:"id"`
					Phone       string `json:"phone"`
					DisplayName string `json:"displayName"`
				} `json:"user"`
				Wallet struct {
					AvailableFen int64 `json:"availableFen"`
					FrozenFen    int64 `json:"frozenFen"`
				} `json:"wallet"`
			}
			if err := json.Unmarshal(data, &resp); err != nil {
				fmt.Println(prettyJSON(data))
				return nil
			}
			fmt.Printf("user %s phone=%s name=%s\n", resp.User.ID, resp.User.Phone, resp.User.DisplayName)
			fmt.Printf("wallet available=%d fen frozen=%d fen\n", resp.Wallet.AvailableFen, resp.Wallet.FrozenFen)
			return nil
		},
	}
}

func walletCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "wallet",
		Short: "Show wallet balance",
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := newClient()
			if err != nil {
				return err
			}
			code, data, err := c.do("GET", "/v1/wallet", nil)
			if err != nil {
				return err
			}
			if err := c.mustOK(code, data); err != nil {
				return err
			}
			var w struct {
				UserID       string `json:"userId"`
				AvailableFen int64  `json:"availableFen"`
				FrozenFen    int64  `json:"frozenFen"`
			}
			if err := json.Unmarshal(data, &w); err != nil {
				fmt.Println(prettyJSON(data))
				return nil
			}
			fmt.Printf("wallet available=%d fen frozen=%d fen (user %s)\n",
				w.AvailableFen, w.FrozenFen, w.UserID)
			return nil
		},
	}

	var fen int64
	recharge := &cobra.Command{
		Use:   "recharge",
		Short: "Recharge wallet (amountFen)",
		RunE: func(cmd *cobra.Command, args []string) error {
			if fen <= 0 {
				return fmt.Errorf("--fen must be > 0")
			}
			c, err := newClient()
			if err != nil {
				return err
			}
			code, data, err := c.do("POST", "/v1/wallet/recharge", map[string]int64{
				"amountFen": fen,
			})
			if err != nil {
				return err
			}
			if err := c.mustOK(code, data); err != nil {
				return err
			}
			var w struct {
				AvailableFen int64 `json:"availableFen"`
				FrozenFen    int64 `json:"frozenFen"`
			}
			_ = json.Unmarshal(data, &w)
			fmt.Printf("recharged +%d fen → available=%d frozen=%d\n", fen, w.AvailableFen, w.FrozenFen)
			return nil
		},
	}
	recharge.Flags().Int64Var(&fen, "fen", 0, "amount in fen")
	cmd.AddCommand(recharge)
	return cmd
}

func jobsCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "jobs",
		Short: "Job operations",
	}
	cmd.AddCommand(jobsListCmd())
	cmd.AddCommand(jobsCreateCmd())
	cmd.AddCommand(jobsGetCmd())
	cmd.AddCommand(jobsSyncCmd())
	cmd.AddCommand(jobsCancelCmd())
	return cmd
}

func printJob(data []byte) error {
	var j struct {
		ID               string `json:"id"`
		PipelineID       string `json:"pipelineId"`
		Status           string `json:"status"`
		ExternalID       string `json:"externalId"`
		CPUs             int    `json:"cpus"`
		TimeSec          int    `json:"timeSec"`
		PipelinePriceFen int64  `json:"pipelinePriceFen"`
		Error            string `json:"error"`
	}
	if err := json.Unmarshal(data, &j); err != nil {
		fmt.Println(prettyJSON(data))
		return nil
	}
	line := fmt.Sprintf("job %s status=%s pipe=%s cpus=%d timeSec=%d priceFen=%d",
		j.ID, j.Status, j.PipelineID, j.CPUs, j.TimeSec, j.PipelinePriceFen)
	if j.ExternalID != "" {
		line += " ext=" + j.ExternalID
	}
	if j.Error != "" {
		line += " err=" + j.Error
	}
	fmt.Println(line)
	return nil
}

func jobsListCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "list",
		Short: "List jobs",
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := newClient()
			if err != nil {
				return err
			}
			code, data, err := c.do("GET", "/v1/jobs", nil)
			if err != nil {
				return err
			}
			if err := c.mustOK(code, data); err != nil {
				return err
			}
			var list []struct {
				ID         string `json:"id"`
				PipelineID string `json:"pipelineId"`
				Status     string `json:"status"`
				CPUs       int    `json:"cpus"`
				TimeSec    int    `json:"timeSec"`
			}
			if err := json.Unmarshal(data, &list); err != nil {
				fmt.Println(prettyJSON(data))
				return nil
			}
			if len(list) == 0 {
				fmt.Println("(no jobs)")
				return nil
			}
			for _, j := range list {
				fmt.Printf("%s  %-12s  pipe=%s  cpus=%d  timeSec=%d\n",
					j.ID, j.Status, j.PipelineID, j.CPUs, j.TimeSec)
			}
			return nil
		},
	}
}

func jobsCreateCmd() *cobra.Command {
	var pipeline string
	var cpus, timeSec int
	var priceFen int64
	cmd := &cobra.Command{
		Use:   "create",
		Short: "Create job (freeze + mock submit)",
		RunE: func(cmd *cobra.Command, args []string) error {
			if pipeline == "" {
				return fmt.Errorf("--pipeline required")
			}
			c, err := newClient()
			if err != nil {
				return err
			}
			body := map[string]any{
				"pipelineId":       pipeline,
				"cpus":             cpus,
				"timeSec":          timeSec,
				"pipelinePriceFen": priceFen,
			}
			code, data, err := c.do("POST", "/v1/jobs", body)
			if err != nil {
				return err
			}
			// 201 created; 402 may include job
			if code == 402 {
				fmt.Fprintln(os.Stderr, "insufficient balance")
				_ = printJob(extractJob(data))
				return fmt.Errorf("HTTP 402: insufficient balance")
			}
			if err := c.mustOK(code, data, 200, 201); err != nil {
				return err
			}
			return printJob(data)
		},
	}
	cmd.Flags().StringVar(&pipeline, "pipeline", "", "pipeline id")
	cmd.Flags().IntVar(&cpus, "cpus", 1, "CPUs")
	cmd.Flags().IntVar(&timeSec, "time-sec", 1, "time limit seconds")
	cmd.Flags().Int64Var(&priceFen, "price-fen", 100, "pipeline price fen")
	return cmd
}

func extractJob(data []byte) []byte {
	var wrap struct {
		Job json.RawMessage `json:"job"`
	}
	if json.Unmarshal(data, &wrap) == nil && len(wrap.Job) > 0 {
		return wrap.Job
	}
	return data
}

func jobsGetCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "get <id>",
		Short: "Get job by id",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := newClient()
			if err != nil {
				return err
			}
			id := strings.TrimSpace(args[0])
			code, data, err := c.do("GET", "/v1/jobs/"+id, nil)
			if err != nil {
				return err
			}
			if err := c.mustOK(code, data); err != nil {
				return err
			}
			return printJob(data)
		},
	}
}

func jobsSyncCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "sync <id>",
		Short: "Sync job status from HPC adapter",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := newClient()
			if err != nil {
				return err
			}
			id := strings.TrimSpace(args[0])
			code, data, err := c.do("POST", "/v1/jobs/"+id+"/sync", nil)
			if err != nil {
				return err
			}
			if err := c.mustOK(code, data); err != nil {
				return err
			}
			return printJob(data)
		},
	}
}

func jobsCancelCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "cancel <id>",
		Short: "Cancel job (forfeit bill)",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			c, err := newClient()
			if err != nil {
				return err
			}
			id := strings.TrimSpace(args[0])
			code, data, err := c.do("POST", "/v1/jobs/"+id+"/cancel", nil)
			if err != nil {
				return err
			}
			if err := c.mustOK(code, data); err != nil {
				return err
			}
			return printJob(data)
		},
	}
}
