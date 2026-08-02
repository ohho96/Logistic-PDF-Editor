package ws

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/auth"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/config"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/domain"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/store"
)

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true },
}

// Server serves health/metrics endpoints and upgrades WebSocket connections.
type Server struct {
	cfg    *config.Config
	hub    *Hub
	auth   *auth.Service
	access store.AccessStore
}

// NewServer constructs the WebSocket HTTP server.
func NewServer(cfg *config.Config, hub *Hub, authSvc *auth.Service, access store.AccessStore) *Server {
	return &Server{
		cfg:    cfg,
		hub:    hub,
		auth:   authSvc,
		access: access,
	}
}

// Handler returns the root HTTP handler.
func (s *Server) Handler() http.Handler {
	return http.HandlerFunc(s.serveHTTP)
}

func (s *Server) serveHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/health":
		s.handleHealth(w, r)
	case "/metrics":
		s.handleMetrics(w, r)
	default:
		if isWebSocketUpgrade(r) {
			s.handleWebSocketUpgrade(w, r)
			return
		}
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Not found"})
	}
}

func isWebSocketUpgrade(r *http.Request) bool {
	return r.Header.Get("Upgrade") == "websocket" &&
		r.Method == http.MethodGet
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"status":      "ok",
		"connections": s.hub.GetActiveConnectionCount(),
		"rooms":       s.hub.GetActiveRoomCount(),
		"timestamp":   time.Now().UTC().Format(time.RFC3339),
	})
}

func (s *Server) handleMetrics(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"activeConnections": s.hub.GetActiveConnectionCount(),
		"activeRooms":       s.hub.GetActiveRoomCount(),
	})
}

func (s *Server) handleWebSocketUpgrade(w http.ResponseWriter, r *http.Request) {
	documentID := r.URL.Query().Get("documentId")
	token := r.URL.Query().Get("token")
	if documentID == "" || token == "" {
		http.Error(w, "Bad Request", http.StatusBadRequest)
		return
	}

	claims, err := s.auth.VerifyToken(r.Context(), token)
	if err != nil {
		slog.Warn("websocket.auth.failed", "documentId", documentID, "err", err)
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	access, err := s.access.GetDocumentAccess(r.Context(), documentID, claims.UserID)
	if err != nil {
		slog.Error("websocket.access.lookup.error", "documentId", documentID, "userId", claims.UserID, "err", err)
		http.Error(w, "Internal Server Error", http.StatusInternalServerError)
		return
	}
	if access == nil {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}

	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		slog.Error("websocket.upgrade.error", "documentId", documentID, "err", err)
		return
	}

	s.setupWebSocket(r.Context(), conn, documentID, claims.UserID, access.Role)
}

func (s *Server) setupWebSocket(ctx context.Context, conn *websocket.Conn, documentID, userID string, role domain.UserRole) {
	connectionID := uuid.NewString()
	connection := &Connection{
		ConnectionID: connectionID,
		Conn:         conn,
		UserID:       userID,
		Role:         role,
		DocumentID:   documentID,
	}

	if err := s.hub.JoinRoom(ctx, connection); err != nil {
		logConnectionEvent(connectionID, userID, documentID, "error", err.Error())
		_ = conn.Close()
		return
	}

	go s.readLoop(connection)
}

func (s *Server) readLoop(connection *Connection) {
	documentID := connection.DocumentID
	connectionID := connection.ConnectionID
	ctx := context.Background()

	defer func() {
		s.hub.LeaveRoom(ctx, connectionID, documentID)
		_ = connection.Conn.Close()
	}()

	for {
		messageType, data, err := connection.Conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err, websocket.CloseGoingAway, websocket.CloseNormalClosure) {
				logConnectionEvent(connectionID, connection.UserID, documentID, "error", err.Error())
			}
			return
		}

		isBinary := messageType == websocket.BinaryMessage
		s.hub.HandleRoomMessage(ctx, connection, data, isBinary)
	}
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(payload); err != nil {
		slog.Error("http.json.encode.error", "err", err)
	}
}

// ListenAndServe starts the WebSocket HTTP server on the configured port.
func (s *Server) ListenAndServe() error {
	addr := ":" + strconv.Itoa(s.cfg.WSPort)
	slog.Info("server.started", "port", s.cfg.WSPort)
	return http.ListenAndServe(addr, s.Handler())
}
