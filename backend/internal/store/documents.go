package store

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/google/uuid"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/config"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/domain"
)

type DocumentsStore struct {
	cfg *config.Config
	ddb *dynamodb.Client
	dev *devDocumentsStore
}

type devDocEntry struct {
	domain.DocumentSummary
	createdBy string
}

type devDocumentsStore struct {
	mu        sync.RWMutex
	documents map[string]devDocEntry
	versions  map[string][]domain.DocumentVersion
	roles     map[string]map[string]domain.UserRole
	auditLogs map[string][]domain.AuditLogEntry
}

func NewDocumentsStore(cfg *config.Config) (*DocumentsStore, error) {
	s := &DocumentsStore{
		cfg: cfg,
		dev: newDevDocumentsStore(),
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

func newDevDocumentsStore() *devDocumentsStore {
	return &devDocumentsStore{
		documents: make(map[string]devDocEntry),
		versions:  make(map[string][]domain.DocumentVersion),
		roles:     make(map[string]map[string]domain.UserRole),
		auditLogs: make(map[string][]domain.AuditLogEntry),
	}
}

func (s *DocumentsStore) CreateDocument(ctx context.Context, title, userID string) (documentID, versionID string, err error) {
	documentID = uuid.NewString()
	versionID = uuid.NewString()
	now := nowISO()

	if s.cfg.UseDevStore() {
		s.dev.createDocument(documentID, versionID, title, userID, now)
		return documentID, versionID, nil
	}

	docItem, err := attributevalue.MarshalMap(map[string]string{
		"documentId":      documentID,
		"title":           title,
		"status":          string(domain.StatusDraft),
		"activeVersionId": versionID,
		"createdBy":       userID,
		"createdAt":       now,
		"updatedAt":       now,
	})
	if err != nil {
		return "", "", fmt.Errorf("marshal document: %w", err)
	}

	versionItem, err := attributevalue.MarshalMap(domain.DocumentVersion{
		VersionID:  versionID,
		DocumentID: documentID,
		S3Key:      versionS3Key(documentID, versionID),
		UploadedBy: userID,
		UploadedAt: now,
	})
	if err != nil {
		return "", "", fmt.Errorf("marshal version: %w", err)
	}

	roleItem, err := attributevalue.MarshalMap(map[string]string{
		"documentId": documentID,
		"userId":     userID,
		"role":       string(domain.RoleDispatcher),
	})
	if err != nil {
		return "", "", fmt.Errorf("marshal role: %w", err)
	}

	if _, err = s.ddb.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(tableName(s.cfg, "Documents")),
		Item:      docItem,
	}); err != nil {
		return "", "", fmt.Errorf("put document: %w", err)
	}

	if _, err = s.ddb.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(tableName(s.cfg, "DocumentVersions")),
		Item:      versionItem,
	}); err != nil {
		return "", "", fmt.Errorf("put version: %w", err)
	}

	if _, err = s.ddb.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(tableName(s.cfg, "UserRoles")),
		Item:      roleItem,
	}); err != nil {
		return "", "", fmt.Errorf("put user role: %w", err)
	}

	if err = s.AppendAuditLog(ctx, documentID, userID, domain.AuditDocumentCreated, map[string]string{
		"title":     title,
		"versionId": versionID,
	}); err != nil {
		return "", "", err
	}

	return documentID, versionID, nil
}

func (s *DocumentsStore) GetDocument(ctx context.Context, documentID, userID string) (*domain.DocumentDetail, error) {
	if s.cfg.UseDevStore() {
		return s.dev.getDocument(documentID, userID), nil
	}

	role, err := s.getUserRole(ctx, documentID, userID)
	if err != nil {
		return nil, err
	}
	if role == "" {
		return nil, nil
	}

	out, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: aws.String(tableName(s.cfg, "Documents")),
		Key: map[string]types.AttributeValue{
			"documentId": &types.AttributeValueMemberS{Value: documentID},
		},
	})
	if err != nil {
		return nil, fmt.Errorf("get document: %w", err)
	}
	if out.Item == nil {
		return nil, nil
	}

	var doc struct {
		DocumentID      string `dynamodbav:"documentId"`
		Title           string `dynamodbav:"title"`
		Status          string `dynamodbav:"status"`
		ActiveVersionID string `dynamodbav:"activeVersionId"`
		CreatedAt       string `dynamodbav:"createdAt"`
		UpdatedAt       string `dynamodbav:"updatedAt"`
		CreatedBy       string `dynamodbav:"createdBy"`
	}
	if err := attributevalue.UnmarshalMap(out.Item, &doc); err != nil {
		return nil, fmt.Errorf("unmarshal document: %w", err)
	}

	return &domain.DocumentDetail{
		DocumentSummary: domain.DocumentSummary{
			DocumentID:      doc.DocumentID,
			Title:           doc.Title,
			Status:          domain.DocumentStatus(doc.Status),
			ActiveVersionID: doc.ActiveVersionID,
			CreatedAt:       doc.CreatedAt,
			UpdatedAt:       doc.UpdatedAt,
			CreatedBy:       doc.CreatedBy,
		},
		DownloadURL: "",
		Role:        role,
	}, nil
}

