package config

import "os"

type Config struct {
	DatabaseURL string
	ListenAddr  string
}

func Load() Config {
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		url = "postgres://biogenius:biogenius@127.0.0.1:5432/biogenius?sslmode=disable"
	}
	addr := os.Getenv("LISTEN_ADDR")
	if addr == "" {
		addr = ":8080"
	}
	return Config{DatabaseURL: url, ListenAddr: addr}
}
