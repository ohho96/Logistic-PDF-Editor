package redisbus

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log/slog"
	"sync"
	"sync/atomic"

	"github.com/google/uuid"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/config"
	"github.com/redis/go-redis/v9"
)

type roomHandler struct {
	id int64
	fn func(data []byte, excludeConnectionID string)
}

type redisPayload struct {
	Data                string `json:"data"`
	ExcludeConnectionID string `json:"excludeConnectionId,omitempty"`
	InstanceID          string `json:"instanceId"`
}

// Bus publishes and subscribes to per-document Redis channels with instance deduplication.
type Bus struct {
	instanceID string
	pub        *redis.Client
	sub        *redis.Client
	pubsub     *redis.PubSub

	mu          sync.Mutex
	handlers    map[string][]roomHandler
	subscribed  map[string]struct{}
	nextHandler atomic.Int64
}

// NewBus connects publisher and subscriber Redis clients.
func NewBus(cfg *config.Config) (*Bus, error) {
	opts, err := redis.ParseURL(cfg.RedisURL)
	if err != nil {
		return nil, fmt.Errorf("redisbus: parse redis url: %w", err)
	}

	pub := redis.NewClient(opts)
	sub := redis.NewClient(opts)

	instanceID := cfg.InstanceID
	if instanceID == "" {
		instanceID = uuid.NewString()
	}

	b := &Bus{
		instanceID: instanceID,
		pub:        pub,
		sub:        sub,
		pubsub:     sub.Subscribe(context.Background()),
		handlers:   make(map[string][]roomHandler),
		subscribed: make(map[string]struct{}),
	}

	go b.run()
	return b, nil
}

func (b *Bus) run() {
	for msg := range b.pubsub.Channel() {
		b.dispatch(msg.Channel, msg.Payload)
	}
}

func (b *Bus) dispatch(channel, payload string) {
	var parsed redisPayload
	if err := json.Unmarshal([]byte(payload), &parsed); err != nil {
		slog.Error("redis.message.parse.error", "channel", channel, "err", err)
		return
	}

	if parsed.InstanceID == b.instanceID {
		return
	}

	data, err := base64.StdEncoding.DecodeString(parsed.Data)
	if err != nil {
		slog.Error("redis.message.decode.error", "channel", channel, "err", err)
		return
	}

	b.mu.Lock()
	handlers := append([]roomHandler(nil), b.handlers[channel]...)
	b.mu.Unlock()

	for _, handler := range handlers {
		handler.fn(data, parsed.ExcludeConnectionID)
	}
}

// InstanceID returns the stable per-process identifier used for deduplication.
func (b *Bus) InstanceID() string {
	return b.instanceID
}

// RoomChannel returns the Redis channel name for a document room.
func RoomChannel(documentID string) string {
	return fmt.Sprintf("yjs:room:%s", documentID)
}

// PublishToRoom fan-outs a message to other server instances via Redis.
func (b *Bus) PublishToRoom(ctx context.Context, documentID string, message []byte, excludeConnectionID string) error {
	payload, err := json.Marshal(redisPayload{
		Data:                base64.StdEncoding.EncodeToString(message),
		ExcludeConnectionID: excludeConnectionID,
		InstanceID:          b.instanceID,
	})
	if err != nil {
		return fmt.Errorf("redisbus: marshal payload: %w", err)
	}

	if err := b.pub.Publish(ctx, RoomChannel(documentID), payload).Err(); err != nil {
		return fmt.Errorf("redisbus: publish: %w", err)
	}
	return nil
}

// SubscribeToRoom registers a handler for remote room messages. The returned function unsubscribes.
func (b *Bus) SubscribeToRoom(documentID string, handler func(data []byte, excludeConnectionID string)) func() {
	channel := RoomChannel(documentID)
	handlerID := b.nextHandler.Add(1)
	sub := roomHandler{id: handlerID, fn: handler}

	b.mu.Lock()
	b.handlers[channel] = append(b.handlers[channel], sub)
	_, alreadySubscribed := b.subscribed[channel]
	if !alreadySubscribed {
		b.subscribed[channel] = struct{}{}
	}
	b.mu.Unlock()

	if !alreadySubscribed {
		if err := b.pubsub.Subscribe(context.Background(), channel); err != nil {
			slog.Error("redis.subscribe.error", "documentId", documentID, "err", err)
		}
	}

	return func() {
		b.mu.Lock()
		handlers := b.handlers[channel]
		filtered := handlers[:0]
		for _, h := range handlers {
			if h.id != handlerID {
				filtered = append(filtered, h)
			}
		}
		if len(filtered) == 0 {
			delete(b.handlers, channel)
			delete(b.subscribed, channel)
			b.mu.Unlock()
			if err := b.pubsub.Unsubscribe(context.Background(), channel); err != nil {
				slog.Error("redis.unsubscribe.error", "documentId", documentID, "err", err)
			}
			return
		}
		b.handlers[channel] = filtered
		b.mu.Unlock()
	}
}

// Close shuts down Redis clients.
func (b *Bus) Close() error {
	if err := b.pubsub.Close(); err != nil {
		return err
	}
	pubErr := b.pub.Close()
	subErr := b.sub.Close()
	if pubErr != nil {
		return pubErr
	}
	return subErr
}