func (s *DocumentsStore) ListDocuments(ctx context.Context, userID string) ([]domain.DocumentSummary, error) {
	if s.cfg.UseDevStore() {
		return s.dev.listDocuments(userID), nil
	}

	out, err := s.ddb.Query(ctx, &dynamodb.QueryInput{
		TableName:              aws.String(tableName(s.cfg, "UserRoles")),
		IndexName:              aws.String("userId-index"),
		KeyConditionExpression: aws.String("userId = :userId"),
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":userId": &types.AttributeValueMemberS{Value: userID},
		},
	})
	if err != nil {
		return nil, fmt.Errorf("query user roles: %w", err)
	}

	summaries := make([]domain.DocumentSummary, 0, len(out.Items))
	for _, item := range out.Items {
		var roleRow struct {
			DocumentID string `dynamodbav:"documentId"`
		}
		if err := attributevalue.UnmarshalMap(item, &roleRow); err != nil {
			return nil, fmt.Errorf("unmarshal role row: %w", err)
		}

		docOut, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{
			TableName: aws.String(tableName(s.cfg, "Documents")),
			Key: map[string]types.AttributeValue{
				"documentId": &types.AttributeValueMemberS{Value: roleRow.DocumentID},
			},
		})
		if err != nil {
			return nil, fmt.Errorf("get document %s: %w", roleRow.DocumentID, err)
		}
		if docOut.Item == nil {
			continue
		}

		var doc domain.DocumentSummary
		if err := attributevalue.UnmarshalMap(docOut.Item, &doc); err != nil {
			return nil, fmt.Errorf("unmarshal document summary: %w", err)
		}
		summaries = append(summaries, doc)
	}

	return summaries, nil
}

func (s *DocumentsStore) CreateVersion(ctx context.Context, documentID, userID string) (versionID, s3Key string, err error) {
	if s.cfg.UseDevStore() {
		result := s.dev.createVersion(documentID, userID)
		if result == nil {
			return "", "", nil
		}
		return result.versionID, result.s3Key, nil
	}

	role, err := s.getUserRole(ctx, documentID, userID)
	if err != nil {
		return "", "", err
	}
	if role != domain.RoleDispatcher {
		return "", "", nil
	}

	versionID = uuid.NewString()
	now := nowISO()
	s3Key = versionS3Key(documentID, versionID)

	versionItem, err := attributevalue.MarshalMap(domain.DocumentVersion{
		VersionID:  versionID,
		DocumentID: documentID,
		S3Key:      s3Key,
		UploadedBy: userID,
		UploadedAt: now,
	})
	if err != nil {
		return "", "", fmt.Errorf("marshal version: %w", err)
	}

	if _, err = s.ddb.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(tableName(s.cfg, "DocumentVersions")),
		Item:      versionItem,
	}); err != nil {
		return "", "", fmt.Errorf("put version: %w", err)
	}

	if _, err = s.ddb.UpdateItem(ctx, &dynamodb.UpdateItemInput{
		TableName: aws.String(tableName(s.cfg, "Documents")),
		Key: map[string]types.AttributeValue{
			"documentId": &types.AttributeValueMemberS{Value: documentID},
		},
		UpdateExpression: aws.String("SET activeVersionId = :v, updatedAt = :now"),
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":v":   &types.AttributeValueMemberS{Value: versionID},
			":now": &types.AttributeValueMemberS{Value: now},
		},
	}); err != nil {
		return "", "", fmt.Errorf("update document active version: %w", err)
	}

	if err = s.AppendAuditLog(ctx, documentID, userID, domain.AuditVersionUploaded, map[string]string{
		"versionId": versionID,
	}); err != nil {
		return "", "", err
	}

	return versionID, s3Key, nil
}

