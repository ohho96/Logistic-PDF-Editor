package store

import (
	"context"
	"fmt"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/domain"
)

// AccessStore resolves document access for a user.
type AccessStore interface {
	GetDocumentAccess(ctx context.Context, documentID, userID string) (*domain.DocumentAccess, error)
}

var _ AccessStore = (*DocumentsStore)(nil)

// GetDocumentAccess returns the caller's role for a document, or nil when unauthorized.
func (s *DocumentsStore) GetDocumentAccess(ctx context.Context, documentID, userID string) (*domain.DocumentAccess, error) {
	if s.cfg.UseDevStore() {
		return &domain.DocumentAccess{
			DocumentID: documentID,
			UserID:     userID,
			Role:       domain.RoleDispatcher,
		}, nil
	}

	role, err := s.getUserRole(ctx, documentID, userID)
	if err != nil {
		return nil, err
	}
	if role == "" {
		return nil, nil
	}

	return &domain.DocumentAccess{
		DocumentID: documentID,
		UserID:     userID,
		Role:       role,
	}, nil
}

// UpdateLastSnapshotAt records when the latest Yjs snapshot was persisted.
func (s *DocumentsStore) UpdateLastSnapshotAt(ctx context.Context, documentID, timestamp string) error {
	if s.cfg.UseDevStore() {
		return nil
	}

	_, err := s.ddb.UpdateItem(ctx, &dynamodb.UpdateItemInput{
		TableName: aws.String(tableName(s.cfg, "Documents")),
		Key: map[string]types.AttributeValue{
			"documentId": &types.AttributeValueMemberS{Value: documentID},
		},
		UpdateExpression: aws.String("SET lastSnapshotAt = :ts"),
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":ts": &types.AttributeValueMemberS{Value: timestamp},
		},
	})
	if err != nil {
		return fmt.Errorf("update last snapshot at: %w", err)
	}
	return nil
}
