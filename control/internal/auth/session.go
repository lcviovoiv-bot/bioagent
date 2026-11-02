package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/demopolicy"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	CookieName = "zs_session"
	SessionTTL = 7 * 24 * time.Hour
)

type User struct {
	ID          string    `json:"id"`
	Phone       string    `json:"phone"`
	DisplayName string    `json:"displayName"`
	CreatedAt   time.Time `json:"createdAt"`
}

type Session struct {
	ID        string
	UserID    string
	TokenHash string
	ExpiresAt time.Time
	RevokedAt *time.Time
}

func HashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func newToken() (raw string, err error) {
	b := make([]byte, 32)
	if _, err = rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func newID() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// CreateSession inserts a session and returns the raw token for the cookie.
func CreateSession(ctx context.Context, pool *pgxpool.Pool, userID string) (rawToken string, expiresAt time.Time, err error) {
	raw, err := newToken()
	if err != nil {
		return "", time.Time{}, err
	}
	sid, err := newID()
	if err != nil {
		return "", time.Time{}, err
	}
	expiresAt = time.Now().UTC().Add(SessionTTL)
	_, err = pool.Exec(ctx, `
INSERT INTO sessions(id, user_id, token_hash, expires_at)
VALUES ($1, $2, $3, $4)`, sid, userID, HashToken(raw), expiresAt)
	if err != nil {
		return "", time.Time{}, fmt.Errorf("create session: %w", err)
	}
	return raw, expiresAt, nil
}

func RevokeSessionByToken(ctx context.Context, pool *pgxpool.Pool, rawToken string) error {
	_, err := pool.Exec(ctx, `
UPDATE sessions SET revoked_at = now()
WHERE token_hash = $1 AND revoked_at IS NULL`, HashToken(rawToken))
	return err
}

func LookupSessionUser(ctx context.Context, pool *pgxpool.Pool, rawToken string) (*User, error) {
	var u User
	err := pool.QueryRow(ctx, `
SELECT u.id, u.phone, u.display_name, u.created_at
FROM sessions s
JOIN users u ON u.id = s.user_id
WHERE s.token_hash = $1
  AND s.revoked_at IS NULL
  AND s.expires_at > now()`, HashToken(rawToken)).Scan(&u.ID, &u.Phone, &u.DisplayName, &u.CreatedAt)
	if err != nil {
		return nil, err
	}
	if demopolicy.ReservedPhone(u.Phone) && !demopolicy.Allowed() {
		return nil, fmt.Errorf("invalid session")
	}
	return &u, nil
}

func FindUserByPhone(ctx context.Context, pool *pgxpool.Pool, phone string) (id, passwordHash string, err error) {
	err = pool.QueryRow(ctx,
		`SELECT id, password_hash FROM users WHERE phone = $1`, phone,
	).Scan(&id, &passwordHash)
	return
}