func (s *DocumentsStore) ListVersions(ctx context.Context, documentID, userID string) ([]domain.DocumentVersion, error) {
	if s.cfg.UseDevStore() {
		return s.dev.listVersions(documentID, userID), nil
	}

	role, err := s.getUserRole(ctx, documentID, userID)
	if err != nil {
		return nil, err
	}
	if role == "" {
		return []domain.DocumentVersion{}, nil
	}

	out, err := s.ddb.Query(ctx, &dynamodb.QueryInput{
		TableName:              aws.String(tableName(s.cfg, "DocumentVersions")),
		IndexName:              aws.String("documentId-index"),
		KeyConditionExpression: aws.String("documentId = :documentId"),
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":documentId": &types.AttributeValueMemberS{Value: documentID},
		},
	})
	if err != nil {
		return nil, fmt.Errorf("query versions: %w", err)
	}

	versions := make([]domain.DocumentVersion, 0, len(out.Items))
	for _, item := range out.Items {
		var version domain.DocumentVersion
		if err := attributevalue.UnmarshalMap(item, &version); err != nil {
			return nil, fmt.Errorf("unmarshal version: %w", err)
		}
		versions = append(versions, version)
	}

	return versions, nil
}

func (s *DocumentsStore) ShareDocument(ctx context.Context, documentID, ownerID, targetUserID string, role domain.UserRole) (bool, error) {
	if s.cfg.UseDevStore() {
		return s.dev.shareDocument(documentID, ownerID, targetUserID, role), nil
	}

	ownerRole, err := s.getUserRole(ctx, documentID, ownerID)
	if err != nil {
		return false, err
	}
	if ownerRole != domain.RoleDispatcher {
		return false, nil
	}

	roleItem, err := attributevalue.MarshalMap(map[string]string{
		"documentId": documentID,
		"userId":     targetUserID,
		"role":       string(role),
	})
	if err != nil {
		return false, fmt.Errorf("marshal role: %w", err)
	}

	if _, err = s.ddb.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(tableName(s.cfg, "UserRoles")),
		Item:      roleItem,
	}); err != nil {
		return false, fmt.Errorf("put shared role: %w", err)
	}

	if err = s.AppendAuditLog(ctx, documentID, ownerID, domain.AuditDocumentShared, map[string]string{
		"targetUserId": targetUserID,
		"role":         string(role),
	}); err != nil {
		return false, err
	}

	return true, nil
}

func (s *DocumentsStore) RevokeShare(ctx context.Context, documentID, ownerID, targetUserID string) (bool, error) {
	if s.cfg.UseDevStore() {
		return s.dev.revokeShare(documentID, ownerID, targetUserID), nil
	}

	ownerRole, err := s.getUserRole(ctx, documentID, ownerID)
	if err != nil {
		return false, err
	}
	if ownerRole != domain.RoleDispatcher {
		return false, nil
	}

	if _, err = s.ddb.DeleteItem(ctx, &dynamodb.DeleteItemInput{
		TableName: aws.String(tableName(s.cfg, "UserRoles")),
		Key: map[string]types.AttributeValue{
			"documentId": &types.AttributeValueMemberS{Value: documentID},
			"userId":     &types.AttributeValueMemberS{Value: targetUserID},
		},
	}); err != nil {
		return false, fmt.Errorf("delete shared role: %w", err)
	}

	if err = s.AppendAuditLog(ctx, documentID, ownerID, domain.AuditShareRevoked, map[string]string{
		"targetUserId": targetUserID,
	}); err != nil {
		return false, err
	}

	return true, nil
}

func (s *DocumentsStore) GetAuditLog(ctx context.Context, documentID, userID string, limit int) ([]domain.AuditLogEntry, error) {
	if limit <= 0 {
		limit = 50
	}

	if s.cfg.UseDevStore() {
		return s.dev.getAuditLog(documentID, userID, limit), nil
	}

	role, err := s.getUserRole(ctx, documentID, userID)
	if err != nil {
		return nil, err
	}
	if role == "" {
		return []domain.AuditLogEntry{}, nil
	}

	out, err := s.ddb.Query(ctx, &dynamodb.QueryInput{
		TableName:              aws.String(tableName(s.cfg, "AuditLog")),
		KeyConditionExpression: aws.String("documentId = :documentId"),
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":documentId": &types.AttributeValueMemberS{Value: documentID},
		},
		ScanIndexForward: aws.Bool(false),
		Limit:            aws.Int32(int32(limit)),
	})
	if err != nil {
		return nil, fmt.Errorf("query audit log: %w", err)
	}

	entries := make([]domain.AuditLogEntry, 0, len(out.Items))
	for _, item := range out.Items {
		var entry domain.AuditLogEntry
		if err := attributevalue.UnmarshalMap(item, &entry); err != nil {
			return nil, fmt.Errorf("unmarshal audit entry: %w", err)
		}
		entries = append(entries, entry)
	}

	return entries, nil
}

