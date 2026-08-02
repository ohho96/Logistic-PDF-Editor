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

func (s *DriversStore) RegisterDriver(ctx context.Context, phoneInput, name, initials, createdBy string, cognitoUserID *string) (domain.DriverRecord, error) {
	phoneNumber, err := phone.NormalizePhoneNumber(phoneInput)
	if err != nil {
		return domain.DriverRecord{}, err
	}

	if s.cfg.UseDevStore() {
		return s.dev.registerDriver(phoneNumber, name, initials, createdBy, cognitoUserID), nil
	}

	userID := uuid.NewString()
	if cognitoUserID != nil && *cognitoUserID != "" {
		userID = *cognitoUserID
	}

	record := domain.DriverRecord{
		PhoneNumber: phoneNumber,
		UserID:      userID,
		Name:        name,
		Initials:    initials,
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

func (s *DriversStore) GetDriverByUserID(ctx context.Context, userID string) (*domain.DriverRecord, error) {
	if userID == "" {
		return nil, nil
	}

	if s.cfg.UseDevStore() {
		return s.dev.getDriverByUserID(userID), nil
	}

	out, err := s.ddb.Scan(ctx, &dynamodb.ScanInput{
		TableName:        aws.String(tableName(s.cfg, "Drivers")),
		FilterExpression: aws.String("userId = :userId"),
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":userId": &types.AttributeValueMemberS{Value: userID},
		},
	})
	if err != nil {
		return nil, fmt.Errorf("scan driver by user id: %w", err)
	}
	if len(out.Items) == 0 {
		return nil, nil
	}

	var record domain.DriverRecord
	if err := attributevalue.UnmarshalMap(out.Items[0], &record); err != nil {
		return nil, fmt.Errorf("unmarshal driver: %w", err)
	}

	return &record, nil
}

func (s *DriversStore) UpdateDriverProfile(ctx context.Context, phoneInput string, name, initials *string) (*domain.DriverRecord, error) {
	phoneNumber, err := phone.NormalizePhoneNumber(phoneInput)
	if err != nil {
		return nil, err
	}

	if s.cfg.UseDevStore() {
		return s.dev.updateDriverProfile(phoneNumber, name, initials)
	}

	existing, err := s.GetDriverByPhone(ctx, phoneNumber)
	if err != nil {
		return nil, err
	}
	if existing == nil {
		return nil, nil
	}

	if name != nil {
		existing.Name = *name
	}
	if initials != nil {
		existing.Initials = *initials
	}

	item, err := attributevalue.MarshalMap(existing)
	if err != nil {
		return nil, fmt.Errorf("marshal driver: %w", err)
	}

	if _, err = s.ddb.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(tableName(s.cfg, "Drivers")),
		Item:      item,
	}); err != nil {
		return nil, fmt.Errorf("put driver: %w", err)
	}

	return existing, nil
}

func (s *DriversStore) UpdateDriverSignature(ctx context.Context, phoneInput, s3Key, updatedBy string) (*domain.DriverRecord, error) {
	phoneNumber, err := phone.NormalizePhoneNumber(phoneInput)
	if err != nil {
		return nil, err
	}

	updatedAt := time.Now().UTC().Format(time.RFC3339Nano)

	if s.cfg.UseDevStore() {
		return s.dev.updateDriverSignature(phoneNumber, s3Key, updatedAt, updatedBy)
	}

	existing, err := s.GetDriverByPhone(ctx, phoneNumber)
	if err != nil {
		return nil, err
	}
	if existing == nil {
		return nil, nil
	}

	if _, err = s.ddb.UpdateItem(ctx, &dynamodb.UpdateItemInput{
		TableName: aws.String(tableName(s.cfg, "Drivers")),
		Key: map[string]types.AttributeValue{
			"phoneNumber": &types.AttributeValueMemberS{Value: phoneNumber},
		},
		UpdateExpression: aws.String("SET signatureS3Key = :key, signatureUpdatedAt = :at, signatureUpdatedBy = :by"),
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":key": &types.AttributeValueMemberS{Value: s3Key},
			":at":  &types.AttributeValueMemberS{Value: updatedAt},
			":by":  &types.AttributeValueMemberS{Value: updatedBy},
		},
	}); err != nil {
		return nil, fmt.Errorf("update driver signature: %w", err)
	}

	existing.SignatureS3Key = s3Key
	existing.SignatureUpdatedAt = updatedAt
	existing.SignatureUpdatedBy = updatedBy
	return existing, nil
}

