package auth

import (
	"testing"

	"github.com/ohho96/logistic-pdf-editor/backend/internal/config"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/domain"
)

func TestDevTokenRoundTrip(t *testing.T) {
	t.Setenv("NODE_ENV", "development")
	cfg := config.Load()
	token, err := CreateDevToken(cfg, "user-1", "dev@example.com", domain.RoleDispatcher)
	if err != nil {
		t.Fatal(err)
	}

	claims, err := verifyDevToken(token, cfg.DevAuthSecret)
	if err != nil {
		t.Fatal(err)
	}
	if claims.UserID != "user-1" || claims.Role != domain.RoleDispatcher {
		t.Fatalf("claims mismatch: %+v", claims)
	}
}