func (s *DocumentsStore) AppendAuditLog(ctx context.Context, documentID, userID string, action domain.AuditAction, metadata map[string]string) error {
	auditID := uuid.NewString()
	timestamp := nowISO()

	if s.cfg.UseDevStore() {
		s.dev.appendAudit(documentID, userID, action, metadata, auditID, timestamp)
		return nil
	}

	if metadata == nil {
		metadata = map[string]string{}
	}

	item, err := attributevalue.MarshalMap(domain.AuditLogEntry{
		AuditID:    auditID,
		DocumentID: documentID,
		UserID:     userID,
		Action:     action,
		Metadata:   metadata,
		Timestamp:  timestamp,
	})
	if err != nil {
		return fmt.Errorf("marshal audit entry: %w", err)
	}

	if _, err = s.ddb.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(tableName(s.cfg, "AuditLog")),
		Item:      item,
	}); err != nil {
		return fmt.Errorf("put audit entry: %w", err)
	}

	return nil
}

func (s *DocumentsStore) getUserRole(ctx context.Context, documentID, userID string) (domain.UserRole, error) {
	out, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: aws.String(tableName(s.cfg, "UserRoles")),
		Key: map[string]types.AttributeValue{
			"documentId": &types.AttributeValueMemberS{Value: documentID},
			"userId":     &types.AttributeValueMemberS{Value: userID},
		},
	})
	if err != nil {
		return "", fmt.Errorf("get user role: %w", err)
	}
	if out.Item == nil {
		return "", nil
	}

	var row struct {
		Role string `dynamodbav:"role"`
	}
	if err := attributevalue.UnmarshalMap(out.Item, &row); err != nil {
		return "", fmt.Errorf("unmarshal user role: %w", err)
	}

	role, ok := parseUserRole(row.Role)
	if !ok {
		return "", nil
	}
	return role, nil
}

type devVersionResult struct {
	versionID string
	s3Key     string
}

func (d *devDocumentsStore) createDocument(documentID, versionID, title, userID, now string) {
	d.mu.Lock()
	defer d.mu.Unlock()

	d.documents[documentID] = devDocEntry{
		DocumentSummary: domain.DocumentSummary{
			DocumentID:      documentID,
			Title:           title,
			Status:          domain.StatusDraft,
			ActiveVersionID: versionID,
			CreatedAt:       now,
			UpdatedAt:       now,
			CreatedBy:       userID,
		},
		createdBy: userID,
	}

	d.versions[documentID] = []domain.DocumentVersion{{
		VersionID:  versionID,
		DocumentID: documentID,
		S3Key:      versionS3Key(documentID, versionID),
		UploadedBy: userID,
		UploadedAt: now,
	}}

	d.roles[documentID] = map[string]domain.UserRole{userID: domain.RoleDispatcher}
	d.appendAudit(documentID, userID, domain.AuditDocumentCreated, map[string]string{
		"title":     title,
		"versionId": versionID,
	}, uuid.NewString(), now)
}

func (d *devDocumentsStore) getDocument(documentID, userID string) *domain.DocumentDetail {
	d.mu.RLock()
	defer d.mu.RUnlock()

	doc, ok := d.documents[documentID]
	if !ok {
		return nil
	}
	role, ok := d.roles[documentID][userID]
	if !ok {
		return nil
	}

	return &domain.DocumentDetail{
		DocumentSummary: doc.DocumentSummary,
		DownloadURL:     "",
		Role:            role,
	}
}

func (d *devDocumentsStore) listDocuments(userID string) []domain.DocumentSummary {
	d.mu.RLock()
	defer d.mu.RUnlock()

	result := make([]domain.DocumentSummary, 0)
	for documentID, doc := range d.documents {
		if _, ok := d.roles[documentID][userID]; ok {
			result = append(result, doc.DocumentSummary)
		}
	}
	return result
}

