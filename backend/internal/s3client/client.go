package s3client

import (
	"bytes"
	"context"
	"fmt"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/config"
)

const presignExpiry = time.Hour

type Client struct {
	cfg      *config.Config
	s3       *s3.Client
	presign  *s3.PresignClient
	devFiles map[string][]byte
	mu       sync.RWMutex
}

func New(cfg *config.Config) (*Client, error) {
	c := &Client{
		cfg:      cfg,
		devFiles: make(map[string][]byte),
	}
	if !cfg.UseDevS3() {
		awsCfg, err := awsconfig.LoadDefaultConfig(context.Background(), awsconfig.WithRegion(cfg.AWSRegion))
		if err != nil {
			return nil, fmt.Errorf("load aws config: %w", err)
		}
		s3Client := s3.NewFromConfig(awsCfg)
		c.s3 = s3Client
		c.presign = s3.NewPresignClient(s3Client)
	}
	return c, nil
}

func (c *Client) GetUploadURL(ctx context.Context, s3Key string) (string, error) {
	if c.cfg.UseDevS3() {
		return fmt.Sprintf("http://localhost:%d/dev-upload/%s", c.cfg.APIPort, url.PathEscape(s3Key)), nil
	}

	out, err := c.presign.PresignPutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(c.bucket()),
		Key:         aws.String(s3Key),
		ContentType: aws.String("application/pdf"),
	}, s3.WithPresignExpires(presignExpiry))
	if err != nil {
		return "", fmt.Errorf("presign upload url: %w", err)
	}
	return out.URL, nil
}

func (c *Client) GetDownloadURL(ctx context.Context, s3Key string) (string, error) {
	if c.cfg.UseDevS3() {
		return fmt.Sprintf("http://localhost:%d/dev-download/%s", c.cfg.APIPort, url.PathEscape(s3Key)), nil
	}

	out, err := c.presign.PresignGetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(c.bucket()),
		Key:    aws.String(s3Key),
	}, s3.WithPresignExpires(presignExpiry))
	if err != nil {
		return "", fmt.Errorf("presign download url: %w", err)
	}
	return out.URL, nil
}

func DriverSignatureKey(phoneNumber string) string {
	safe := strings.TrimPrefix(phoneNumber, "+")
	return "drivers/" + safe + "/signature.png"
}

func (c *Client) UploadObject(ctx context.Context, s3Key string, data []byte, contentType string) error {
	if c.cfg.UseDevS3() {
		c.mu.Lock()
		defer c.mu.Unlock()
		c.devFiles[s3Key] = append([]byte(nil), data...)
		return nil
	}

	if _, err := c.s3.PutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(c.bucket()),
		Key:         aws.String(s3Key),
		Body:        bytes.NewReader(data),
		ContentType: aws.String(contentType),
	}); err != nil {
		return fmt.Errorf("put object: %w", err)
	}
	return nil
}

func (c *Client) DeleteObject(ctx context.Context, s3Key string) error {
	if c.cfg.UseDevS3() {
		c.mu.Lock()
		defer c.mu.Unlock()
		delete(c.devFiles, s3Key)
		return nil
	}

	if _, err := c.s3.DeleteObject(ctx, &s3.DeleteObjectInput{
		Bucket: aws.String(c.bucket()),
		Key:    aws.String(s3Key),
	}); err != nil {
		return fmt.Errorf("delete object: %w", err)
	}
	return nil
}

func (c *Client) ContentTypeForKey(s3Key string) string {
	if strings.HasSuffix(strings.ToLower(s3Key), ".png") {
		return "image/png"
	}
	return "application/pdf"
}

func (c *Client) UploadDevFile(ctx context.Context, s3Key string, data []byte) error {
	return c.UploadObject(ctx, s3Key, data, c.ContentTypeForKey(s3Key))
}

func (c *Client) GetDevFile(s3Key string) ([]byte, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	data, ok := c.devFiles[s3Key]
	if !ok {
		return nil, false
	}
	return append([]byte(nil), data...), true
}

func (c *Client) bucket() string {
	if c.cfg.S3Bucket != "" {
		return c.cfg.S3Bucket
	}
	return "logistic-pdf-editor-dev"
}
