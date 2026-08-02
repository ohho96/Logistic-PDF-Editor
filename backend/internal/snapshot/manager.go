package snapshot

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"log/slog"
	"sort"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/config"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/store"
	"github.com/reearth/ygo/crdt"
)

// Manager debounces Yjs snapshot persistence and maintains cumulative in-memory state.
type Manager struct {
	cfg    *config.Config
	docs   *store.DocumentsStore
	s3     *s3.Client
	bucket string

	mu               sync.Mutex
	pendingSnapshots map[string]*time.Timer
	pendingUpdates   map[string][][]byte
	cachedState      map[string][]byte
}

// NewManager constructs a snapshot manager wired to S3 and document metadata storage.
func NewManager(ctx context.Context, cfg *config.Config, docs *store.DocumentsStore) (*Manager, error) {
	m := &Manager{
		cfg:              cfg,
		docs:             docs,
		pendingSnapshots: make(map[string]*time.Timer),
		pendingUpdates:   make(map[string][][]byte),
		cachedState:      make(map[string][]byte),
	}

	if cfg.UseDevS3() {
		return m, nil
	}

	bucket := cfg.S3Bucket
	if bucket == "" {
		bucket = "logistic-pdf-editor-dev"
	}
	m.bucket = bucket

	awsCfg, err := awsconfig.LoadDefaultConfig(ctx, awsconfig.WithRegion(cfg.AWSRegion))
	if err != nil {
		return nil, fmt.Errorf("snapshot: load aws config: %w", err)
	}
	m.s3 = s3.NewFromConfig(awsCfg)
	return m, nil
}

func mergeState(current, update []byte) ([]byte, error) {
	if len(update) == 0 {
		return current, nil
	}
	if len(current) == 0 {
		return update, nil
	}
	merged, err := crdt.MergeUpdatesV1(current, update)
	if err != nil {
		return nil, fmt.Errorf("snapshot: merge state: %w", err)
	}
	return merged, nil
}

func mergeUpdates(updates ...[]byte) ([]byte, error) {
	if len(updates) == 0 {
		return nil, nil
	}
	filtered := make([][]byte, 0, len(updates))
	for _, u := range updates {
		if len(u) > 0 {
			filtered = append(filtered, u)
		}
	}
	if len(filtered) == 0 {
		return nil, nil
	}
	if len(filtered) == 1 {
		return filtered[0], nil
	}
	merged, err := crdt.MergeUpdatesV1(filtered...)
	if err != nil {
		return nil, fmt.Errorf("snapshot: merge updates: %w", err)
	}
	return merged, nil
}

// QueueSnapshotUpdate queues a document update for debounced snapshot persistence.
func (m *Manager) QueueSnapshotUpdate(documentID string, update []byte) {
	if len(update) == 0 {
		return
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	nextState, err := mergeState(m.cachedState[documentID], update)
	if err != nil {
		slog.Error("snapshot.merge.error", "documentId", documentID, "err", err)
		return
	}
	m.cachedState[documentID] = nextState

	m.pendingUpdates[documentID] = append(m.pendingUpdates[documentID], update)

	if timer, ok := m.pendingSnapshots[documentID]; ok {
		timer.Stop()
	}

	debounce := time.Duration(m.cfg.SnapshotDebounceMS) * time.Millisecond
	m.pendingSnapshots[documentID] = time.AfterFunc(debounce, func() {
		if err := m.PersistSnapshot(context.Background(), documentID); err != nil {
			slog.Error("snapshot.persist.error", "documentId", documentID, "err", err)
		}
	})
}

// GetSyncState returns cumulative sync state from cache or the latest S3 snapshot.
func (m *Manager) GetSyncState(ctx context.Context, documentID string) ([]byte, error) {
	m.mu.Lock()
	cached := m.cachedState[documentID]
	m.mu.Unlock()

	if len(cached) > 0 {
		return cached, nil
	}

	fromS3, err := m.loadLatestSnapshotFromS3(ctx, documentID)
	if err != nil {
		return nil, err
	}
	if len(fromS3) == 0 {
		return nil, nil
	}

	m.mu.Lock()
	m.cachedState[documentID] = fromS3
	m.mu.Unlock()
	return fromS3, nil
}

// LoadLatestSnapshot is an alias for GetSyncState.
func (m *Manager) LoadLatestSnapshot(ctx context.Context, documentID string) ([]byte, error) {
	return m.GetSyncState(ctx, documentID)
}

// FlushSnapshot cancels any pending debounce and persists immediately.
func (m *Manager) FlushSnapshot(ctx context.Context, documentID string) error {
	m.mu.Lock()
	if timer, ok := m.pendingSnapshots[documentID]; ok {
		timer.Stop()
		delete(m.pendingSnapshots, documentID)
	}
	m.mu.Unlock()

	return m.PersistSnapshot(ctx, documentID)
}

// PersistSnapshot writes the best-known document state to S3 and updates metadata.
func (m *Manager) PersistSnapshot(ctx context.Context, documentID string) error {
	m.mu.Lock()
	updates := m.pendingUpdates[documentID]
	delete(m.pendingUpdates, documentID)
	delete(m.pendingSnapshots, documentID)
	state := append([]byte(nil), m.cachedState[documentID]...)
	m.mu.Unlock()

	if len(state) == 0 && len(updates) == 0 {
		return nil
	}

	toPersist := state
	if len(toPersist) == 0 {
		prior, err := m.loadLatestSnapshotFromS3(ctx, documentID)
		if err != nil {
			return err
		}
		if prior != nil {
			toPersist, err = mergeUpdates(append([][]byte{prior}, updates...)...)
		} else {
			toPersist, err = mergeUpdates(updates...)
		}
		if err != nil {
			return err
		}
		if len(toPersist) == 0 {
			return nil
		}

		m.mu.Lock()
		m.cachedState[documentID] = toPersist
		m.mu.Unlock()
	}

	if m.s3 == nil {
		return nil
	}

	timestamp := time.Now().UTC().Format(time.RFC3339Nano)
	key := fmt.Sprintf("snapshots/%s/%s.bin", documentID, timestamp)

	_, err := m.s3.PutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(m.bucket),
		Key:         aws.String(key),
		Body:        bytes.NewReader(toPersist),
		ContentType: aws.String("application/octet-stream"),
		Metadata: map[string]string{
			"documentId": documentID,
			"createdAt":  timestamp,
		},
	})
	if err != nil {
		return fmt.Errorf("snapshot: put object: %w", err)
	}

	if err := m.updateLastSnapshotAt(ctx, documentID, timestamp); err != nil {
		return err
	}

	slog.Info("snapshot.persisted", "documentId", documentID, "key", key)
	return nil
}