func (d *devDocumentsStore) createVersion(documentID, userID string) *devVersionResult {
	d.mu.Lock()
	defer d.mu.Unlock()

	role, ok := d.roles[documentID][userID]
	if !ok || role != domain.RoleDispatcher {
		return nil
	}

	doc, ok := d.documents[documentID]
	if !ok {
		return nil
	}

	versionID := uuid.NewString()
	now := nowISO()
	s3Key := versionS3Key(documentID, versionID)

	doc.ActiveVersionID = versionID
	doc.UpdatedAt = now
	d.documents[documentID] = doc

	versions := d.versions[documentID]
	versions = append(versions, domain.DocumentVersion{
		VersionID:  versionID,
		DocumentID: documentID,
		S3Key:      s3Key,
		UploadedBy: userID,
		UploadedAt: now,
	})
	d.versions[documentID] = versions

	d.appendAudit(documentID, userID, domain.AuditVersionUploaded, map[string]string{
		"versionId": versionID,
	}, uuid.NewString(), now)

	return &devVersionResult{versionID: versionID, s3Key: s3Key}
}

func (d *devDocumentsStore) listVersions(documentID, userID string) []domain.DocumentVersion {
	d.mu.RLock()
	defer d.mu.RUnlock()

	if _, ok := d.roles[documentID][userID]; !ok {
		return []domain.DocumentVersion{}
	}
	versions := d.versions[documentID]
	if versions == nil {
		return []domain.DocumentVersion{}
	}
	return append([]domain.DocumentVersion(nil), versions...)
}

func (d *devDocumentsStore) shareDocument(documentID, ownerID, targetUserID string, role domain.UserRole) bool {
	d.mu.Lock()
	defer d.mu.Unlock()

	if d.roles[documentID][ownerID] != domain.RoleDispatcher {
		return false
	}

	roleMap := d.roles[documentID]
	if roleMap == nil {
		roleMap = make(map[string]domain.UserRole)
	}
	roleMap[targetUserID] = role
	d.roles[documentID] = roleMap

	d.appendAudit(documentID, ownerID, domain.AuditDocumentShared, map[string]string{
		"targetUserId": targetUserID,
		"role":         string(role),
	}, uuid.NewString(), nowISO())
	return true
}

func (d *devDocumentsStore) revokeShare(documentID, ownerID, targetUserID string) bool {
	d.mu.Lock()
	defer d.mu.Unlock()

	if d.roles[documentID][ownerID] != domain.RoleDispatcher {
		return false
	}

	delete(d.roles[documentID], targetUserID)
	d.appendAudit(documentID, ownerID, domain.AuditShareRevoked, map[string]string{
		"targetUserId": targetUserID,
	}, uuid.NewString(), nowISO())
	return true
}

func (d *devDocumentsStore) getAuditLog(documentID, userID string, limit int) []domain.AuditLogEntry {
	d.mu.RLock()
	defer d.mu.RUnlock()

	if _, ok := d.roles[documentID][userID]; !ok {
		return []domain.AuditLogEntry{}
	}

	logs := d.auditLogs[documentID]
	if len(logs) <= limit {
		return append([]domain.AuditLogEntry(nil), logs...)
	}
	return append([]domain.AuditLogEntry(nil), logs[:limit]...)
}

func (d *devDocumentsStore) appendAudit(documentID, userID string, action domain.AuditAction, metadata map[string]string, auditID, timestamp string) {
	if metadata == nil {
		metadata = map[string]string{}
	}
	logs := d.auditLogs[documentID]
	entry := domain.AuditLogEntry{
		AuditID:    auditID,
		DocumentID: documentID,
		UserID:     userID,
		Action:     action,
		Metadata:   metadata,
		Timestamp:  timestamp,
	}
	d.auditLogs[documentID] = append([]domain.AuditLogEntry{entry}, logs...)
}

func newDynamoDBClient(cfg *config.Config) (*dynamodb.Client, error) {
	awsCfg, err := awsconfig.LoadDefaultConfig(context.Background(), awsconfig.WithRegion(cfg.AWSRegion))
	if err != nil {
		return nil, fmt.Errorf("load aws config: %w", err)
	}
	return dynamodb.NewFromConfig(awsCfg), nil
}

func tableName(cfg *config.Config, suffix string) string {
	return fmt.Sprintf("%s-%s", cfg.DynamoDBTablePrefix, suffix)
}

func versionS3Key(documentID, versionID string) string {
	return fmt.Sprintf("documents/%s/versions/%s.pdf", documentID, versionID)
}

func nowISO() string {
	return time.Now().UTC().Format(time.RFC3339Nano)
}

func parseUserRole(role string) (domain.UserRole, bool) {
	switch domain.UserRole(role) {
	case domain.RoleDispatcher, domain.RoleTerminal, domain.RoleViewer:
		return domain.UserRole(role), true
	default:
		return "", false
	}
}

var ErrStoreNotConfigured = errors.New("dynamodb store not configured")
