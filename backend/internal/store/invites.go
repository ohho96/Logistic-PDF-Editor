package store

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/google/uuid"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/config"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/domain"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/phone"
)

type InvitesStore struct {
	cfg *config.Config
	ddb *dynamodb.Client
	dev *devInvitesStore
}

type devInvitesStore struct {
	mu      sync.RWMutex
	invites map[string]domain.DriverInvite
}

func NewInvitesStore(cfg *config.Config) (*InvitesStore, error) {
	s := &InvitesStore{
		cfg: cfg,
		dev: &devInvitesStore{invites: make(map[string]domain.DriverInvite)},
	}
	if !cfg.UseDevStore() {
		ddb, err := newDynamoDBClient(cfg)
		if err != nil {
			return nil, err
		}
		s.ddb = ddb
	}
	return s, nil
}

func (s *InvitesStore) CreateDriverInvite(ctx context.Context, documentID, phoneInput, invitedBy string) (domain.DriverInvite, error) {
	phoneNumber, err := phone.NormalizePhoneNumber(phoneInput)
	if err != nil {
		return domain.DriverInvite{}, err
	}

	if s.cfg.UseDevStore() {
		return s.dev.createInvite(documentID, phoneNumber, invitedBy, s.cfg.InviteTTLHours), nil
	}

	invite := newDriverInvite(documentID, phoneNumber, invitedBy, s.cfg.InviteTTLHours)

	item, err := attributevalue.MarshalMap(invite)
	if err != nil {
		return domain.DriverInvite{}, fmt.Errorf("marshal invite: %w", err)
	}

	if _, err = s.ddb.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(tableName(s.cfg, "DriverInvites")),
		Item:      item,
	}); err != nil {
		return domain.DriverInvite{}, fmt.Errorf("put invite: %w", err)
	}

	return invite, nil
}

func (s *InvitesStore) GetDriverInvite(ctx context.Context, inviteID string) (*domain.DriverInvite, error) {
	if s.cfg.UseDevStore() {
		return s.dev.getInvite(inviteID), nil
	}

	out, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: aws.String(tableName(s.cfg, "DriverInvites")),
		Key: map[string]types.AttributeValue{
			"inviteId": &types.AttributeValueMemberS{Value: inviteID},
		},
	})
	if err != nil {
		return nil, fmt.Errorf("get invite: %w", err)
	}
	if out.Item == nil {
		return nil, nil
	}

	var invite domain.DriverInvite
	if err := attributevalue.UnmarshalMap(out.Item, &invite); err != nil {
		return nil, fmt.Errorf("unmarshal invite: %w", err)
	}

	if time.Now().After(mustParseTime(invite.ExpiresAt)) {
		return nil, nil
	}

	return &invite, nil
}

func (s *InvitesStore) BuildSignURL(documentID, inviteID string) string {
	return fmt.Sprintf("%s/sign/%s?token=%s", s.cfg.WebBaseURL, documentID, inviteID)
}

func newDriverInvite(documentID, phoneNumber, invitedBy string, ttlHours int) domain.DriverInvite {
	inviteID := uuid.NewString()
	expiresAt := time.Now().Add(time.Duration(ttlHours) * time.Hour)

	return domain.DriverInvite{
		InviteID:       inviteID,
		DocumentID:     documentID,
		PhoneNumber:    phoneNumber,
		InvitedBy:      invitedBy,
		CreatedAt:      time.Now().UTC().Format(time.RFC3339Nano),
		ExpiresAt:      expiresAt.UTC().Format(time.RFC3339Nano),
		ExpiresAtEpoch: expiresAt.Unix(),
	}
}

func (d *devInvitesStore) createInvite(documentID, phoneNumber, invitedBy string, ttlHours int) domain.DriverInvite {
	d.mu.Lock()
	defer d.mu.Unlock()

	invite := newDriverInvite(documentID, phoneNumber, invitedBy, ttlHours)
	d.invites[invite.InviteID] = invite
	return invite
}

func (d *devInvitesStore) getInvite(inviteID string) *domain.DriverInvite {
	d.mu.RLock()
	defer d.mu.RUnlock()

	invite, ok := d.invites[inviteID]
	if !ok {
		return nil
	}
	if time.Now().After(mustParseTime(invite.ExpiresAt)) {
		return nil
	}
	copy := invite
	return &copy
}

func mustParseTime(value string) time.Time {
	parsed, err := time.Parse(time.RFC3339Nano, value)
	if err == nil {
		return parsed
	}
	parsed, err = time.Parse(time.RFC3339, value)
	if err != nil {
		return time.Time{}
	}
	return parsed
}
