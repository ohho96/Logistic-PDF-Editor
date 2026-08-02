package config

import (
	"os"
	"strconv"
)

type Config struct {
	IsDevelopment        bool
	APIPort              int
	WSPort               int
	AWSRegion            string
	S3Bucket             string
	DynamoDBTablePrefix  string
	CognitoUserPoolID    string
	CognitoClientID      string
	AllowDevAuth         string
	DevAuthSecret        string
	WSURL                string
	WSTokenTTLSeconds    int
	WebBaseURL           string
	SNSTopicARN          string
	InviteTTLHours       int
	RedisURL             string
	SnapshotDebounceMS   int
	InstanceID           string
}

func Load() *Config {
	return &Config{
		IsDevelopment:       os.Getenv("NODE_ENV") == "development" || os.Getenv("APP_ENV") == "development",
		APIPort:             envInt("PORT", 3001),
		WSPort:              envInt("WS_PORT", 8080),
		AWSRegion:           envString("AWS_REGION", "us-east-1"),
		S3Bucket:            os.Getenv("S3_BUCKET"),
		DynamoDBTablePrefix: envString("DYNAMODB_TABLE_PREFIX", "logistic-pdf"),
		CognitoUserPoolID:   os.Getenv("COGNITO_USER_POOL_ID"),
		CognitoClientID:     os.Getenv("COGNITO_CLIENT_ID"),
		AllowDevAuth:        os.Getenv("ALLOW_DEV_AUTH"),
		DevAuthSecret:       envString("DEV_AUTH_SECRET", "dev-secret-key-change-in-production"),
		WSURL:               envString("WS_URL", "ws://localhost:8080"),
		WSTokenTTLSeconds:   envInt("WS_TOKEN_TTL_SECONDS", 3600),
		WebBaseURL:          envString("WEB_BASE_URL", "http://localhost:5173"),
		SNSTopicARN:         os.Getenv("SNS_TOPIC_ARN"),
		InviteTTLHours:      envInt("INVITE_TTL_HOURS", 72),
		RedisURL:            envString("REDIS_URL", "redis://localhost:6379"),
		SnapshotDebounceMS:  envInt("SNAPSHOT_DEBOUNCE_MS", 5000),
		InstanceID:          envString("INSTANCE_ID", ""),
	}
}

func (c *Config) UseDevStore() bool {
	return c.IsDevelopment && os.Getenv("DYNAMODB_TABLE_PREFIX") == ""
}

func (c *Config) UseDevS3() bool {
	return c.IsDevelopment && c.S3Bucket == ""
}

func envString(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func envInt(key string, fallback int) int {
	v := os.Getenv(key)
	if v == "" {
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return fallback
	}
	return n
}
