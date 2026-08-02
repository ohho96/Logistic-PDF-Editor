package ws

import (
	"context"
	"log/slog"
	"sync"

	"github.com/gorilla/websocket"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/domain"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/protocol"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/redisbus"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/snapshot"
)

// Connection represents an active WebSocket client in a document room.
type Connection struct {
	ConnectionID string
	Conn         *websocket.Conn
	UserID       string
	Role         domain.UserRole
	DocumentID   string
	writeMu      sync.Mutex
}

type roomState struct {
	connections map[string]*Connection
	unsubscribe func()
}

// Hub manages in-memory document rooms and coordinates snapshot/redis fan-out.
type Hub struct {
	mu        sync.RWMutex
	rooms     map[string]*roomState
	snapshots *snapshot.Manager
	bus       *redisbus.Bus
}

// NewHub constructs a room hub wired to snapshot persistence and Redis pub/sub.
func NewHub(snapshots *snapshot.Manager, bus *redisbus.Bus) *Hub {
	return &Hub{
		rooms:     make(map[string]*roomState),
		snapshots: snapshots,
		bus:       bus,
	}
}

// JoinRoom adds a connection to a document room and sends cumulative sync state.
func (h *Hub) JoinRoom(ctx context.Context, connection *Connection) error {
	documentID := connection.DocumentID
	connectionID := connection.ConnectionID

	h.mu.Lock()
	room, ok := h.rooms[documentID]
	if !ok {
		room = &roomState{connections: make(map[string]*Connection)}
		room.unsubscribe = h.bus.SubscribeToRoom(documentID, func(data []byte, excludeConnectionID string) {
			h.broadcastToLocalRoom(documentID, data, excludeConnectionID)
		})
		h.rooms[documentID] = room
	}
	room.connections[connectionID] = connection
	h.mu.Unlock()

	syncState, err := h.snapshots.GetSyncState(ctx, documentID)
	if err != nil {
		return err
	}
	if len(syncState) > 0 {
		msg := protocol.EncodeMessage(protocol.SyncUpdate, syncState)
		if err := sendBinary(connection, msg); err != nil {
			return err
		}
	}

	logConnectionEvent(connectionID, connection.UserID, documentID, "connected", "")
	return nil
}

// LeaveRoom removes a connection and flushes snapshots when the room becomes empty.
func (h *Hub) LeaveRoom(ctx context.Context, connectionID, documentID string) {
	h.mu.Lock()
	room, ok := h.rooms[documentID]
	if !ok {
		h.mu.Unlock()
		return
	}

	conn := room.connections[connectionID]
	delete(room.connections, connectionID)
	empty := len(room.connections) == 0
	if empty {
		if room.unsubscribe != nil {
			room.unsubscribe()
		}
		delete(h.rooms, documentID)
	}
	h.mu.Unlock()

	logConnectionEvent(connectionID, userIDOrEmpty(conn), documentID, "disconnected", "")

	if empty {
		if err := h.snapshots.FlushSnapshot(ctx, documentID); err != nil {
			slog.Error("snapshot.flush.on.empty_room.error", "documentId", documentID, "err", err)
		}
	}
}

// HandleRoomMessage processes an inbound WebSocket frame for a room connection.
func (h *Hub) HandleRoomMessage(ctx context.Context, connection *Connection, data []byte, isBinary bool) {
	if !isBinary {
		h.relayAwareness(ctx, connection, data)
		return
	}

	decoded, ok := protocol.DecodeMessage(data)
	if !ok {
		slog.Warn("websocket.message.invalid_envelope",
			"connectionId", connection.ConnectionID,
			"documentId", connection.DocumentID,
		)
		return
	}

	if decoded.Type == protocol.Awareness {
		h.relayAwareness(ctx, connection, data)
		return
	}

	if connection.Role == domain.RoleViewer {
		slog.Warn("viewer.write.rejected",
			"connectionId", connection.ConnectionID,
			"userId", connection.UserID,
		)
		return
	}

	h.snapshots.QueueSnapshotUpdate(connection.DocumentID, decoded.Payload)
	h.broadcastToLocalRoom(connection.DocumentID, data, connection.ConnectionID)

	if err := h.bus.PublishToRoom(ctx, connection.DocumentID, data, connection.ConnectionID); err != nil {
		slog.Error("redis.publish.error", "documentId", connection.DocumentID, "err", err)
	}
}

func (h *Hub) relayAwareness(ctx context.Context, connection *Connection, data []byte) {
	if err := h.bus.PublishToRoom(ctx, connection.DocumentID, data, connection.ConnectionID); err != nil {
		slog.Error("awareness.publish.error", "documentId", connection.DocumentID, "err", err)
	}
	h.broadcastToLocalRoom(connection.DocumentID, data, connection.ConnectionID)
}

func (h *Hub) broadcastToLocalRoom(documentID string, data []byte, excludeConnectionID string) {
	h.mu.RLock()
	room := h.rooms[documentID]
	if room == nil {
		h.mu.RUnlock()
		return
	}

	targets := make([]*Connection, 0, len(room.connections))
	for id, conn := range room.connections {
		if id == excludeConnectionID {
			continue
		}
		targets = append(targets, conn)
	}
	h.mu.RUnlock()

	for _, conn := range targets {
		if err := sendBinary(conn, data); err != nil {
			slog.Error("websocket.broadcast.error",
				"connectionId", conn.ConnectionID,
				"documentId", documentID,
				"err", err,
			)
		}
	}
}

func sendBinary(connection *Connection, data []byte) error {
	connection.writeMu.Lock()
	defer connection.writeMu.Unlock()
	return connection.Conn.WriteMessage(websocket.BinaryMessage, data)
}

func userIDOrEmpty(conn *Connection) string {
	if conn == nil {
		return ""
	}
	return conn.UserID
}

func logConnectionEvent(connectionID, userID, documentID, event, message string) {
	attrs := []any{
		"connectionId", connectionID,
		"event", event,
	}
	if userID != "" {
		attrs = append(attrs, "userId", userID)
	}
	if documentID != "" {
		attrs = append(attrs, "documentId", documentID)
	}
	if message != "" {
		attrs = append(attrs, "message", message)
	}
	slog.Info("websocket.connection", attrs...)
}

// GetRoomConnectionCount returns active connections for a document room.
func (h *Hub) GetRoomConnectionCount(documentID string) int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	room := h.rooms[documentID]
	if room == nil {
		return 0
	}
	return len(room.connections)
}

// GetActiveConnectionCount returns the total number of active WebSocket connections.
func (h *Hub) GetActiveConnectionCount() int {
	h.mu.RLock()
	defer h.mu.RUnlock()

	count := 0
	for _, room := range h.rooms {
		count += len(room.connections)
	}
	return count
}

// GetActiveRoomCount returns the number of active document rooms.
func (h *Hub) GetActiveRoomCount() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.rooms)
}
