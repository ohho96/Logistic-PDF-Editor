package auth

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/MicahParks/keyfunc/v3"
	"github.com/golang-jwt/jwt/v5"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/config"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/domain"
)

type Service struct {
	cfg  *config.Config
	jwks keyfunc.Keyfunc
	once sync.Once
	jerr error
}

func NewService(cfg *config.Config) *Service {
	return &Service{cfg: cfg}
}

func (s *Service) AllowDevTokens() bool {
	switch s.cfg.AllowDevAuth {
	case "true":
		return true
	case "false":
		return false
	default:
		return !s.cfg.IsDevelopment && s.cfg.CognitoUserPoolID == "" && s.cfg.CognitoClientID == ""
	}
}

func (s *Service) allowDevTokensStrict() bool {
	switch s.cfg.AllowDevAuth {
	case "true":
		return true
	case "false":
		return false
	default:
		return os.Getenv("NODE_ENV") != "production"
	}
}

func (s *Service) VerifyToken(ctx context.Context, token string) (domain.AuthClaims, error) {
	if s.cfg.CognitoUserPoolID != "" && s.cfg.CognitoClientID != "" {
		return s.verifyCognitoToken(ctx, token)
	}
	if !s.allowDevTokensStrict() {
		return domain.AuthClaims{}, errors.New("auth not configured: Cognito is required in production")
	}
	return verifyDevToken(token, s.cfg.DevAuthSecret)
}

func (s *Service) initJWKS(ctx context.Context) error {
	s.once.Do(func() {
		issuer := fmt.Sprintf("https://cognito-idp.%s.amazonaws.com/%s", s.cfg.AWSRegion, s.cfg.CognitoUserPoolID)
		jwksURL := issuer + "/.well-known/jwks.json"
		s.jwks, s.jerr = keyfunc.NewDefaultCtx(ctx, []string{jwksURL})
	})
	return s.jerr
}

func (s *Service) verifyCognitoToken(ctx context.Context, token string) (domain.AuthClaims, error) {
	if err := s.initJWKS(ctx); err != nil {
		return domain.AuthClaims{}, err
	}

	issuer := fmt.Sprintf("https://cognito-idp.%s.amazonaws.com/%s", s.cfg.AWSRegion, s.cfg.CognitoUserPoolID)
	parsed, err := jwt.Parse(token, s.jwks.Keyfunc,
		jwt.WithIssuer(issuer),
		jwt.WithAudience(s.cfg.CognitoClientID),
		jwt.WithValidMethods([]string{"RS256"}),
	)
	if err != nil {
		return domain.AuthClaims{}, err
	}

	claims, ok := parsed.Claims.(jwt.MapClaims)
	if !ok || !parsed.Valid {
		return domain.AuthClaims{}, errors.New("invalid token claims")
	}

	sub, _ := claims["sub"].(string)
	if sub == "" {
		return domain.AuthClaims{}, errors.New("invalid token: missing sub")
	}

	email, _ := claims["email"].(string)
	roleRaw, _ := claims["custom:role"]

	return domain.AuthClaims{
		UserID: sub,
		Email:  email,
		Role:   parseRole(roleRaw),
	}, nil
}

func CreateDevToken(cfg *config.Config, userID, email string, role domain.UserRole) (string, error) {
	svc := &Service{cfg: cfg}
	if !svc.allowDevTokensStrict() {
		return "", errors.New("dev tokens are disabled in this environment")
	}

	header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`))
	payloadBytes, _ := json.Marshal(map[string]string{
		"sub":   userID,
		"email": email,
		"role":  string(role),
	})
	payload := base64.RawURLEncoding.EncodeToString(payloadBytes)
	signature := signDevPayload(cfg.DevAuthSecret, header+"."+payload)
	return header + "." + payload + "." + signature, nil
}

func verifyDevToken(token, secret string) (domain.AuthClaims, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return domain.AuthClaims{}, errors.New("invalid dev token format")
	}

	expected := signDevPayload(secret, parts[0]+"."+parts[1])
	if !hmac.Equal([]byte(parts[2]), []byte(expected)) {
		return domain.AuthClaims{}, errors.New("invalid dev token signature")
	}

	payloadJSON, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return domain.AuthClaims{}, errors.New("invalid dev token payload")
	}

	var decoded map[string]any
	if err := json.Unmarshal(payloadJSON, &decoded); err != nil {
		return domain.AuthClaims{}, err
	}

	userID, _ := decoded["sub"].(string)
	if userID == "" {
		return domain.AuthClaims{}, errors.New("invalid dev token: missing sub")
	}
	email, _ := decoded["email"].(string)

	return domain.AuthClaims{
		UserID: userID,
		Email:  email,
		Role:   parseRole(decoded["role"]),
	}, nil
}

func signDevPayload(secret, signingInput string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(signingInput))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func parseRole(value any) domain.UserRole {
	s, _ := value.(string)
	switch domain.UserRole(s) {
	case domain.RoleDispatcher, domain.RoleTerminal, domain.RoleViewer:
		return domain.UserRole(s)
	default:
		return domain.RoleViewer
	}
}

func TokenExpiresAt(cfg *config.Config) string {
	return time.Now().Add(time.Duration(cfg.WSTokenTTLSeconds) * time.Second).UTC().Format(time.RFC3339)
}