func (m *Manager) loadLatestSnapshotFromS3(ctx context.Context, documentID string) ([]byte, error) {
	if m.s3 == nil {
		return nil, nil
	}

	prefix := fmt.Sprintf("snapshots/%s/", documentID)
	listResult, err := m.s3.ListObjectsV2(ctx, &s3.ListObjectsV2Input{
		Bucket:  aws.String(m.bucket),
		Prefix:  aws.String(prefix),
		MaxKeys: aws.Int32(100),
	})
	if err != nil {
		slog.Warn("snapshot.load.failed", "documentId", documentID, "err", err)
		return nil, nil
	}

	objects := listResult.Contents
	if len(objects) == 0 {
		return nil, nil
	}

	sort.Slice(objects, func(i, j int) bool {
		return aws.ToString(objects[i].Key) > aws.ToString(objects[j].Key)
	})

	latestKey := aws.ToString(objects[0].Key)
	if latestKey == "" {
		return nil, nil
	}

	result, err := m.s3.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(m.bucket),
		Key:    aws.String(latestKey),
	})
	if err != nil {
		slog.Warn("snapshot.load.failed", "documentId", documentID, "err", err)
		return nil, nil
	}
	defer result.Body.Close()

	body, err := io.ReadAll(result.Body)
	if err != nil {
		slog.Warn("snapshot.load.failed", "documentId", documentID, "err", err)
		return nil, nil
	}
	return body, nil
}

// RestoreSnapshot loads a historical snapshot, updates in-memory cache, and writes a new head snapshot.
func (m *Manager) RestoreSnapshot(ctx context.Context, documentID, snapshotKey string) error {
	if m.s3 == nil {
		return fmt.Errorf("snapshot: restore requires S3 configuration")
	}

	result, err := m.s3.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(m.bucket),
		Key:    aws.String(snapshotKey),
	})
	if err != nil {
		return fmt.Errorf("snapshot not found: %w", err)
	}
	defer result.Body.Close()

	body, err := io.ReadAll(result.Body)
	if err != nil {
		return fmt.Errorf("snapshot: read restored object: %w", err)
	}
	if len(body) == 0 {
		return fmt.Errorf("snapshot not found")
	}

	restored := append([]byte(nil), body...)

	m.mu.Lock()
	m.cachedState[documentID] = restored
	delete(m.pendingUpdates, documentID)
	if timer, ok := m.pendingSnapshots[documentID]; ok {
		timer.Stop()
		delete(m.pendingSnapshots, documentID)
	}
	m.mu.Unlock()

	timestamp := time.Now().UTC().Format(time.RFC3339Nano)
	key := fmt.Sprintf("snapshots/%s/%s.bin", documentID, timestamp)

	_, err = m.s3.PutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(m.bucket),
		Key:         aws.String(key),
		Body:        bytes.NewReader(restored),
		ContentType: aws.String("application/octet-stream"),
		Metadata: map[string]string{
			"documentId":   documentID,
			"createdAt":    timestamp,
			"restoredFrom": snapshotKey,
		},
	})
	if err != nil {
		return fmt.Errorf("snapshot: put restored object: %w", err)
	}

	if err := m.updateLastSnapshotAt(ctx, documentID, timestamp); err != nil {
		return err
	}

	slog.Info("snapshot.restored", "documentId", documentID, "snapshotKey", snapshotKey, "key", key)
	return nil
}

func (m *Manager) updateLastSnapshotAt(ctx context.Context, documentID, timestamp string) error {
	if m.docs == nil {
		return nil
	}
	if err := m.docs.UpdateLastSnapshotAt(ctx, documentID, timestamp); err != nil {
		return fmt.Errorf("snapshot: update last snapshot at: %w", err)
	}
	return nil
}
