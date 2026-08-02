package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/google/uuid"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/auth"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/cognito"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/config"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/httpapi"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/redisbus"
	s3client "github.com/ohho96/logistic-pdf-editor/backend/internal/s3client"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/snapshot"
	snsclient "github.com/ohho96/logistic-pdf-editor/backend/internal/sns"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/store"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/ws"
)

func main() {
	cfg := config.Load()
	if cfg.InstanceID == "" {
		cfg.InstanceID = uuid.NewString()
	}

	ctx := context.Background()
	logger := slog.New(slog.NewTextHandler(os.Stdout, nil))
	slog.SetDefault(logger)

	docs, err := store.NewDocumentsStore(cfg)
	if err != nil {
		logger.Error("documents store", "err", err)
		os.Exit(1)
	}

	drivers, err := store.NewDriversStore(cfg)
	if err != nil {
		logger.Error("drivers store", "err", err)
		os.Exit(1)
	}

	invites, err := store.NewInvitesStore(cfg)
	if err != nil {
		logger.Error("invites store", "err", err)
		os.Exit(1)
	}

	if cfg.IsDevelopment {
		drivers.SeedDevDriver("+15555550100", "Demo Driver", "dev-driver-15555550100")
	}

	s3, err := s3client.New(cfg)
	if err != nil {
		logger.Error("s3 client", "err", err)
		os.Exit(1)
	}

	sns, err := snsclient.New(cfg)
	if err != nil {
		logger.Error("sns client", "err", err)
		os.Exit(1)
	}

	cognitoSvc, err := cognito.NewService(cfg, sns)
	if err != nil {
		logger.Error("cognito service", "err", err)
		os.Exit(1)
	}

	snapshots, err := snapshot.NewManager(ctx, cfg, docs)
	if err != nil {
		logger.Error("snapshot manager", "err", err)
		os.Exit(1)
	}

	bus, err := redisbus.NewBus(cfg)
	if err != nil {
		logger.Error("redis bus", "err", err)
		os.Exit(1)
	}
	defer bus.Close()

	authSvc := auth.NewService(cfg)
	hub := ws.NewHub(snapshots, bus)
	wsServer := ws.NewServer(cfg, hub, authSvc, docs)

	deps := httpapi.Deps{
		Cfg:       cfg,
		Auth:      authSvc,
		Docs:      docs,
		Drivers:   drivers,
		Invites:   invites,
		S3:        s3,
		Cognito:   cognitoSvc,
		SNS:       sns,
		Snapshots: snapshots,
	}

	apiServer := &http.Server{
		Addr:              addr(cfg.APIPort),
		Handler:           httpapi.NewRouter(deps),
		ReadHeaderTimeout: 10 * time.Second,
	}

	wsHTTPServer := &http.Server{
		Addr:              addr(cfg.WSPort),
		Handler:           wsServer.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		logger.Info("api server listening", "port", cfg.APIPort)
		if err := apiServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			logger.Error("api server", "err", err)
			os.Exit(1)
		}
	}()

	go func() {
		logger.Info("websocket server listening", "port", cfg.WSPort)
		if err := wsHTTPServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			logger.Error("websocket server", "err", err)
			os.Exit(1)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = apiServer.Shutdown(shutdownCtx)
	_ = wsHTTPServer.Shutdown(shutdownCtx)
}

func addr(port int) string {
	return ":" + strconv.Itoa(port)
}
