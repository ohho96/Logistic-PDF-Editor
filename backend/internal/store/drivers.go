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

type DriversStore struct {
	cfg *config.Config
	ddb *dynamodb.Client
	dev *devDriversStore
}

type devDriversStore struct {
	mu      sync.RWMutex
	drivers map[string]domain.DriverRecord
}

func NewDriversStore(cfg *config.Config) (*DriversStore, error) {
	s := &DriversStore{
		cfg: cfg,
		dev: &devDriversStore{drivers: make(map[string]domain.DriverRecord)},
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

func (s *DriversStore) RegisterDriver(ctx context.Context, phoneInput, name, createdBy string, cognitoUserID *string) (domain.DriverRecord, error) {
	phoneNumber, err := phone.NormalizePhoneNumber(phoneInput)
	if err != nil {
		return domain.DriverRecord{}, err
	}

	if s.cfg.UseDevStore() {
		return s.dev.registerDriver(phoneNumber, name, createdBy, cognitoUserID), nil
	}

	userID := uuid.NewString()
	if cognitoUserID != nil && *cognitoUserID != "" {
		userID = *cognitoUserID
	}

	record := domain.DriverRecord{
		PhoneNumber: phoneNumber,
		UserID:      userID,
		Name:        name,
		CreatedAt:   time.Now().UTC().Format(time.RFC3339Nano),
		CreatedBy:   createdBy,
	}

	item, err := attributevalue.MarshalMap(record)
	if err != nil {
		return domain.DriverRecord{}, fmt.Errorf("marshal driver: %w", err)
	}

	if _, err = s.ddb.PutItem(ctx, &dynamodb.PutItemInput{
		TableName:           aws.String(tableName(s.cfg, "Drivers")),
		Item:                item,
		ConditionExpression: aws.String("attribute_not_exists(phoneNumber)"),
	}); err != nil {
		return domain.DriverRecord{}, fmt.Errorf("put driver: %w", err)
	}

	return record, nil
}

func (s *DriversStore) GetDriverByPhone(ctx context.Context, phoneInput string) (*domain.DriverRecord, error) {
	phoneNumber, err := phone.NormalizePhoneNumber(phoneInput)
	if err != nil {
		return nil, err
	}

	if s.cfg.UseDevStore() {
		return s.dev.getDriver(phoneNumber), nil
	}

	out, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: aws.String(tableName(s.cfg, "Drivers")),
		Key: map[string]types.AttributeValue{
			"phoneNumber": &types.AttributeValueMemberS{Value: phoneNumber},
		},
	})
	if err != nil {
		return nil, fmt.Errorf("get driver: %w", err)
	}
	if out.Item == nil {
		return nil, nil
	}

	var record domain.DriverRecord
	if err := attributevalue.UnmarshalMap(out.Item, &record); err != nil {
		return nil, fmt.Errorf("unmarshal driver: %w", err)
	}

	return &record, nil
}

func (s *DriversStore) UpdateDriverUserID(ctx context.Context, phoneNumber, userID string) error {
	if s.cfg.UseDevStore() {
		s.dev.updateDriverUserID(phoneNumber, userID)
		return nil
	}

	if _, err := s.ddb.UpdateItem(ctx, &dynamodb.UpdateItemInput{
		TableName: aws.String(tableName(s.cfg, "Drivers")),
		Key: map[string]types.AttributeValue{
			"phoneNumber": &types.AttributeValueMemberS{Value: phoneNumber},
		},
		UpdateExpression: aws.String("SET userId = :userId"),
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":userId": &types.AttributeValueMemberS{Value: userID},
		},
	}); err != nil {
		return fmt.Errorf("update driver user id: %w", err)
	}

	return nil
}

func (s *DriversStore) ListDrivers(ctx context.Context) ([]domain.DriverRecord, error) {
	if s.cfg.UseDevStore() {
		return s.dev.listDrivers(), nil
	}

	out, err := s.ddb.Scan(ctx, &dynamodb.ScanInput{
		TableName: aws.String(tableName(s.cfg, "Drivers")),
	})
	if err != nil {
		return nil, fmt.Errorf("scan drivers: %w", err)
	}

	drivers := make([]domain.DriverRecord, 0, len(out.Items))
	for _, item := range out.Items {
		var record domain.DriverRecord
		if err := attributevalue.UnmarshalMap(item, &record); err != nil {
			return nil, fmt.Errorf("unmarshal driver: %w", err)
		}
		drivers = append(drivers, record)
	}

	return drivers, nil
}

func (s *DriversStore) SeedDevDriver(phoneNumber, name, userID string) {
	if !s.cfg.UseDevStore() {
		return
	}
	s.dev.registerDriver(phoneNumber, name, "system", &userID)
}

func (d *devDriversStore) registerDriver(phoneNumber, name, createdBy string, userID *string) domain.DriverRecord {
	d.mu.Lock()
	defer d.mu.Unlock()

	uid := fmt.Sprintf("driver-%s", uuid.NewString())
	if userID != nil && *userID != "" {
		uid = *userID
	}

	record := domain.DriverRecord{
		PhoneNumber: phoneNumber,
		UserID:      uid,
		Name:        name,
		CreatedAt:   time.Now().UTC().Format(time.RFC3339Nano),
		CreatedBy:   createdBy,
	}
	d.drivers[phoneNumber] = record
	return record
}

func (d *devDriversStore) getDriver(phoneNumber string) *domain.DriverRecord {
	d.mu.RLock()
	defer d.mu.RUnlock()

	record, ok := d.drivers[phoneNumber]
	if !ok {
		return nil
	}
	copy := record
	return &copy
}

func (d *devDriversStore) updateDriverUserID(phoneNumber, userID string) {
	d.mu.Lock()
	defer d.mu.Unlock()

	driver, ok := d.drivers[phoneNumber]
	if !ok {
		return
	}
	driver.UserID = userID
	d.drivers[phoneNumber] = driver
}

func (d *devDriversStore) listDrivers() []domain.DriverRecord {
	d.mu.RLock()
	defer d.mu.RUnlock()

	result := make([]domain.DriverRecord, 0, len(d.drivers))
	for _, record := range d.drivers {
		result = append(result, record)
	}
	return result
}