func (s *DriversStore) ClearDriverSignature(ctx context.Context, phoneInput string) (*domain.DriverRecord, error) {
	phoneNumber, err := phone.NormalizePhoneNumber(phoneInput)
	if err != nil {
		return nil, err
	}

	if s.cfg.UseDevStore() {
		return s.dev.clearDriverSignature(phoneNumber)
	}

	existing, err := s.GetDriverByPhone(ctx, phoneNumber)
	if err != nil {
		return nil, err
	}
	if existing == nil {
		return nil, nil
	}

	if _, err = s.ddb.UpdateItem(ctx, &dynamodb.UpdateItemInput{
		TableName: aws.String(tableName(s.cfg, "Drivers")),
		Key: map[string]types.AttributeValue{
			"phoneNumber": &types.AttributeValueMemberS{Value: phoneNumber},
		},
		UpdateExpression: aws.String("REMOVE signatureS3Key, signatureUpdatedAt, signatureUpdatedBy"),
	}); err != nil {
		return nil, fmt.Errorf("clear driver signature: %w", err)
	}

	existing.SignatureS3Key = ""
	existing.SignatureUpdatedAt = ""
	existing.SignatureUpdatedBy = ""
	return existing, nil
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
	s.dev.registerDriver(phoneNumber, name, "", "system", &userID)
}

func (d *devDriversStore) registerDriver(phoneNumber, name, initials, createdBy string, userID *string) domain.DriverRecord {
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
		Initials:    initials,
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

func (d *devDriversStore) getDriverByUserID(userID string) *domain.DriverRecord {
	d.mu.RLock()
	defer d.mu.RUnlock()

	for _, record := range d.drivers {
		if record.UserID == userID {
			copy := record
			return &copy
		}
	}
	return nil
}

func (d *devDriversStore) updateDriverProfile(phoneNumber string, name, initials *string) (*domain.DriverRecord, error) {
	d.mu.Lock()
	defer d.mu.Unlock()

	driver, ok := d.drivers[phoneNumber]
	if !ok {
		return nil, nil
	}
	if name != nil {
		driver.Name = *name
	}
	if initials != nil {
		driver.Initials = *initials
	}
	d.drivers[phoneNumber] = driver
	copy := driver
	return &copy, nil
}

func (d *devDriversStore) updateDriverSignature(phoneNumber, s3Key, updatedAt, updatedBy string) (*domain.DriverRecord, error) {
	d.mu.Lock()
	defer d.mu.Unlock()

	driver, ok := d.drivers[phoneNumber]
	if !ok {
		return nil, nil
	}
	driver.SignatureS3Key = s3Key
	driver.SignatureUpdatedAt = updatedAt
	driver.SignatureUpdatedBy = updatedBy
	d.drivers[phoneNumber] = driver
	copy := driver
	return &copy, nil
}

func (d *devDriversStore) clearDriverSignature(phoneNumber string) (*domain.DriverRecord, error) {
	d.mu.Lock()
	defer d.mu.Unlock()

	driver, ok := d.drivers[phoneNumber]
	if !ok {
		return nil, nil
	}
	driver.SignatureS3Key = ""
	driver.SignatureUpdatedAt = ""
	driver.SignatureUpdatedBy = ""
	d.drivers[phoneNumber] = driver
	copy := driver
	return &copy, nil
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
